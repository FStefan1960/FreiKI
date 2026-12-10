// Aufbereitung der Paperless-Dokumentliste für die Wissen-Verwaltung (Manager/Admin):
// "Alle Dokumente, die den Bereichs-Tag tragen" samt Metadaten und Wissensstatus.
// Reine Funktionen ohne Netzwerk/DB, damit testbar; der Abruf steckt in PaperlessService.

const { exactKey } = require('./SourceSimilarity');

const READY_TAG = 'ready-for-rag';
// Technische Tags, die in der Anzeige nur stören
const HIDDEN_TAGS = new Set([READY_TAG, 'ki-synced', 'not-yet-tagged']);

// Paperless-Tags, die zu GENAU diesem Bereich gehören: der Klarname ("br"), die Präfix-Form
// ("bereich-br") und, wenn der Bereich in areas.json einer Gruppe angehört (Feld "group"),
// "<gruppe>-<bereich>" ("oh-aws"). Ein Eltern-Bereich zeigt bewusst nur seine eigenen
// (allgemeinen) Dokumente, die Dokumente der Unterbereiche gehören nur zum Unterbereich.
function areaTagIds(tags, areaKey, group = null) {
  const key = String(areaKey || '').toLowerCase().trim();
  if (!key) return [];
  const g = String(group || '').toLowerCase().trim();
  const names = new Set([key, `bereich-${key}`]);
  if (g) names.add(`${g}-${key}`);
  return (tags || []).filter(t => names.has(String(t.name || '').toLowerCase().trim())).map(t => t.id);
}

function isoDate(v) {
  return v ? String(v).slice(0, 10) : null;
}

// status:
//  'wartet'      - Tag ready-for-rag steht noch dran, Übernahme ins Wissen steht aus
//  'im_wissen'   - im Wissen gefunden (Name normalisiert gleich)
//  'nicht_im_wissen' - weder wartend noch im Wissen (z.B. nie übernommen oder dort gelöscht)
function buildArchiveRows(docs, ctx) {
  const { tagNameById = new Map(), correspondentById = new Map(), typeById = new Map(), kbSources = [], paperlessUrl = '' } = ctx || {};
  const kbByKey = new Map();
  for (const s of kbSources) if (s && s.source) kbByKey.set(exactKey(s.source), s);
  const base = String(paperlessUrl || '').replace(/\/$/, '');
  return (docs || []).map(d => {
    const tagNames = (d.tags || []).map(id => tagNameById.get(id)).filter(Boolean);
    const lower = tagNames.map(n => n.toLowerCase());
    const waiting = lower.includes(READY_TAG);
    const kb = kbByKey.get(exactKey(d.title));
    return {
      id: d.id,
      title: d.title || '(ohne Titel)',
      created: isoDate(d.created_date || d.created),
      added: isoDate(d.added),
      correspondent: d.correspondent_name || correspondentById.get(d.correspondent) || null,
      document_type: d.document_type_name || typeById.get(d.document_type) || null,
      file: d.original_file_name || null,
      tags: tagNames.filter(n => !HIDDEN_TAGS.has(n.toLowerCase())),
      status: waiting ? 'wartet' : (kb ? 'im_wissen' : 'nicht_im_wissen'),
      chunks: kb ? kb.chunks : null,
      kb_added_at: kb ? (kb.added_at || null) : null,
      url: base ? `${base}/documents/${d.id}/details` : null,
    };
  });
}

function summarize(rows) {
  const out = { total: rows.length, im_wissen: 0, wartet: 0, nicht_im_wissen: 0 };
  for (const r of rows) out[r.status]++;
  return out;
}

module.exports = { areaTagIds, buildArchiveRows, summarize, READY_TAG };
