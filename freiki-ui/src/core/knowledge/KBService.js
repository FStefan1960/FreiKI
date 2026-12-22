const pool = require('../../infrastructure/database/postgres/pool');
const { config } = require('../../shared/config');
const { getBrandConfig } = require('../../shared/config/BrandConfig');
const { fetchWithTimeout } = require('../../shared/utils/text');
const { normArea } = require('../../shared/utils/text');
const { getEmbeddings } = require('./EmbeddingService');
const kbAreas = require('./KBAreaRepository');
const { findSimilarSources, groupSimilar } = require('./SourceSimilarity');
const { THINKING_KWARGS } = require('../chat/ThinkingConfig');

const CHUNK_SIZE = 800;
const CHUNK_OVERLAP = 150;
const EMBED_BATCH = 4;
const BOT_CHUNKS_PER_AREA = 4;
const BOT_TOP_CHUNKS = 8;

function chunkText(text, source) {
  const paras = text.split(/\n{2,}/).map(p => p.trim()).filter(p => p.length > 0);
  const chunks = [];
  let buf = '';
  for (const p of paras) {
    if (p.length > CHUNK_SIZE) {
      // Einzelner Absatz zu groß (z.B. unformatierte Tabelle ohne Leerzeilen) – hart zerlegen
      if (buf.trim()) { chunks.push(buf.trim()); buf = ''; }
      for (let i = 0; i < p.length; i += CHUNK_SIZE - CHUNK_OVERLAP) {
        chunks.push(p.slice(i, i + CHUNK_SIZE).trim());
      }
      continue;
    }
    if (buf.length + p.length + 2 > CHUNK_SIZE && buf) {
      chunks.push(buf.trim());
      // Overlap: letzten vollständigen Absatz weitertragen statt roher Zeichenschnitt
      const prevParas = buf.trim().split(/\n{2,}/);
      const lastPara = prevParas[prevParas.length - 1] || '';
      buf = (lastPara.length <= CHUNK_OVERLAP ? lastPara + '\n\n' : '') + p;
    } else {
      buf = buf ? buf + '\n\n' + p : p;
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks.filter(c => c.length > 30).map(c => ({ content: c, source }));
}

async function insertChunks(table, chunks, sourceUrl) {
  const ingestedAt = new Date().toISOString();
  const client = await pool.connect();
  let inserted = 0;
  try {
    for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
      if (i > 0) await new Promise(r => setTimeout(r, 2000));
      const batch = chunks.slice(i, i + EMBED_BATCH);
      const embeddings = await getEmbeddings(batch.map(c => c.content));
      for (let j = 0; j < batch.length; j++) {
        const chunk = batch[j];
        const vecStr = '[' + embeddings[j].join(',') + ']';
        const meta = JSON.stringify({ source: chunk.source, source_url: sourceUrl || null, ingested_at: ingestedAt });
        await client.query(
          `INSERT INTO ${table} (id,"pageContent",metadata,embedding) VALUES (gen_random_uuid(),$1,$2,$3::vector)`,
          [chunk.content, meta, vecStr]
        );
        inserted++;
      }
    }
  } finally { client.release(); }
  return inserted;
}

async function clearTable(table) {
  await pool.query('DELETE FROM ' + table);
}

// Normalisiert einen Dokumentnamen für den Dubletten-Abgleich: Groß/Kleinschreibung und
// Dateiendung raus. Nötig, weil derselbe Titel je nach Ingest-Pfad unterschiedlich ankommt -
// z.B. "Datei.PDF" bei einem alten Direkt-Upload vs. "Datei" (Paperless-Titel ohne Endung)
// beim paperless-sync-Re-Ingest. Ohne Normalisierung bleibt bei jedem Re-Sync die alte,
// unverlinkte Kopie neben der neuen liegen (siehe KorKI kb_allgemein-Altlast, 2026-08-20).
// NFC zusätzlich nötig, weil Umlaute je nach Herkunft unterschiedlich kodiert ankommen -
// z.B. NFD (u + combining diaeresis) bei alten Mac-Direkt-Uploads vs. NFC bei Paperless-Titeln.
// Byte-ungleiche, optisch identische Strings matchten sonst nicht (siehe KorKI HLW-Altlast,
// 2026-09-02).
function normalizeSourceName(source) {
  return (source || '').toLowerCase().trim().normalize('NFC').replace(/\.(pdf|docx?|pptx?)$/i, '');
}

async function deleteBySource(bereich, source) {
  const table = kbAreas.getTable((bereich || '').toLowerCase().trim());
  if (!table) throw Object.assign(new Error('Unbekannter Bereich: ' + bereich), { status: 400 });
  if (!source) return { deleted: 0 };
  const result = await pool.query(
    `DELETE FROM ${table} WHERE regexp_replace(normalize(lower(metadata->>'source'), NFC), '\\.(pdf|docx?|pptx?)$', '') = $1`,
    [normalizeSourceName(source)]
  );
  return { deleted: result.rowCount || 0 };
}

// Für die Admin-UI: alle in einem Bereich abgelegten Dokumente (nach "source" gruppiert),
// damit einzelne Dokumente gezielt gelöscht werden können statt nur den ganzen Bereich zu leeren.
async function listSources(bereich) {
  const table = kbAreas.getTable((bereich || '').toLowerCase().trim());
  if (!table) throw Object.assign(new Error('Unbekannter Bereich: ' + bereich), { status: 400 });
  const { rows } = await pool.query(
    `SELECT metadata->>'source' AS source,
            max(metadata->>'source_url') AS source_url,
            min(metadata->>'ingested_at') AS added_at,
            count(*)::int AS chunks
     FROM ${table}
     GROUP BY metadata->>'source'
     ORDER BY lower(metadata->>'source')`
  );
  // Mögliche Altfassungen kennzeichnen (z.B. "Konzept_v1" neben "Konzept_v2"), siehe SourceSimilarity.js
  const similar = groupSimilar(rows.map(r => r.source).filter(Boolean));
  return rows.map(r => ({ ...r, similar: similar.get(r.source) || [] }));
}

// Kontext-Präfix: Der Chunk-Text ist alles, was Embedding und Keyword-Suche sehen. Titel und
// Bereich stehen sonst nur in den Metadaten, daher fanden z.B. Fragen wie "Leitbild der
// Einrichtung" Chunks nicht, die weder "Leitbild" noch den Namen der Einrichtung im Text trugen.
function withContextPrefix(bereich, source, chunks) {
  const docTitle = String(source || '').replace(/\.(pdf|docx?|pptx?)$/i, '');
  const areaLabel = (kbAreas.getLabel((bereich || '').toLowerCase().trim()) || bereich || '').replace(/\s*\(.*\)\s*$/, '').trim();
  const prefix = `[Dokument: ${docTitle}${areaLabel ? ' · Bereich: ' + areaLabel : ''}]\n`;
  return chunks.map(c => ({ ...c, content: prefix + c.content }));
}

async function ingestText(bereich, text, source, sourceUrl, opts = {}) {
  const table = kbAreas.getTable((bereich || '').toLowerCase().trim());
  if (!table) throw Object.assign(new Error('Unbekannter Bereich: ' + bereich), { status: 400 });
  const src = source || 'Paperless-Dokument';
  let deleted = 0;
  // Vorab prüfen, ob schon ein Dokument mit ähnlichem, aber nicht identischem Namen existiert
  // (identische Namen werden mit replace ohnehin ersetzt). Nur Hinweis, nichts wird verändert.
  let similar = [];
  try {
    const { rows } = await pool.query(`SELECT DISTINCT metadata->>'source' AS source FROM ${table}`);
    similar = findSimilarSources(src, rows.map(r => r.source));
  } catch (e) {
    console.error('Ähnlichkeitsprüfung fehlgeschlagen:', e.message);
  }
  if (opts.replace) {
    deleted = (await deleteBySource(bereich, src)).deleted;
  }
  const chunks = withContextPrefix(bereich, src, chunkText(text, src));
  const inserted = await insertChunks(table, chunks, sourceUrl);
  return { inserted, chunks: chunks.length, deleted, similar };
}

// Cosine-Distanz-Schwelle: schwächere Treffer nicht in den Kontext legen.
const WISSEN_MAX_DISTANCE = 0.45;
// Strenger als WISSEN_MAX_DISTANCE: gilt nur für die Ein-Bereich-Suche (Standardfall seit
// 2026-08-31, siehe retrieveWissenChunksMulti). Ein kleiner, thematisch enger Bereich (z.B.
// ein Fachbereich mit 13 Dokumenten) lieferte bei 0.45 auch für fachfremde Fragen (z.B.
// Verkehrsregeln) noch "Treffer" (Distanz 0.33-0.36) - inhaltlich falscher Kontext für die KI.
// Die bereichsübergreifende Suche (searchAllAreas=true) bleibt bei 0.45, da dort ein echter
// Treffer aus einem anderen Bereich gegen mehr Konkurrenz antritt und die lockerere Schwelle
// dort schon lange bewährt ist.
const WISSEN_SINGLE_AREA_MAX_DISTANCE = 0.35;
// Keyword-Treffer dürfen weiter entfernt sein; reine Vektor-Suche verfehlt oft Fachbegriffe.
const WISSEN_KEYWORD_MAX_DISTANCE = 0.65;
const WISSEN_KEYWORD_BOOST = 0.12; // wird von der Distanz abgezogen beim Ranking

// Instanzspezifische Synonyme (Format: { suchbegriff: ['synonym1', 'synonym2', ...] }),
// analog KorKI - aktuell leer, da keine passende Fachvokabular-Liste für diese Instanz vorliegt.
const QUERY_SYNONYMS = {
  // Umgangssprache -> Gesetzeswortlaut (StVO § 16 heißt "Warnzeichen", "hupen" kommt dort nicht vor)
  hup: ['hupe', 'schallzeichen', 'warnzeichen', 'leuchtzeichen'],
};

function normalizeChunkRow(row) {
  let metadata = row.metadata;
  if (typeof metadata === 'string') {
    try { metadata = JSON.parse(metadata); } catch (_) { metadata = {}; }
  }
  return {
    pageContent: row.pageContent,
    metadata: metadata || {},
    distance: Number(row.distance),
  };
}

function extractKeywordTerms(queryText) {
  const q = (queryText || '').toLowerCase();
  const terms = new Set();
  for (const [key, syns] of Object.entries(QUERY_SYNONYMS)) {
    if (q.includes(key) || syns.some(s => q.includes(s))) {
      syns.forEach(s => terms.add(s));
    }
  }
  // ISO-Datumsangaben (YYYY-MM-DD) als ganzes Token behalten – der generische Split
  // unten würde sie am Bindestrich in unspezifische "2026"/"08"/"01"-Fragmente zerreißen.
  for (const dateMatch of q.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)) {
    terms.add(dateMatch[0]);
  }
  // zusätzliche Inhaltswörter aus der Frage (≥5 Zeichen, keine Stoppwörter)
  const stop = new Set(['welche', 'welcher', 'welches', 'gibt', 'haben', 'oder', 'und', 'für', 'eine', 'einen', 'über', 'nach', 'bitte', 'sowie']);
  for (const w of q.split(/[^a-zäöüß0-9]+/i)) {
    if (w.length >= 5 && !stop.has(w)) terms.add(w);
  }
  return [...terms].slice(0, 12);
}

// "§ 16", "§16", "Paragraph 16", "Paragraf 36a" -> ['16', '36a']. Embeddings treffen Paragraphen-
// nummern kaum, deshalb werden sie zusätzlich direkt über die Überschrift "§ N" im Chunk gesucht.
function extractParagraphRefs(queryText) {
  const refs = new Set();
  for (const m of (queryText || '').matchAll(/(?:§|paragra(?:ph|f))\s*(\d{1,4}[a-z]?)(?![0-9a-z])/gi)) {
    refs.add(m[1].toLowerCase());
  }
  return [...refs].slice(0, 3);
}

// Quellen mit mehr Chunks (z.B. ein ganzes Gesetz als eine Datei) werden nicht komplett nachgeladen.
const PARAGRAPH_SIBLING_MAX_CHUNKS = 10;

async function paragraphRefChunks(client, table, refs) {
  const patterns = refs.map((n) => `(^|\n)§ ?${n}([^0-9a-z]|$)`);
  const { rows: heads } = await client.query(
    `SELECT "pageContent", metadata, 0::float8 AS distance FROM ${table}
     WHERE "pageContent" ~ ANY($1::text[]) ORDER BY ctid LIMIT 10`,
    [patterns]
  );
  if (!heads.length) return [];
  const sources = [...new Set(heads.map((r) => normalizeChunkRow(r).metadata.source).filter(Boolean))];
  let rows = heads;
  if (sources.length) {
    const { rows: sib } = await client.query(
      `SELECT "pageContent", metadata, 0::float8 AS distance FROM ${table}
       WHERE metadata->>'source' = ANY($1::text[])
         AND metadata->>'source' IN (
           SELECT metadata->>'source' FROM ${table} WHERE metadata->>'source' = ANY($1::text[])
           GROUP BY 1 HAVING count(*) <= $2)
       ORDER BY ctid LIMIT 20`,
      [sources, PARAGRAPH_SIBLING_MAX_CHUNKS]
    );
    const seen = new Set(sib.map((r) => r.pageContent));
    rows = [...sib, ...heads.filter((r) => !seen.has(r.pageContent))];
  }
  // Distanz 0 + Reihenfolge, damit die Treffer vor der Vektorsuche stehen und in Dokumentreihenfolge bleiben
  return rows.map((r, i) => ({ ...normalizeChunkRow(r), distance: i * 1e-4 }));
}

function mergeChunksByDistance(chunks, limit, maxPerSource = 3) {
  const seen = new Set();
  const perSource = new Map();
  const out = [];
  const sorted = [...chunks].sort((a, b) => a.distance - b.distance);
  for (const c of sorted) {
    const key = (c.pageContent || '').slice(0, 160);
    if (!key || seen.has(key)) continue;
    const src = c.metadata?.source || '_';
    const n = perSource.get(src) || 0;
    if (n >= maxPerSource) continue;
    seen.add(key);
    perSource.set(src, n + 1);
    out.push(c);
    if (out.length >= limit) break;
  }
  // Falls Diversität zu streng war: Rest nach Distanz auffüllen
  if (out.length < limit) {
    for (const c of sorted) {
      const key = (c.pageContent || '').slice(0, 160);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(c);
      if (out.length >= limit) break;
    }
  }
  return out;
}

// Hybrid-Suche (Vektor + Keyword) auf genau einer Bereichs-Tabelle. Von retrieveWissenChunks
// (ein Bereich) und retrieveWissenChunksMulti (alle erlaubten Bereiche) gemeinsam genutzt.
async function hybridAreaChunks(client, areaKey, table, vecStr, terms, maxDistance, fetchLimit, paragraphRefs = []) {
  const { rows: vectorRows } = await client.query(
    `SELECT "pageContent", metadata, embedding <=> $1::vector AS distance
     FROM ${table} ORDER BY distance ASC LIMIT $2`,
    [vecStr, fetchLimit]
  );
  const merged = vectorRows
    .map(normalizeChunkRow)
    .filter((r) => Number.isFinite(r.distance) && r.distance < maxDistance);

  if (terms.length) {
    const likes = terms.map((_, i) => `"pageContent" ILIKE $${i + 2}`).join(' OR ');
    const params = [vecStr, ...terms.map(t => `%${t}%`)];
    const { rows: kwRows } = await client.query(
      `SELECT "pageContent", metadata, embedding <=> $1::vector AS distance
       FROM ${table}
       WHERE ${likes}
       ORDER BY distance ASC
       LIMIT 40`,
      params
    );
    for (const row of kwRows.map(normalizeChunkRow)) {
      if (!Number.isFinite(row.distance) || row.distance >= WISSEN_KEYWORD_MAX_DISTANCE) continue;
      // Keyword-Treffer im Ranking bevorzugen
      merged.push({
        ...row,
        distance: Math.max(0, row.distance - WISSEN_KEYWORD_BOOST),
      });
    }
  }

  if (paragraphRefs.length) {
    merged.push(...await paragraphRefChunks(client, table, paragraphRefs));
  }

  const area = kbAreas.getLabel(areaKey) || areaKey;
  return merged.map((r) => ({ ...r, area }));
}

// Retrieval für den "Wissen"-Modus: Vektor + Keyword (Hybrid), damit Fachbegriffe nicht untergehen.
async function retrieveWissenChunks(wissenKey, queryText, limit = 10, maxDistance = WISSEN_MAX_DISTANCE) {
  const table = kbAreas.getTable(wissenKey);
  if (!table) throw Object.assign(new Error('Unbekannter Wissensbereich: ' + wissenKey), { status: 400 });
  const terms = extractKeywordTerms(queryText);
  // Synonyme/Terme an die Embedding-Query hängen → bessere Nachbarn für Fachbegriffe
  const embedQuery = terms.length
    ? `${queryText}\n${terms.slice(0, 8).join(' ')}`
    : queryText;
  const [queryEmbedding] = await getEmbeddings([embedQuery]);
  const vecStr = '[' + queryEmbedding.join(',') + ']';
  const fetchLimit = Math.min(50, Math.max(limit * 4, 20));
  const client = await pool.connect();
  try {
    const rows = await hybridAreaChunks(client, wissenKey, table, vecStr, terms, maxDistance, fetchLimit, extractParagraphRefs(queryText));
    return mergeChunksByDistance(rows, limit);
  } finally {
    client.release();
  }
}

// Bonus für den gerade angeklickten Menüpunkt: bei echten Nahtreffern gewinnt der aktuelle
// Bereich, hat er aber nichts Passendes, schlägt trotzdem der relevanteste andere Bereich durch.
const WISSEN_CURRENT_AREA_BOOST = 0.08;

// Wie retrieveWissenChunks, aber über alle Bereiche, auf die der Nutzer laut use_areas Zugriff
// hat (allowedAreaKeys === null -> alle Bereiche, analog answerBotChat). preferredAreaKey (der
// angeklickte Menüpunkt) bekommt einen Ranking-Bonus, ist aber keine harte Grenze mehr – andere
// erlaubte Bereiche werden trotzdem durchsucht.
// searchAllAreas: Cross-Area-Fanout ist standardmäßig AUS (nur preferredAreaKey wird durchsucht,
// eine einzelne Query statt bis zu ~2 Queries × Anzahl Bereiche) - der Nutzer schaltet ihn per
// Checkbox "Weitere Wissensbereiche mit durchsuchen" gezielt zu. Ohne diese Begrenzung fächerte
// jede Wissen-Anfrage über alle (bei KorKI 29) Bereiche sequenziell auf einer einzigen gepoolten
// Connection auf - führte am 2026-08-31 zu einem ~2min App-Ausfall, ausgelöst vom internen
// w_hilfe-Health-Check.
// Bereichsübergreifende Suchen (Fanout über alle Bereiche) laufen sequenziell auf einer Connection.
// Seit "Unternehmenswissen" der Standardchat ist, dürfen davon höchstens 3 gleichzeitig laufen;
// weitere warten kurz, statt den DB-Pool zu stauen (Ausfall 2026-08-31).
const MAX_PARALLEL_ALL_AREA_SEARCHES = 3;
let allAreaSearchesActive = 0;
const allAreaSearchQueue = [];
async function acquireAllAreaSlot() {
  if (allAreaSearchesActive < MAX_PARALLEL_ALL_AREA_SEARCHES) { allAreaSearchesActive++; return; }
  await new Promise((resolve) => allAreaSearchQueue.push(resolve)); // Platz wird direkt übergeben
}
function releaseAllAreaSlot() {
  const next = allAreaSearchQueue.shift();
  if (next) next(); else allAreaSearchesActive--;
}

async function retrieveWissenChunksMulti(allowedAreaKeys, queryText, { limit = 10, maxDistance = WISSEN_MAX_DISTANCE, preferredAreaKey = null, searchAllAreas = false } = {}) {
  if (!searchAllAreas && preferredAreaKey && kbAreas.getTable(preferredAreaKey)) {
    return retrieveWissenChunks(preferredAreaKey, queryText, limit, WISSEN_SINGLE_AREA_MAX_DISTANCE);
  }

  const areaEntries = kbAreas.entries().filter(
    ([areaKey]) => !allowedAreaKeys || allowedAreaKeys.includes(normArea(areaKey))
  );
  if (!areaEntries.length) return [];

  const terms = extractKeywordTerms(queryText);
  const paragraphRefs = extractParagraphRefs(queryText);
  const embedQuery = terms.length
    ? `${queryText}\n${terms.slice(0, 8).join(' ')}`
    : queryText;
  const [queryEmbedding] = await getEmbeddings([embedQuery]);
  const vecStr = '[' + queryEmbedding.join(',') + ']';
  // Pro Bereich weniger holen als bei Einzelbereichs-Suche, da mehrere Tabellen abgefragt werden.
  const fetchLimit = Math.min(30, Math.max(limit * 2, 15));
  const preferredKey = preferredAreaKey ? normArea(preferredAreaKey) : null;

  await acquireAllAreaSlot();
  let client;
  try {
    client = await pool.connect();
    let all = [];
    for (const [areaKey, table] of areaEntries) {
      const isPreferred = preferredKey && normArea(areaKey) === preferredKey;
      const rows = await hybridAreaChunks(client, areaKey, table, vecStr, terms, maxDistance, fetchLimit, isPreferred ? paragraphRefs : []);
      const boosted = preferredKey && normArea(areaKey) === preferredKey
        ? rows.map((r) => ({ ...r, distance: Math.max(0, r.distance - WISSEN_CURRENT_AREA_BOOST) }))
        : rows;
      all = all.concat(boosted);
    }
    return mergeChunksByDistance(all, limit);
  } finally {
    if (client) client.release();
    releaseAllAreaSlot();
  }
}

// Eigenständiger RAG-QA-Endpunkt für die Hilfe-Chatbubble (nicht Teil des Haupt-Chat-Streams)
async function answerHilfeChat(message) {
  const hilfeTable = config.HILFE_KB_TABLE;
  if (!hilfeTable) return { error: 'HILFE_KB_TABLE nicht konfiguriert', status: 503 };
  if (!kbAreas.isValidKbTable(hilfeTable)) return { error: 'HILFE_KB_TABLE ungültig', status: 503 };
  const [queryEmbedding] = await getEmbeddings([message]);
  const vecStr = '[' + queryEmbedding.join(',') + ']';
  const client = await pool.connect();
  let chunks = [];
  try {
    const { rows } = await client.query(
      `SELECT "pageContent", metadata, embedding <=> $1::vector AS distance
       FROM ${hilfeTable} ORDER BY distance ASC LIMIT 5`,
      [vecStr]
    );
    chunks = rows;
  } finally {
    client.release();
  }
  const brand = getBrandConfig();
  const contextText = chunks.map((c, i) => `[${i + 1}] ${c.pageContent}`).join('\n\n');
  const systemPrompt = `Du bist der Hilfe-Assistent von ${brand.name}. Beantworte Fragen zu ${brand.name} ausschließlich auf Basis der folgenden Dokumentauszüge. Antworte kurz, präzise und auf Deutsch. Wenn die Antwort nicht in den Dokumenten steht, sage das klar.\n\n${contextText}`;
  const vllmRes = await fetchWithTimeout(`${config.VLLM_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${config.VLLM_API_KEY}` },
    body: JSON.stringify({
      model: config.VLLM_MODEL,
      messages: [
        { role: 'system', content: systemPrompt + ' /no_think' },
        { role: 'user', content: message }
      ],
      stream: false,
      max_tokens: 512,
      ...THINKING_KWARGS
    })
  });
  const data = await vllmRes.json();
  let answer = data.choices?.[0]?.message?.content || '(Keine Antwort)';
  answer = answer.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  return { answer };
}

// Eigenständiger RAG-QA-Endpunkt für Bot-Integrationen (z.B. Mattermost via n8n) –
// sucht über ALLE Wissensbereiche, statt an einen einzelnen Bereich gebunden zu sein.
async function answerBotChat(message, username) {
  let allowedAreaKeys = null; // null = alle erlaubt
  if (username) {
    const { rows: userRows } = await pool.query(
      'SELECT role, use_areas FROM freiki_users WHERE lower(username)=lower($1) AND suspended=false',
      [username]
    );
    const u = userRows[0];
    if (u && (u.role === 'default' || u.role === 'high_risk' || u.role === 'manager') && u.use_areas && u.use_areas.length) {
      // Kind -> Eltern (z.B. RWS -> WV allgemein) automatisch mit freischalten, aber nicht umgekehrt.
      allowedAreaKeys = kbAreas.expandWithParents(u.use_areas.map(normArea));
    }
  }
  const areaEntries = kbAreas.entries().filter(
    ([areaKey]) => !allowedAreaKeys || allowedAreaKeys.includes(normArea(areaKey))
  );

  const [queryEmbedding] = await getEmbeddings([message]);
  const vecStr = '[' + queryEmbedding.join(',') + ']';

  const client = await pool.connect();
  let allChunks = [];
  try {
    for (const [areaKey, table] of areaEntries) {
      const { rows } = await client.query(
        `SELECT "pageContent", metadata, embedding <=> $1::vector AS distance
         FROM ${table} ORDER BY distance ASC LIMIT $2`,
        [vecStr, BOT_CHUNKS_PER_AREA]
      );
      for (const row of rows) {
        allChunks.push({
          area: kbAreas.getLabel(areaKey) || areaKey,
          content: row.pageContent,
          distance: row.distance,
        });
      }
    }
  } finally {
    client.release();
  }

  allChunks.sort((a, b) => a.distance - b.distance);
  const topChunks = allChunks.filter(c => c.distance < 0.45).slice(0, BOT_TOP_CHUNKS);

  const brand = getBrandConfig();
  const contextText = topChunks.length
    ? topChunks.map((c, i) => `[${i + 1}] (Bereich: ${c.area})\n${c.content}`).join('\n\n')
    : '';

  const heuteDatum = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());

  const systemPrompt = (contextText
    ? `Du bist ${brand.name}, ein interner KI-Assistent. Heutiges Datum: ${heuteDatum}. Beantworte die Frage des Nutzers ausschließlich auf Basis der folgenden Auszüge aus den Wissensbereichen. Nenne den jeweiligen Bereich, wenn du dich auf eine Quelle beziehst. Wenn die Auszüge die Frage nicht beantworten, sage das ehrlich – erfinde nichts.\n\n${contextText}`
    : `Du bist ${brand.name}, ein interner KI-Assistent. Heutiges Datum: ${heuteDatum}. Es wurden keine passenden Treffer in den Wissensbereichen gefunden – beantworte die Frage nach bestem Wissen, weise aber darauf hin, dass keine interne Quelle gefunden wurde.`
  ) + '\n\nAntworte direkt, ohne Gedankengang. /no_think';

  const llmRes = await fetchWithTimeout(`${config.VLLM_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${config.VLLM_API_KEY}` },
    body: JSON.stringify({
      model: config.VLLM_MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: message },
      ],
      max_tokens: 1024,
      temperature: 0.3,
      ...THINKING_KWARGS,
    }),
  });
  if (!llmRes.ok) throw new Error('LLM-Aufruf fehlgeschlagen: ' + llmRes.status);
  const llmJson = await llmRes.json();
  let answer = llmJson.choices?.[0]?.message?.content?.trim() || '(keine Antwort)';
  answer = answer.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  return { answer, sources: [...new Set(topChunks.map(c => c.area))] };
}

module.exports = {
  chunkText, withContextPrefix, insertChunks, clearTable, deleteBySource, listSources, ingestText,
  retrieveWissenChunks, retrieveWissenChunksMulti, answerHilfeChat, answerBotChat,
  mergeChunksByDistance, // exportiert für Unit-Tests der reinen Ranking-/Dedup-Logik
};
