// Menü-Upload (Wissen verwalten -> Dokumente einlesen): legt die Datei als Original im
// Paperless-Archiv ab, mit Bereichs-Tag und "ready-for-rag". Die Übernahme ins Wissen erledigt
// der Paperless-Sync (alle 15 Minuten) - dadurch gibt es Original-Link, Ersetzen bei gleichem
// Titel und den Kontext-Präfix wie beim Mail-Weg. Schlägt etwas fehl, gibt tryArchiveUpload
// false zurück und die Route fällt auf den bisherigen Direkt-Upload zurück.
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const FormData = require('form-data');
const { config } = require('../../shared/config');
const kbAreas = require('../knowledge/KBAreaRepository');
const { READY_TAG } = require('../knowledge/ArchiveList');

const ARCHIVE_EXT = new Set(['.pdf', '.txt', '.docx']);
const auth = () => ({ Authorization: `Token ${config.PAPERLESS_TOKEN}` });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function listTags() {
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const r = await fetch(`${config.PAPERLESS_INTERNAL_URL}/api/tags/?page_size=200&page=${page}`, { headers: auth() });
    if (!r.ok) throw new Error('Tags -> ' + r.status);
    const d = await r.json();
    out.push(...(d.results || []));
    if (!d.next) break;
  }
  return out;
}

// Gleiche Namensregel wie der Paperless-Sync: Tag "<bereich>" oder "<gruppe>-<bereich>"
// (die "bereich-"-Form versteht der Sync nicht und wird deshalb bewusst nicht benutzt).
function pickAreaTag(tags, areaKey) {
  const key = String(areaKey || '').toLowerCase().trim();
  const group = String(kbAreas.getGroup(key) || '').toLowerCase().trim();
  const byName = n => tags.find(t => String(t.name || '').toLowerCase().trim() === n);
  return byName(key) || (group ? byName(`${group}-${key}`) : null) || null;
}

async function waitForTask(taskId, maxMs = 60000) {
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    await sleep(2000);
    try {
      const r = await fetch(`${config.PAPERLESS_INTERNAL_URL}/api/tasks/?task_id=${encodeURIComponent(taskId)}`, { headers: auth() });
      if (!r.ok) continue;
      const d = await r.json();
      const t = Array.isArray(d) ? d[0] : (d.results || [])[0];
      if (!t) continue;
      // Paperless 2.x liefert "SUCCESS"/"result"/"related_document", 3.x "success"/"result_data"/
      // "related_document_ids" - beide Formen werden verstanden.
      const st = String(t.status || '').toUpperCase();
      if (st === 'SUCCESS') {
        const ids = Array.isArray(t.related_document_ids) ? t.related_document_ids : [];
        return { state: 'SUCCESS', docId: ids[0] || t.related_document || null };
      }
      if (st === 'FAILURE') {
        return { state: 'FAILURE', message: String(t.result_message || t.result || JSON.stringify(t.result_data || '') || '') };
      }
    } catch (_) { /* nächster Versuch */ }
  }
  return { state: 'PENDING' };
}

async function tryArchiveUpload(file, bereich, send) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!config.PAPERLESS_TOKEN || !ARCHIVE_EXT.has(ext)) return false;
  const fname = file.originalname;
  try {
    const tags = await listTags();
    const areaTag = pickAreaTag(tags, bereich);
    const readyTag = tags.find(t => String(t.name).toLowerCase() === READY_TAG);
    if (!areaTag || !readyTag) {
      send({ type: 'warn', msg: `${fname}: Archiv-Tag für diesen Bereich fehlt, lese direkt ein (ohne Original-Link).` });
      return false;
    }
    const title = fname.replace(/\.[^.]+$/, '');
    const form = new FormData();
    // Als Buffer (nicht als Stream), damit die Länge bekannt ist: chunked-Uploads lehnt Paperless mit
    // "No file was submitted" ab.
    form.append('document', fs.readFileSync(file.path), { filename: fname });
    form.append('title', title);
    form.append('tags', String(areaTag.id));
    form.append('tags', String(readyTag.id));
    send({ type: 'progress', msg: `${fname}: lege Original im Archiv ab…` });
    const r = await fetch(`${config.PAPERLESS_INTERNAL_URL}/api/documents/post_document/`, {
      method: 'POST', headers: { ...auth(), ...form.getHeaders() }, body: form,
    });
    if (!r.ok) throw new Error('Archiv antwortet ' + r.status);
    const taskId = String(await r.json());
    const res = await waitForTask(taskId);
    if (res.state === 'FAILURE') {
      const dup = /duplicate|already exists/i.test(res.message);
      send({ type: 'warn', msg: dup
        ? `${fname}: Diese Datei liegt bereits im Archiv (identischer Inhalt), nichts Neues abgelegt.`
        : `${fname}: Archiv hat die Datei abgelehnt (${res.message.slice(0, 160)}).` });
      return true; // nicht zusätzlich direkt einlesen
    }
    send({ type: 'file_done', msg: res.state === 'SUCCESS'
      ? `${fname}: im Archiv abgelegt (Dokument ${res.docId || '?'}). Übernahme ins Wissen in etwa 15 Minuten, danach mit Original-Link.`
      : `${fname}: ans Archiv übergeben, wird noch verarbeitet. Übernahme ins Wissen in etwa 15 Minuten.`, count: 0, archived: true });
    return true;
  } catch (e) {
    send({ type: 'warn', msg: `${fname}: Archiv nicht erreichbar (${e.message}), lese direkt ein (ohne Original-Link).` });
    return false;
  }
}

module.exports = { tryArchiveUpload, pickAreaTag };
