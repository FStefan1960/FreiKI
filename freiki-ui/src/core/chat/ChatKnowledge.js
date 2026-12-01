// Unternehmenswissen im allgemeinen Chat (Modus 0chat): holt vor der Antwort passende Auszüge
// aus den Wissensbereichen, auf die der Nutzer laut use_areas Zugriff hat (allowedAreaKeys,
// null = alle - gleiche Semantik wie /api/modes und handleWissenMode). Ohne Treffer bleibt der
// Chat unverändert. Ein Fehler oder Zeitüberschreitung der Suche darf den Chat nie blockieren.
const kb = require('../knowledge/KBService');
const { sourcesFromCitations, formatSourcesLine, translateForRetrieval, resolveDateHints } = require('./WissenChatMode');

// Deutlich strenger als die Bereichssuche (0.45 bzw. 0.35): im allgemeinen Chat ist ein Treffer
// nur dann gewollt, wenn er wirklich passt. Gemessen am KorKI-Bestand (2026-11-30): echte
// Treffer liegen bei <= ~0.23, fachfremde Pseudo-Treffer bei >= ~0.26.
const CHAT_KNOWLEDGE_MAX_DISTANCE = 0.25;
const CHAT_KNOWLEDGE_LIMIT = 6;
const CHAT_KNOWLEDGE_CHUNK_CHARS = 1500;
const MIN_QUESTION_CHARS = 12;
const SEARCH_TIMEOUT_MS = 6000;
// Die Bereichsübergreifende Suche läuft sequenziell über alle Bereiche (29 bei KorKI); wenige
// parallele Suchen reichen, weitere Anfragen laufen ohne Wissen weiter statt die DB zu stauen
// (siehe Ausfall 2026-08-31, project_korki_wissen_search_perf).
const MAX_PARALLEL_SEARCHES = 3;
let activeSearches = 0;

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Wissenssuche Timeout')), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Kurze/vage Folgefragen ("und was noch?") lassen sich allein nicht sinnvoll embedden: dann den
// letzten Gesprächsturn roh anhängen (ohne LLM-Zwischenschritt, wie im Wissen-Modus von KorKI).
function buildQuery(question, hist) {
  if (!hist || hist.length < 2) return question;
  if (question.length >= 40) return question;
  const histText = hist.slice(-2).map(m => String(m.content || '').slice(0, 300)).join(' ');
  return `${histText} ${question}`.trim();
}

/** Liefert Chunks [{pageContent, metadata, area, distance}] oder [] (nie ein Fehler). */
async function retrieveForChat({ question, history, allowedAreaKeys, userLanguage }) {
  const q = (question || '').trim();
  if (q.length < MIN_QUESTION_CHARS) return [];
  if (activeSearches >= MAX_PARALLEL_SEARCHES) {
    console.warn('Chat-Wissen übersprungen: zu viele parallele Suchen');
    return [];
  }
  activeSearches++;
  try {
    let dateHints = [];
    return await withTimeout((async () => {
      const retrievalQuestion = await translateForRetrieval(q, userLanguage);
      // "heute"/"morgen"/"1. August" als ISO-Datum anhängen (Speisepläne o. Ä. liegen als
      // "2026-12-01" im Wissen) - wie im Wissen-Modus, sonst findet die Suche sie nicht.
      const todayISO = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
      dateHints = resolveDateHints(retrievalQuestion, todayISO);
      const base = buildQuery(retrievalQuestion, history);
      const query = dateHints.length ? `${base} ${dateHints.join(' ')}` : base;
      const chunks = await kb.retrieveWissenChunksMulti(allowedAreaKeys, query, {
        limit: CHAT_KNOWLEDGE_LIMIT,
        maxDistance: CHAT_KNOWLEDGE_MAX_DISTANCE,
        searchAllAreas: true,
      });
      // Zusätzlich auf die zurückgegebene Distanz filtern: der Keyword-Pfad der Suche lässt
      // jedes Inhaltswort der Frage bis Rohdistanz 0.65 durch (z. B. "Gedicht", "Herbst"),
      // was für den allgemeinen Chat nur Rauschen wäre.
      // Chunks, die ein genanntes Datum wörtlich enthalten, sind exakte Treffer und bleiben.
      return chunks.filter((c) => c.distance <= CHAT_KNOWLEDGE_MAX_DISTANCE ||
        dateHints.some((d) => String(c.pageContent).includes(d)));
    })(), SEARCH_TIMEOUT_MS);
  } catch (e) {
    console.warn('Chat-Wissen fehlgeschlagen:', e.message);
    return [];
  } finally {
    activeSearches--;
  }
}

/** Zusatz für den System-Prompt; '' wenn keine Chunks. */
function knowledgePromptBlock(chunks) {
  if (!chunks.length) return '';
  const multiArea = new Set(chunks.map(c => c.area).filter(Boolean)).size > 1;
  const ctx = chunks.map((c, i) =>
    `[${i + 1}]${multiArea && c.area ? ` (Bereich: ${c.area})` : ''}\n${String(c.pageContent).slice(0, CHAT_KNOWLEDGE_CHUNK_CHARS)}`
  ).join('\n\n');
  return `\n\n---\nAuszüge aus dem Unternehmenswissen (nur nutzen, wenn sie die Frage tatsächlich beantworten helfen; ` +
    `sonst ignorieren und normal antworten):\n\n${ctx}\n---\n` +
    'Wenn du dich auf einen Auszug stützt, zitiere ihn mit seiner Nummer in eckigen Klammern (z. B. [2]). ' +
    'Nenne nur Auszüge, die du wirklich nutzt. Behaupte nicht, dass etwas in den Unterlagen steht, wenn du dich nicht auf einen Auszug stützt.';
}

/** Quellenzeile aus den im Antworttext zitierten Auszügen. */
function knowledgeSourcesLine(answerText, chunks) {
  return formatSourcesLine(sourcesFromCitations(answerText, chunks));
}

module.exports = { retrieveForChat, knowledgePromptBlock, knowledgeSourcesLine };
