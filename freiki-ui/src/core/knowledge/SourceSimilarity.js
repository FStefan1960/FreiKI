// Erkennt Dokumentnamen, die sehr wahrscheinlich dieselbe Unterlage in einer anderen Fassung sind
// (z.B. "Konzept_v1" / "Konzept_v2", "Konzept 2025" / "Konzept 2026", "Konzept - Kopie").
//
// Hintergrund: Ein neues Dokument ersetzt ein altes nur bei gleichem (normalisiertem) Namen, siehe
// KBService.deleteBySource(). Bei hochzählenden Dateinamen bleiben beide Fassungen nebeneinander
// im Wissen, und die KI kann die veraltete zitieren. Diese Funktionen machen das sichtbar - sie
// verändern nichts, es sind nur Hinweise.

const EXT_RE = /\.(pdf|docx?|pptx?|xlsx?|odt|txt|rtf)$/i;
// Wörter, die an einem Dateinamen typischerweise eine Fassung/Kopie kennzeichnen
const VERSION_WORDS = '(?:v|ver|version|vers|rev|fassung|stand|entwurf|final|finale|neu|neue|alt|alte|aktuell|aktuelle|kopie|copy|korrigiert|überarbeitet|ueberarbeitet)';

// Zwei Schlüssel pro Name:
//  strong - ohne Endung, Jahre/Datum, Klammerzusätze und ausdrückliche Fassungsmarker (v2, final, Kopie, Stand ...)
//  base   - wie strong, zusätzlich ohne nackte Endziffern ("Leitbild1", "Wahlordnung-1-1")
// Nackte Endziffern allein gelten NICHT als Fassung: "StVO1" ... "StVO53" oder "Rundschreiben-79/81" sind
// verschiedene Dokumente. Sie zählen nur, wenn zugleich ein Dokument ohne Ziffer existiert
// ("Leitbild" neben "Leitbild1" = vermutlich eine Kopie).
function keys(source) {
  let s = String(source || '').toLowerCase().trim().normalize('NFC').replace(EXT_RE, '');
  s = s.replace(/(?<!\d)\d{4}[-_.]\d{1,2}[-_.]\d{1,2}(?!\d)/g, ' ')
       .replace(/(?<!\d)\d{1,2}[-_.]\d{1,2}[-_.](?:\d{4}|\d{2})(?!\d)/g, ' ')
       .replace(/(?<!\d)(?:19|20)\d{2}(?!\d)/g, ' ');
  s = s.replace(/\(\s*(?:\d+|[^)]*)\s*\)/g, ' ');
  const tail = new RegExp('[\\s_\\-.]+' + VERSION_WORDS + '(?:[\\s_\\-.]*\\d+(?:\\.\\d+)*)?$');
  let prev;
  s = s.trim();
  do { prev = s; s = s.replace(tail, '').trim(); } while (s !== prev && s.length);
  s = s.replace(new RegExp('^' + VERSION_WORDS + '[\\s_\\-.]*\\d*[\\s_\\-.]+'), '');
  const strong = s.replace(/[^a-z0-9äöüß]+/g, ' ').trim();
  const base = strong.replace(/(?:\s*\d+)+$/, '').trim();
  return { strong, base };
}

function similarityKey(source) { return keys(source).strong; }

// Normalisierter Name wie in KBService.normalizeSourceName (identische Namen werden ohnehin ersetzt).
function exactKey(source) {
  return String(source || '').toLowerCase().trim().normalize('NFC').replace(/\.(pdf|docx?|pptx?)$/i, '');
}

function related(a, b) {
  if (a.strong.length < 4 || b.strong.length < 4) return false;
  if (a.strong === b.strong) return true;
  return a.base.length >= 4 && a.base === b.base && (a.strong === a.base || b.strong === b.base);
}

// Liefert aus `existing` (Liste von Namen) alle, die zu `source` ähnlich, aber nicht gleich sind.
function findSimilarSources(source, existing) {
  const k = keys(source);
  const own = exactKey(source);
  return (existing || []).filter(e => e && exactKey(e) !== own && related(k, keys(e)));
}

// Für die Dokumentliste: je Eintrag die ähnlichen anderen Einträge (Namen), nur wenn es welche gibt.
function groupSimilar(sources) {
  const all = sources.map(name => ({ name, k: keys(name) }));
  const result = new Map();
  for (const a of all) {
    const rel = all.filter(b => b !== a && exactKey(b.name) !== exactKey(a.name) && related(a.k, b.k)).map(b => b.name);
    if (rel.length) result.set(a.name, rel);
  }
  return result;
}

module.exports = { similarityKey, findSimilarSources, groupSimilar, exactKey };
