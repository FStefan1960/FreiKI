const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { config } = require('../../../shared/config');
const { getSession } = require('../../../core/auth/AuthMiddleware');
const { normArea } = require('../../../shared/utils/text');
const { uploadKB } = require('../../../infrastructure/storage/FileStorage');
const kbAreas = require('../../../core/knowledge/KBAreaRepository');
const kb = require('../../../core/knowledge/KBService');
const Paperless = require('../../../core/integrations/PaperlessService');
const { tryArchiveUpload } = require('../../../core/integrations/PaperlessUpload');
const { buildArchiveRows, summarize } = require('../../../core/knowledge/ArchiveList');
const { getBrandConfig } = require('../../../shared/config/BrandConfig');
const documents = require('../../../core/documents/DocumentService');
const { textToDocxBuffer } = require('../../../core/documents/DocxExportService');
const { markdownToSlideData, buildTitleImagePrompt, markdownToPptxBuffer, buildClosingSlide } = require('../../../core/documents/PptxExportService');
const userRepo = require('../../../core/auth/UserRepository');
const { buildPptxFromTemplate, resolveTemplateEntry, listAllTemplates } = require('../../../core/documents/PptxTemplateService');
const { generateAiImage } = require('../../../core/chat/MediaGenChatMode');
const { asyncHandler } = require('../../../shared/utils/asyncHandler');
const { safeEqual } = require('../../../shared/utils/security');

const router = express.Router();
router.use(express.json({ limit: '10mb' }));

// Wandelt eine Chat-Antwort (Markdown-Text) in eine .docx zum Download um
router.post('/api/export-docx', asyncHandler(async (req, res) => {
  const session = getSession(req);
  if (!session) return res.status(401).json({ error: 'Bitte neu anmelden.' });
  const { text, filename } = req.body || {};
  if (!text || !String(text).trim()) return res.status(400).json({ error: 'Kein Text übergeben' });

  const buffer = await textToDocxBuffer(text);
  const safeName = (filename || 'antwort').replace(/[^a-zA-Z0-9äöüÄÖÜß _-]/g, '').trim().slice(0, 80) || 'antwort';
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}.docx`);
  res.send(buffer);
}));

// Liste für das Vorlagen-Dropdown im Export-Modal (siehe message-actions.js) - eingeloggt,
// aber NICHT admin-only: jeder Nutzer soll beim Export wählen können, nur das Hochladen/
// Löschen selbst ist admin-only (siehe /api/admin/pptx-templates in adminRoutes.js).
router.get('/api/pptx-templates', asyncHandler(async (req, res) => {
  const session = getSession(req);
  if (!session) return res.status(401).json({ error: 'Bitte neu anmelden.' });
  res.json({ ok: true, templates: await listAllTemplates() });
}));

// Wandelt eine Chat-Antwort (Markdown mit #/##-Ueberschriften als Folien) in eine .pptx um.
// "template" ist eine Whitelist statt eines freien Pfads vom Client (siehe resolveTemplateEntry
// in PptxTemplateService.js, das fest einprogrammierte UND per Admin hochgeladene Vorlagen
// abdeckt) - alles außer "generic" nutzt eine echte .pptx-Vorlage mit Logo/Verlauf/Layouts,
// "generic" den alten pptxgenjs-Fallback ohne Branding und ohne Bildunterstützung. Optional
// wird ein KI-Titelbild fürs Deck generiert (kostet auf DeepInfra-Instanzen echtes Geld pro
// Export, daher per includeImage abschaltbar).
router.post('/api/export-pptx', asyncHandler(async (req, res) => {
  const session = getSession(req);
  if (!session) return res.status(401).json({ error: 'Bitte neu anmelden.' });
  const { text, filename, includeImage = true, template } = req.body || {};
  if (!text || !String(text).trim()) return res.status(400).json({ error: 'Kein Text übergeben' });

  const safeName = (filename || 'gliederung').replace(/[^a-zA-Z0-9äöüÄÖÜß _-]/g, '').trim().slice(0, 80) || 'gliederung';
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}.pptx`);

  if (template === 'generic') {
    return res.send(await markdownToPptxBuffer(text));
  }

  // "freiki-standard" (Admin-Upload einer eigenen Vorlage) ist, falls vorhanden, der
  // Standard - "freiki" (mitgelieferte Basisvorlage) bleibt als letzter Rueckfall, falls
  // die hochgeladene Vorlage mal geloescht wird oder ein unbekannter Key ankommt (die fest
  // einprogrammierte existiert immer, siehe TEMPLATES in PptxTemplateService.js).
  const templateEntry = (await resolveTemplateEntry(template))
    || (await resolveTemplateEntry('freiki-standard'))
    || (await resolveTemplateEntry('freiki'));
  const slides = markdownToSlideData(text);
  let titleImagePath = null;
  if (includeImage) {
    try {
      const { buffer: imgBuf, ext } = await generateAiImage(buildTitleImagePrompt(slides));
      titleImagePath = path.join(os.tmpdir(), `${crypto.randomUUID()}-pptx-title.${ext}`);
      fs.writeFileSync(titleImagePath, imgBuf);
    } catch (e) {
      console.warn('PPTX-Titelbild fehlgeschlagen, Export läuft ohne Bild weiter:', e.message);
    }
  }

  const profile = await userRepo.findProfileById(session.uid);
  const authorName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || session.username;
  slides.push(buildClosingSlide(authorName));

  try {
    const buffer = buildPptxFromTemplate(slides, { titleImagePath, templatePath: templateEntry.path });
    res.send(buffer);
  } finally {
    if (titleImagePath) fs.rmSync(titleImagePath, { force: true });
  }
}));

// Wissensbereiche aus Prompts-Dir auflisten (für n8n-Ingest-Workflows)
router.get('/api/kb-areas', (req, res) => {
  if (!config.KB_INGEST_API_KEY || !safeEqual(config.KB_INGEST_API_KEY, req.headers['x-api-key'])) {
    return res.status(403).json({ error: 'Ungültiger oder fehlender API-Key (Header X-API-Key)' });
  }
  const areas = fs.readdirSync(config.PROMPT_DIR)
    .filter(f => f.startsWith('w_') && f.endsWith('.md'))
    .map(f => f.slice(2, -3)); // w_stvo.md → stvo
  res.json({ areas });
});

// Paperless-ngx-Ingest: nimmt bereits OCR'ten Text entgegen (z.B. von n8n) und
// verlinkt jeden Chunk per source_url auf das Originaldokument in Paperless
router.post('/api/kb-ingest-text', asyncHandler(async (req, res) => {
  if (!config.KB_INGEST_API_KEY || !safeEqual(config.KB_INGEST_API_KEY, req.headers['x-api-key'])) {
    return res.status(403).json({ error: 'Ungültiger oder fehlender API-Key (Header X-API-Key)' });
  }
  const { bereich, text, source, source_url, replace } = req.body || {};
  if (!text || !text.trim()) return res.status(400).json({ error: 'Kein Text übergeben' });
  try {
    const result = await kb.ingestText(bereich, text, source, source_url, { replace: !!replace });
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error('kb-ingest-text Fehler:', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Einlesen fehlgeschlagen: ' + e.message });
  }
}));

// Prüft, ob die aktuelle Session einen Bereich per kb-upload/kb-documents verwalten darf
// (Admin: alles; Manager: nur die in session.manage gelisteten Bereiche).
function assertKbWriteAccess(req, res, bereich) {
  const session = getSession(req);
  if (!session || !['admin', 'manager'].includes(session.role)) {
    res.status(403).json({ error: 'Keine Berechtigung. Nur Admins und Manager können Dokumente verwalten.' });
    return null;
  }
  if (session.role === 'manager' && session.manage && session.manage.length) {
    const allowed = session.manage.map(normArea);
    if (!allowed.includes(normArea(bereich))) {
      res.status(403).json({ error: 'Kein Schreibrecht für diesen Bereich.' });
      return null;
    }
  }
  return session;
}

// Admin-UI: vorhandene Dokumente eines Bereichs auflisten (für gezieltes Löschen statt
// "Bereich leeren"; verhindert stillschweigend liegenbleibende Altversionen, siehe kb-documents-Delete).
router.get('/api/kb-documents', asyncHandler(async (req, res) => {
  const bereich = (req.query.bereich || '').toLowerCase().trim();
  if (!assertKbWriteAccess(req, res, bereich)) return;
  try {
    const docs = await kb.listSources(bereich);
    res.json({ documents: docs });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Laden fehlgeschlagen: ' + e.message });
  }
}));

// Manager/Admin: alle Paperless-Dokumente mit dem Bereichs-Tag samt Metadaten und Wissensstatus
// (im Wissen / wartet auf Übernahme / nicht im Wissen). Nur lesend; gleiche Rechte wie kb-documents.
router.get('/api/kb-archive', asyncHandler(async (req, res) => {
  const bereich = (req.query.bereich || '').toLowerCase().trim();
  if (!assertKbWriteAccess(req, res, bereich)) return;
  try {
    const [pl, sources] = await Promise.all([Paperless.listDocumentsByArea(bereich), kb.listSources(bereich)]);
    const rows = buildArchiveRows(pl.docs, {
      tagNameById: pl.tagNameById, correspondentById: pl.correspondentById, typeById: pl.typeById,
      kbSources: sources, paperlessUrl: getBrandConfig().paperlessUrl || '',
    });
    res.json({ documents: rows, summary: summarize(rows), tag_found: pl.tagFound, truncated: !!pl.truncated });
  } catch (e) {
    console.error('kb-archive Fehler:', e.message);
    res.status(e.status || 502).json({ error: e.status ? e.message : 'Archiv (Paperless) nicht erreichbar: ' + e.message });
  }
}));

// Admin-UI: einzelnes Dokument (alle Chunks mit diesem "source"-Namen) aus einem Bereich löschen
router.delete('/api/kb-documents', asyncHandler(async (req, res) => {
  const { bereich, source } = req.body || {};
  const b = (bereich || '').toLowerCase().trim();
  if (!assertKbWriteAccess(req, res, b)) return;
  if (!source) return res.status(400).json({ error: 'Kein Dokument angegeben' });
  try {
    const result = await kb.deleteBySource(b, source);
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Löschen fehlgeschlagen: ' + e.message });
  }
}));

router.post('/api/kb-upload', uploadKB.array('files', 20), asyncHandler(async (req, res) => {
  const session = getSession(req);
  if (!session || !['admin', 'manager'].includes(session.role)) {
    return res.status(403).json({ error: 'Keine Berechtigung. Nur Admins und Manager können Dokumente einlesen.' });
  }
  if (session.role === 'manager' && session.manage && session.manage.length) {
    const allowed = session.manage.map(normArea);
    if (!allowed.includes(normArea(req.body.bereich))) {
      return res.status(403).json({ error: 'Kein Schreibrecht für diesen Bereich.' });
    }
  }
  const bereich = (req.body.bereich || '').toLowerCase().trim();
  const table = kbAreas.getTable(bereich);
  if (!table) return res.status(400).json({ error: 'Unbekannter Bereich: ' + bereich });
  if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'Keine Dateien hochgeladen' });

  const clearFirst = req.body.clear === 'true';
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.flushHeaders();
  const send = (data) => res.write('data: ' + JSON.stringify(data) + '\n\n');

  try {
    if (clearFirst) {
      await kb.clearTable(table);
      send({ type: 'info', msg: 'Tabelle geleert – alle bisherigen Dokumente entfernt.' });
    }

    let totalInserted = 0;
    let archivedCount = 0;
    for (const file of req.files) {
      const fname = file.originalname;
      send({ type: 'progress', msg: 'Extrahiere Text: ' + fname });
      try {
        // Bevorzugt: Original ins Paperless-Archiv, Übernahme ins Wissen per Paperless-Sync.
        if (await tryArchiveUpload(file, bereich, send)) { archivedCount++; continue; }
        const text = await documents.extractForKB(file, msg => send({ type: 'progress', msg }));
        if (text === null) {
          send({ type: 'warn', msg: fname + ': nur PDF/TXT/MD/DOCX unterstützt, übersprungen.' });
          continue;
        }
        const chunks = kb.withContextPrefix(bereich, fname, kb.chunkText(text, fname));
        send({ type: 'progress', msg: fname + ': ' + chunks.length + ' Abschnitte – erstelle Embeddings…' });
        const inserted = await kb.insertChunks(table, chunks);
        totalInserted += inserted;
        send({ type: 'file_done', msg: fname + ': ' + inserted + ' Abschnitte gespeichert.', count: inserted });
      } catch (e) {
        send({ type: 'error', msg: 'Fehler bei ' + fname + ': ' + e.message });
      } finally {
        try { fs.unlinkSync(file.path); } catch (_) {}
      }
    }
    send({ type: 'done', msg: 'Fertig! ' + (archivedCount ? archivedCount + ' Datei(en) im Archiv abgelegt (Übernahme ins Wissen per Sync). ' : '') + ((totalInserted || !archivedCount) ? totalInserted + ' Abschnitte in "' + kbAreas.getLabel(bereich) + '" gespeichert.' : ''), inserted: totalInserted });
  } catch (e) {
    send({ type: 'error', msg: 'Fehler: ' + e.message });
  }
  res.end();
}));

module.exports = router;
