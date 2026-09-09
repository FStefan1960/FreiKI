const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const fetch = require('node-fetch');
const { config } = require('../../../shared/config');
const { getBrandConfig, updateBrandConfig, ALLOWED_FIELDS, publishBreakingNews, clearBreakingNews } = require('../../../shared/config/BrandConfig');
const { adminSession } = require('../../../core/auth/AuthMiddleware');
const AuthService = require('../../../core/auth/AuthService');
const users = require('../../../core/auth/UserRepository');
const prompts = require('../../../core/chat/PromptService');
const { translateAllLangs } = require('../../../core/chat/PromptTranslator');
const chatRepo = require('../../../core/chat/ChatRepository');
const auditLog = require('../../../core/audit/AdminAuditRepository');
const sensitiveLog = require('../../../core/audit/SensitiveQueryLog');
const kbAreas = require('../../../core/knowledge/KBAreaRepository');
const { asyncHandler } = require('../../../shared/utils/asyncHandler');
const { parseFrontmatter, slugifyForFilename, normArea } = require('../../../shared/utils/text');
const jobsScheduler = require('../../../jobs/scheduler');
const feedbackReport = require('../../../jobs/feedbackReport');
const usageStatsReport = require('../../../jobs/usageStatsReport');
const gpuMetricsReport = require('../../../jobs/gpuMetricsReport');
const { uploadPptxTemplate } = require('../../storage/FileStorage');
const pptxTemplateRepo = require('../../../core/documents/PptxTemplateRepository');
const pptxTemplateService = require('../../../core/documents/PptxTemplateService');

const router = express.Router();
router.use(['/admin', '/api/admin'], express.json({ limit: '256kb' }));

// ── Admin: editierbare Konfigurations-Seite ──────────────────
// Die Seite selbst (GET) bleibt öffentlich erreichbar, rendert aber KEINE
// Konfigurationswerte mehr server-seitig - die lädt load() erst per fetch() nach
// (Session-Cookie wird automatisch mitgeschickt). So bleibt mattermostUrl/paperlessUrl
// etc. tatsächlich hinter requireAdmin, ohne dass die Seite für normale
// Browser-Navigation unerreichbar wird (siehe requireAdmin-Kommentar unten).
function adminConfigPage(saved) {
  const field = (key, label, type = 'text') => {
    const isColor = type === 'color';
    return `
    <div class="field">
      <label for="${key}">${label}</label>
      <div class="input-row">
        ${isColor ? `<input type="color" id="${key}_picker" value="#000000"
          oninput="document.getElementById('${key}').value=this.value;preview()">` : ''}
        <input type="text" id="${key}" name="${key}" value=""
          ${isColor ? `oninput="document.getElementById('${key}_picker').value=this.value;preview()"` : ''}>
      </div>
    </div>`;
  };
  return `<!DOCTYPE html><html lang="de"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Konfiguration</title>
<style>
*{box-sizing:border-box}
body{font-family:system-ui,sans-serif;margin:0;background:#f4f6fa;color:#15294a}
.wrap{max-width:960px;margin:0 auto;padding:32px 24px;display:grid;grid-template-columns:1fr 340px;gap:32px;align-items:start}
@media(max-width:700px){.wrap{grid-template-columns:1fr}}
h1{font-size:22px;font-weight:800;margin:0 0 4px}
.sub{color:#5a6b82;font-size:13px;margin:0 0 24px}
.card{background:#fff;border-radius:14px;box-shadow:0 1px 6px rgba(0,0,0,.07);padding:24px}
.card h2{font-size:14px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#5a6b82;margin:0 0 18px}
.field{margin-bottom:16px}
.field label{display:block;font-size:12px;font-weight:600;color:#5a6b82;margin-bottom:4px;text-transform:uppercase;letter-spacing:.04em}
.input-row{display:flex;gap:8px;align-items:center}
input[type=text]{width:100%;padding:9px 12px;border:1px solid #d8e0ec;border-radius:8px;font-size:14px;color:#15294a;background:#fff;outline:none}
input[type=text]:focus{border-color:#1f54c0;box-shadow:0 0 0 3px rgba(31,84,192,.12)}
input[type=color]{width:40px;height:38px;padding:2px;border:1px solid #d8e0ec;border-radius:8px;cursor:pointer;flex-shrink:0}
.btn-save{width:100%;padding:12px;background:var(--pk,#1f54c0);color:#fff;border:none;border-radius:10px;font-weight:700;font-size:15px;cursor:pointer;margin-top:8px;transition:background .15s}
.btn-save:hover{filter:brightness(.9)}
.toast{display:none;background:#22a05a;color:#fff;border-radius:10px;padding:12px 16px;margin-bottom:20px;font-size:14px;font-weight:600}
.toast.show{display:block}
.preview-box{position:sticky;top:24px}
.preview-header{background:var(--pv-navy,#14306b);border-radius:12px 12px 0 0;padding:14px 18px;display:flex;align-items:center;gap:12px}
.preview-header img{height:32px;object-fit:contain;max-width:160px}
.preview-body{background:#f4f6fa;border-radius:0 0 12px 12px;padding:18px}
.preview-btn{display:inline-block;padding:9px 18px;border-radius:8px;background:var(--pv-primary,#1f54c0);color:#fff;font-weight:700;font-size:13px;border:none;cursor:default}
.preview-tagline{font-size:12px;color:#5a6b82;margin-top:10px}
.preview-card{background:#fff;border-radius:10px;padding:14px;margin-top:12px;font-size:13px;border:1px solid #e3e8f0}
.preview-card strong{color:var(--pv-primary,#1f54c0)}
code{background:#eaf0fe;color:#1f54c0;padding:1px 6px;border-radius:4px;font-size:12px}
a.back{font-size:13px;color:#5a6b82;text-decoration:none;display:inline-block;margin-bottom:20px}
a.back:hover{color:#1f54c0}
</style></head><body>
<div style="max-width:960px;margin:24px auto;padding:0 24px">
  <a href="/" class="back">← Zurück zur App</a>
  <h1 id="pv-name">Instanz-Konfiguration</h1>
  <p class="sub">Instanz-Konfiguration · Änderungen werden sofort aktiv, kein Neustart erforderlich</p>
  ${saved ? '<div class="toast show">Konfiguration gespeichert.</div>' : ''}
  <div id="auth-error" style="display:none;background:#fdeaea;color:#b3261e;border-radius:8px;padding:10px 14px;font-size:13px;margin-bottom:12px"></div>
</div>
<div class="wrap" id="config-wrap" style="display:none">
  <form id="config-form" onsubmit="return save(event)">
    <div class="card" style="margin-bottom:20px">
      <h2>Identität</h2>
      ${field('name',    'App-Name (z. B. FreiKI, MeineKI, KorKI)')}
      ${field('tagline', 'Untertitel')}
      ${field('logo',    'Logo-Pfad oder URL')}
      ${field('supportEmail', 'Support-E-Mail (optional)')}
    </div>
    <div class="card" style="margin-bottom:20px">
      <h2>Farben</h2>
      ${field('color',       'Primärfarbe',          'color')}
      ${field('colorHover',  'Hover-Farbe',          'color')}
      ${field('colorActive', 'Aktiv-Farbe',          'color')}
      ${field('navy',        'Header-/Footer-Farbe', 'color')}
    </div>
    <div class="card" style="margin-bottom:20px">
      <h2>Verknüpfte Dienste</h2>
      ${field('mattermostUrl', 'Mattermost-URL')}
      ${field('paperlessUrl',  'Paperless-URL')}
    </div>
    <div class="card">
      <h2>Service Worker</h2>
      ${field('swVersion', 'Cache-Version (bei Farbwechsel +1)')}
      <p style="font-size:12px;color:#5a6b82;margin:4px 0 12px">Wenn Farben oder Logo geändert werden, diese Zahl um 1 erhöhen, damit der Browser-Cache geleert wird.</p>
      <div id="save-error" style="display:none;background:#fdeaea;color:#b3261e;border-radius:8px;padding:10px 14px;font-size:13px;margin-bottom:12px"></div>
      <button type="submit" class="btn-save" id="save-btn">Speichern</button>
    </div>
    <div class="card" id="bn-card" style="margin-top:20px">
      <h2>Breaking News (Login-Hinweis)</h2>
      <p style="font-size:12px;color:#5a6b82;margin:0 0 14px">Wird allen Nutzer:innen beim nächsten Login einmalig als Hinweis-Modal angezeigt. Beim Veröffentlichen einer neuen Nachricht wird die Kenntnisnahme aller Nutzer zurückgesetzt.</p>
      <div id="bn-current" style="font-size:12px;color:#5a6b82;margin-bottom:8px"></div>
      <textarea id="bn-text" rows="4" style="width:100%;padding:9px 12px;border:1px solid #d8e0ec;border-radius:8px;font-size:14px;color:#15294a;font-family:inherit;resize:vertical"></textarea>
      <div id="bn-error" style="display:none;background:#fdeaea;color:#b3261e;border-radius:8px;padding:10px 14px;font-size:13px;margin-top:12px"></div>
      <div style="display:flex;gap:10px;margin-top:12px;flex-wrap:wrap">
        <button type="button" class="btn-save" style="margin-top:0;width:auto;padding:12px 18px" onclick="publishBreakingNews()">Veröffentlichen</button>
        <button type="button" class="btn-save" style="margin-top:0;width:auto;padding:12px 18px;background:#8a94a6" onclick="clearBreakingNews()">Zurückziehen</button>
      </div>
    </div>
  </form>

  <div class="preview-box">
    <div class="card">
      <h2>Live-Vorschau</h2>
      <div class="preview-header" id="pv-header">
        <img id="pv-logo" src="" alt="" onerror="this.style.display='none'">
      </div>
      <div class="preview-body">
        <div id="pv-tagline" class="preview-tagline"></div>
        <div class="preview-card">
          Willkommen bei <strong id="pv-name2"></strong>! Wie kann ich Ihnen helfen?
        </div>
        <div style="margin-top:14px">
          <button class="preview-btn" id="pv-btn">Senden</button>
        </div>
      </div>
    </div>
    <p style="font-size:11px;color:#93a1b5;margin-top:12px;text-align:center">
      Farben werden im Browser erst nach Seiten-Reload übernommen.
    </p>
  </div>
</div>

<script>
function preview() {
  const get = id => document.getElementById(id)?.value || '';
  const name     = get('name')    || 'Instanz-Konfiguration';
  const tagline  = get('tagline') || '';
  const logo     = get('logo')    || '';
  const primary  = get('color')   || '#1f54c0';
  const navy     = get('navy')    || '#14306b';
  document.getElementById('pv-name').textContent  = name;
  document.getElementById('pv-name2').textContent = name;
  document.getElementById('pv-tagline').textContent = tagline;
  const logoEl = document.getElementById('pv-logo');
  logoEl.src = logo;
  logoEl.style.display = logo ? '' : 'none';
  document.getElementById('pv-header').style.background = navy;
  document.getElementById('pv-btn').style.background    = primary;
  document.getElementById('pv-name2').style.color       = primary;
  document.querySelector('.btn-save').style.background  = primary;
}
document.querySelectorAll('input[type=text]').forEach(el => el.addEventListener('input', preview));

// GET /admin/config selbst ist öffentlich erreichbar, rendert aber keine Werte mehr
// server-seitig - die holt load() per fetch() nach (Session-Cookie wird automatisch
// mitgeschickt). So bleiben mattermostUrl/paperlessUrl etc. tatsächlich hinter
// requireAdmin (/api/admin/brand-config), ohne dass die Seite für normale Navigation
// unerreichbar wird.
async function load() {
  const errEl = document.getElementById('auth-error');
  try {
    const res = await fetch('/api/admin/brand-config');
    if (!res.ok) {
      errEl.textContent = res.status === 403 ? 'Kein Zugriff (nur für Administratoren).' : 'Fehler beim Laden: ' + res.status;
      errEl.style.display = 'block';
      return;
    }
    const b = await res.json();
    const fields = ${JSON.stringify(ALLOWED_FIELDS)};
    for (const k of fields) {
      const el = document.getElementById(k);
      if (el) el.value = b[k] || '';
      const picker = document.getElementById(k + '_picker');
      if (picker && b[k]) picker.value = b[k];
    }
    document.getElementById('config-wrap').style.display = '';
    document.title = (b.name || 'Instanz') + ' – Konfiguration';
    preview();
    loadBreakingNews();
  } catch (e) {
    errEl.textContent = 'Verbindungsfehler: ' + e.message;
    errEl.style.display = 'block';
  }
}
load();

async function loadBreakingNews() {
  try {
    const res = await fetch('/api/admin/breaking-news');
    if (!res.ok) return;
    const d = await res.json();
    document.getElementById('bn-text').value = d.text || '';
    document.getElementById('bn-current').textContent = d.text
      ? 'Aktuell aktiv (Version ' + d.version + ').'
      : 'Aktuell keine aktive Nachricht.';
  } catch (e) { /* Karte bleibt leer, kein Blocker fuer den Rest der Seite */ }
}

async function publishBreakingNews() {
  const errEl = document.getElementById('bn-error');
  errEl.style.display = 'none';
  const text = document.getElementById('bn-text').value.trim();
  if (!text) { errEl.textContent = 'Bitte einen Text eingeben.'; errEl.style.display = 'block'; return; }
  try {
    const res = await fetch('/api/admin/breaking-news', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    });
    if (res.ok) {
      loadBreakingNews();
    } else {
      const d = await res.json().catch(() => ({}));
      errEl.textContent = 'Fehler: ' + (d.error || res.status);
      errEl.style.display = 'block';
    }
  } catch (e) {
    errEl.textContent = 'Verbindungsfehler: ' + e.message;
    errEl.style.display = 'block';
  }
}

async function clearBreakingNews() {
  if (!confirm('Aktuelle Breaking-News-Nachricht zurückziehen?')) return;
  try {
    await fetch('/api/admin/breaking-news', { method: 'DELETE' });
    loadBreakingNews();
  } catch (e) { /* Karte zeigt beim naechsten Laden ohnehin den echten Stand */ }
}

// Formular postet als fetch() statt eines nativen <form method="POST">, damit ein Fehler
// (z. B. 403 bei fehlender Admin-Rolle) im Formular angezeigt werden kann statt auf eine
// Fehlerseite zu navigieren. adminSession() prüft das HttpOnly-Session-Cookie, das bei
// Same-Origin-fetch() automatisch mitgeschickt wird.
async function save(ev) {
  ev.preventDefault();
  const errEl = document.getElementById('save-error');
  const btn = document.getElementById('save-btn');
  errEl.style.display = 'none';
  const fields = ${JSON.stringify(ALLOWED_FIELDS)};
  const body = Object.fromEntries(fields.map(k => [k, document.getElementById(k)?.value || '']));
  btn.disabled = true;
  try {
    const res = await fetch('/admin/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (res.ok) {
      window.location.href = '/admin/config?saved=1';
    } else {
      const d = await res.json().catch(() => ({}));
      errEl.textContent = 'Fehler: ' + (d.error || res.status);
      errEl.style.display = 'block';
    }
  } catch (e) {
    errEl.textContent = 'Verbindungsfehler: ' + e.message;
    errEl.style.display = 'block';
  }
  btn.disabled = false;
  return false;
}
</script>
</body></html>`;
}

router.get('/admin/config', (req, res) => {
  res.type('html').send(adminConfigPage(req.query.saved === '1'));
});

function requireAdmin(req, res, next) {
  const admin = adminSession(req);
  if (!admin) return res.status(403).json({ error: 'Nur für Administratoren' });
  req.admin = admin;
  next();
}
// Auf /admin und /api/admin beschränkt statt router.use(requireAdmin) ohne Pfad: dieser
// Router hängt in app.js an der Wurzel (app.use(require('./routes/adminRoutes'))), ein
// pfadloses .use() hätte JEDEN Request blockiert, der keine der obigen Routen matcht -
// also auch /api/health, /api/chat etc. aus ganz anderen Routendateien.
router.use('/admin', requireAdmin);
router.use('/api/admin', requireAdmin);

router.get('/api/admin/brand-config', (req, res) => {
  const b = getBrandConfig();
  res.json(Object.fromEntries(ALLOWED_FIELDS.map((k) => [k, b[k]])));
});

router.post('/admin/config', asyncHandler(async (req, res) => {
  try {
    await updateBrandConfig(req.body);
    res.json({ ok: true });
  } catch (e) {
    console.error('Fehler beim Speichern der Konfiguration:', e.message);
    res.status(500).json({ error: 'Fehler beim Speichern' });
  }
}));

// ── Breaking News (Login-Hinweis, siehe BrandConfig.publishBreakingNews) ──
router.get('/api/admin/breaking-news', (req, res) => {
  const b = getBrandConfig();
  res.json({ text: b.breakingNewsText || '', version: b.breakingNewsVersion || 0 });
});

router.post('/api/admin/breaking-news', asyncHandler(async (req, res) => {
  const text = (req.body.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Text erforderlich' });
  try {
    await publishBreakingNews(text);
    auditLog.log(req.admin, 'breaking_news.publish', { version: getBrandConfig().breakingNewsVersion });
    res.json({ ok: true });
  } catch (e) {
    console.error('breaking-news publish:', e.message);
    res.status(500).json({ error: 'Fehler beim Veröffentlichen' });
  }
}));

router.delete('/api/admin/breaking-news', asyncHandler(async (req, res) => {
  try {
    await clearBreakingNews();
    auditLog.log(req.admin, 'breaking_news.clear', {});
    res.json({ ok: true });
  } catch (e) {
    console.error('breaking-news clear:', e.message);
    res.status(500).json({ error: 'Fehler beim Zurückziehen' });
  }
}));

router.get('/api/admin/areas', (req, res) => {
  // group/groupLabel (aus areas.json) sind optional - nur gesetzt, wenn der Bereich einer
  // übergeordneten Kategorie zugeordnet ist (z.B. AWS/AD/ID/Rufbereitschaft → OH). Erlaubt
  // der Rechte-/Upload-UI, Unterkategorien gruppiert darzustellen.
  res.json(prompts.modesConfig.filter(prompts.isWissenMode).map(m => {
    const group = kbAreas.getGroup(normArea(m.key));
    return group
      ? { key: m.key, title: m.title, group, groupLabel: kbAreas.getLabel(group) }
      : { key: m.key, title: m.title };
  }));
});

// ── Prompt-Editor: Werkzeug-Prompts (prompts/*.md) direkt in der App bearbeiten statt per
// SSH. Nur ein Teil des Frontmatters ist editierbar (PROMPT_META_FIELDS) - Sprachvarianten
// (title_en, hint_fr, ...) bleiben beim Speichern unangetastet, da sie beim Merge mit dem
// vorher eingelesenen existingMeta erhalten bleiben. reloadPrompts() macht Änderungen sofort
// live, ohne Container-Neustart (siehe PromptService.js).
const PROMPT_META_FIELDS = ['icon', 'title', 'desc', 'welcome', 'hint', 'workspace', 'order', 'websearch', 'multifile', 'hidden', 'paperless', 'imagegen', 'musicgen', 'qrgen', 'examples'];
const PROMPT_BOOL_FIELDS = ['websearch', 'multifile', 'hidden', 'paperless', 'imagegen', 'musicgen', 'qrgen'];

function promptFilePath(key) {
  if (!/^[a-zA-Z0-9_]+$/.test(key || '')) return null;
  const file = key === '_base' ? '_base.md' : `${key}.md`;
  const full = path.join(config.PROMPT_DIR, file);
  // Directory-Traversal-Schutz: Ergebnis muss weiterhin direkt im PROMPT_DIR liegen.
  if (path.dirname(full) !== path.resolve(config.PROMPT_DIR)) return null;
  return full;
}

router.get('/api/admin/prompts', (req, res) => {
  const list = [...prompts.modesConfig]
    .sort((a, b) => a.order - b.order)
    .map(m => ({ key: m.key, icon: m.icon, title: m.title, desc: m.desc, hidden: m.hidden }));
  res.json({ hasBase: fs.existsSync(path.join(config.PROMPT_DIR, '_base.md')), prompts: list });
});

router.get('/api/admin/prompts/:key', (req, res) => {
  const file = promptFilePath(req.params.key);
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'Prompt nicht gefunden' });
  const raw = fs.readFileSync(file, 'utf-8');
  if (req.params.key === '_base') return res.json({ key: '_base', meta: null, body: raw.trim() });
  const { meta, body } = parseFrontmatter(raw);
  res.json({ key: req.params.key, meta, body });
});

router.put('/api/admin/prompts/:key', async (req, res) => {
  const file = promptFilePath(req.params.key);
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'Prompt nicht gefunden' });
  const body = String(req.body.body || '').trim();
  if (!body) return res.status(400).json({ error: 'System-Prompt darf nicht leer sein' });

  try {
    if (req.params.key === '_base') {
      fs.writeFileSync(file, body + '\n');
    } else {
      const raw = fs.readFileSync(file, 'utf-8');
      const { meta: existingMeta } = parseFrontmatter(raw);
      const incoming = req.body.meta || {};
      const merged = { ...existingMeta };
      let deExamples = existingMeta.examples ? existingMeta.examples.split('|').map(s => s.trim()).filter(Boolean) : [];

      for (const field of PROMPT_META_FIELDS) {
        if (!(field in incoming)) continue;
        const val = incoming[field];
        if (PROMPT_BOOL_FIELDS.includes(field)) {
          if (val) merged[field] = 'true'; else delete merged[field];
        } else if (field === 'examples') {
          const list = Array.isArray(val) ? val.map(s => String(s).replace(/[\r\n]+/g, ' ').trim()).filter(Boolean) : [];
          deExamples = list;
          if (list.length) merged[field] = list.join(' | '); else delete merged[field];
        } else {
          const s = String(val ?? '').replace(/[\r\n]+/g, ' ').trim();
          if (s) merged[field] = s; else delete merged[field];
        }
      }

      // Übersetzungen (title_en, hint_fr, ...) automatisch aus dem aktuellen deutschen Stand
      // per LLM nachziehen, damit sie nach einer Bearbeitung nicht veraltet stehen bleiben.
      // Schlägt eine Sprache fehl (LLM nicht erreichbar, kaputtes JSON), bleibt ihre bisherige
      // Übersetzung unangetastet statt das Speichern zu blockieren (siehe PromptTranslator.js).
      const deFields = { title: merged.title || '', desc: merged.desc || '', hint: merged.hint || '', welcome: merged.welcome || '', examples: deExamples };
      const translations = await translateAllLangs(deFields, prompts.UI_LANGS);
      for (const lang of prompts.UI_LANGS) {
        const t = translations[lang];
        if (!t) continue;
        merged[`title_${lang}`] = t.title;
        merged[`desc_${lang}`] = t.desc;
        merged[`hint_${lang}`] = t.hint;
        merged[`welcome_${lang}`] = t.welcome;
        if (t.examples.length) merged[`examples_${lang}`] = t.examples.join(' | ');
      }

      const frontmatter = Object.entries(merged).map(([k, v]) => `${k}: ${v}`).join('\n');
      fs.writeFileSync(file, `---\n${frontmatter}\n---\n\n${body}\n`);
    }
    prompts.reloadPrompts();
    auditLog.log(req.admin, 'prompt.update', { username: req.params.key });
    res.json({ ok: true });
  } catch (e) {
    console.error('Prompt-Speichern fehlgeschlagen:', e.message);
    res.status(500).json({ error: 'Speichern fehlgeschlagen' });
  }
});

router.get('/api/admin/users', asyncHandler(async (req, res) => {
  try {
    res.json({ users: await users.listAll() });
  } catch (e) { console.error('admin/users GET:', e.message); res.status(500).json({ error: 'Datenbankfehler' }); }
}));

router.post('/api/admin/users', asyncHandler(async (req, res) => {
  const { username, role, use, manage, first_name, last_name, dienststelle, funktion, telefon, email, language, use_paperless, use_metacom, password } = req.body || {};
  if (!users.isValidUsername(username)) return res.status(400).json({ error: 'Benutzername: 3–64 Zeichen, nur Buchstaben, Zahlen und ._-' });
  if (email && !users.isValidEmail(email)) return res.status(400).json({ error: 'Ungültige E-Mail-Adresse' });
  if (password && password.length < 8) return res.status(400).json({ error: 'Passwort muss mindestens 8 Zeichen haben' });
  try {
    const result = await AuthService.createUser({ username, role, use, manage, first_name, last_name, dienststelle, funktion, telefon, email, language, use_paperless, use_metacom, password });
    auditLog.log(req.admin, 'user.create', { id: result.id, username }, { role: role || 'default', use, manage, use_paperless: !!use_paperless, use_metacom: !!use_metacom });
    res.json({ ok: true, id: result.id, mailSent: result.mailSent });
  } catch (e) {
    if (e.code === '23505') return res.status(400).json({ error: 'Benutzername existiert bereits' });
    console.error('admin/users POST:', e.message); res.status(500).json({ error: 'Anlegen fehlgeschlagen' });
  }
}));

router.post('/api/admin/users/:id', asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: 'Ungültige Nutzer-ID' });
  const { role, use, manage, suspended, first_name, last_name, dienststelle, funktion, telefon, email, language, use_paperless, use_metacom } = req.body || {};
  if (email && !users.isValidEmail(email)) return res.status(400).json({ error: 'Ungültige E-Mail-Adresse' });
  // Selbstschutz: eigenes Konto nicht sperren / nicht zu Nicht-Admin herabstufen
  if (id === req.admin.uid && (suspended === true || (role && role !== 'admin')))
    return res.status(400).json({ error: 'Das eigene Admin-Konto kann nicht gesperrt oder herabgestuft werden.' });
  try {
    const before = await users.findById(id);
    const ok = await users.update(id, { role, use, manage, suspended, first_name, last_name, dienststelle, funktion, telefon, email, language, use_paperless, use_metacom });
    if (!ok) return res.status(404).json({ error: 'Nutzer nicht gefunden' });
    if (before) {
      const changes = {};
      if (role !== undefined && role !== before.role) changes.role = { from: before.role, to: role };
      if (suspended !== undefined && !!suspended !== !!before.suspended) changes.suspended = { from: !!before.suspended, to: !!suspended };
      const newUse = users.cleanAreas(use);
      if (use !== undefined && JSON.stringify(newUse) !== JSON.stringify(before.use_areas || [])) changes.use_areas = { from: before.use_areas || [], to: newUse };
      const newManage = users.cleanAreas(manage);
      if (manage !== undefined && JSON.stringify(newManage) !== JSON.stringify(before.manage_areas || [])) changes.manage_areas = { from: before.manage_areas || [], to: newManage };
      if (Object.keys(changes).length) auditLog.log(req.admin, 'user.update', { id, username: before.username }, changes);
    }
    res.json({ ok: true });
  } catch (e) { console.error('admin/users update:', e.message); res.status(500).json({ error: 'Speichern fehlgeschlagen' }); }
}));

router.post('/api/admin/users/:id/password', asyncHandler(async (req, res) => {
  const { password } = req.body || {};
  if (!password || password.length < 8) return res.status(400).json({ error: 'Passwort muss mindestens 8 Zeichen haben' });
  const id = parseInt(req.params.id, 10);
  try {
    const ok = await AuthService.resetPassword(id, password);
    if (!ok) return res.status(404).json({ error: 'Nutzer nicht gefunden' });
    const target = await users.findProfileById(id);
    auditLog.log(req.admin, 'user.password_reset', { id, username: target?.username });
    res.json({ ok: true });
  } catch (e) { console.error('admin/users password:', e.message); res.status(500).json({ error: 'Fehlgeschlagen' }); }
}));

router.post('/api/admin/users/:id/resend-welcome', asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const result = await AuthService.resendWelcome(id);
    if (result.error === 'not-found') return res.status(404).json({ error: 'Nutzer nicht gefunden' });
    if (result.error === 'no-email') return res.status(400).json({ error: 'Keine E-Mail-Adresse hinterlegt' });
    const target = await users.findProfileById(id);
    auditLog.log(req.admin, 'user.resend_welcome', { id, username: target?.username });
    res.json({ ok: true });
  } catch (e) { console.error('resend-welcome:', e.message); res.status(500).json({ error: 'Fehlgeschlagen' }); }
}));

router.post('/api/admin/users/:id/reset-2fa', asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const target = await users.findById(id);
    if (!target) return res.status(404).json({ error: 'Nutzer nicht gefunden' });
    await AuthService.disable2FA(id);
    auditLog.log(req.admin, 'user.2fa_reset', { id, username: target.username });
    res.json({ ok: true });
  } catch (e) { console.error('reset-2fa:', e.message); res.status(500).json({ error: 'Fehlgeschlagen' }); }
}));

router.post('/api/admin/users/:id/reset-passkeys', asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const target = await users.findById(id);
    if (!target) return res.status(404).json({ error: 'Nutzer nicht gefunden' });
    await AuthService.resetPasskeys(id);
    auditLog.log(req.admin, 'user.passkeys_reset', { id, username: target.username });
    res.json({ ok: true });
  } catch (e) { console.error('reset-passkeys:', e.message); res.status(500).json({ error: 'Fehlgeschlagen' }); }
}));

router.post('/api/admin/users/:id/reset-training', asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const target = await users.findById(id);
    if (!target) return res.status(404).json({ error: 'Nutzer nicht gefunden' });
    await users.resetTraining(id);
    auditLog.log(req.admin, 'user.training_reset', { id, username: target.username });
    res.json({ ok: true });
  } catch (e) { console.error('reset-training:', e.message); res.status(500).json({ error: 'Fehlgeschlagen' }); }
}));

router.delete('/api/admin/users/:id', asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (id === req.admin.uid) return res.status(400).json({ error: 'Das eigene Konto kann nicht gelöscht werden.' });
  try {
    const target = await users.findById(id);
    const ok = await users.remove(id);
    if (!ok) return res.status(404).json({ error: 'Nutzer nicht gefunden' });
    auditLog.log(req.admin, 'user.delete', { id, username: target?.username }, { role: target?.role });
    res.json({ ok: true });
  } catch (e) { console.error('admin/users DELETE:', e.message); res.status(500).json({ error: 'Löschen fehlgeschlagen' }); }
}));

// ── Registrierungsanfragen (öffentliches Anmeldeformular, siehe registrationRoutes.js) ──
router.get('/api/admin/registrations', asyncHandler(async (req, res) => {
  try {
    res.json({ registrations: await users.listPending() });
  } catch (e) { console.error('admin/registrations GET:', e.message); res.status(500).json({ error: 'Datenbankfehler' }); }
}));

router.post('/api/admin/registrations/:id/approve', asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { role, use, manage, use_paperless, use_metacom } = req.body || {};
  try {
    const before = await users.findById(id);
    const result = await AuthService.approveRegistration(id, { role, use, manage, use_paperless, use_metacom });
    if (result.error === 'not-found') return res.status(404).json({ error: 'Registrierung nicht gefunden' });
    auditLog.log(req.admin, 'user.registration_approved', { id, username: before?.username }, { role: role || 'default', use, manage, use_paperless: !!use_paperless, use_metacom: !!use_metacom });
    res.json({ ok: true, mailSent: result.mailSent });
  } catch (e) { console.error('registrations approve:', e.message); res.status(500).json({ error: 'Freischalten fehlgeschlagen' }); }
}));

router.post('/api/admin/registrations/:id/reject', asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const result = await AuthService.rejectRegistration(id);
    if (result.error === 'not-found') return res.status(404).json({ error: 'Registrierung nicht gefunden' });
    auditLog.log(req.admin, 'user.registration_rejected', { id, username: result.username });
    res.json({ ok: true });
  } catch (e) { console.error('registrations reject:', e.message); res.status(500).json({ error: 'Ablehnen fehlgeschlagen' }); }
}));

// ── Native Berichts-Jobs (Ersatz für die entsprechenden n8n-Workflows, siehe src/jobs/) ──
router.get('/api/admin/jobs', (req, res) => {
  res.json({ jobs: jobsScheduler.listRegistry() });
});

router.post('/api/admin/jobs/:name/run', asyncHandler(async (req, res) => {
  try {
    await jobsScheduler.runNow(req.params.name);
    auditLog.log(req.admin, 'job.manual_run', { name: req.params.name });
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
}));

// ── Medienspiegel / Gesellschaftstrends / Tageslosung: Admin-seitiges Schreiben ──
router.post('/api/admin/medienspiegel', (req, res) => {
  const { html, date } = req.body || {};
  if (!html) return res.status(400).json({ error: 'html fehlt' });
  try {
    fs.writeFileSync(path.join(config.APP_ROOT, 'medienspiegel.json'),
      JSON.stringify({ date: date || new Date().toISOString().slice(0, 10), html }));
    res.json({ ok: true });
  } catch (e) { console.error(e.message); res.status(500).json({ error: 'Interner Fehler' }); }
});

router.post('/api/admin/gesellschaftstrends', (req, res) => {
  const { html, date } = req.body || {};
  if (!html) return res.status(400).json({ error: 'html fehlt' });
  try {
    fs.writeFileSync(path.join(config.APP_ROOT, 'gesellschaftstrends.json'),
      JSON.stringify({ date: date || new Date().toISOString().slice(0, 10), html }));
    res.json({ ok: true });
  } catch (e) { console.error(e.message); res.status(500).json({ error: 'Interner Fehler' }); }
});

router.post('/api/admin/losung', (req, res) => {
  const { date, losung, losungRef, lehrtext, lehrtextRef, gedanken } = req.body || {};
  if (!losung || !lehrtext) return res.status(400).json({ error: 'losung/lehrtext fehlt' });
  try {
    fs.writeFileSync(path.join(config.APP_ROOT, 'losung.json'), JSON.stringify({
      date: date || new Date().toISOString().slice(0, 10),
      losung, losungRef, lehrtext, lehrtextRef, gedanken
    }));
    res.json({ ok: true });
  } catch (e) { console.error(e.message); res.status(500).json({ error: 'Interner Fehler' }); }
});

// ── Tages-Statistiken (Admin-Widget) ─────────────────────────
const gpuCache = { live: 0, peak: 0, peakDate: '' };

async function pollGpuCache() {
  try {
    // VLLM_URL zeigt auf die Chat-API (z.B. ".../v1") - die Prometheus-Metriken liegen
    // unauthentifiziert am Server-Root, daher hier auf die Origin zurueckschneiden.
    const metricsUrl = `${new URL(config.VLLM_URL).origin}/metrics`;
    const r = await fetch(metricsUrl, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return;
    const text = await r.text();
    // vLLM hat die Metrik mit v0.24 von "gpu_cache_usage_perc" auf "kv_cache_usage_perc"
    // umbenannt (Postmortem 2026-07-16) - beide Namen abdecken, optionale Prometheus-Labels
    // ("{...}") vor dem Wert zulassen.
    const match = text.match(/vllm:(?:kv|gpu)_cache_usage_perc(?:\{[^}]*\})?\s+([\d.]+)/);
    if (match) {
      const val = parseFloat(match[1]) * 100;
      gpuCache.live = val;
      const today = new Date().toDateString();
      if (today !== gpuCache.peakDate) { gpuCache.peak = 0; gpuCache.peakDate = today; }
      if (val > gpuCache.peak) gpuCache.peak = val;
    }
  } catch (_) {}
}
setInterval(pollGpuCache, 60_000).unref();
pollGpuCache();

router.get('/api/admin/stats', asyncHandler(async (req, res) => {
  try {
    const stats = await chatRepo.getTodayStats();
    res.json({
      ...stats,
      gpuCacheLive: Math.round(gpuCache.live * 10) / 10,
      gpuCachePeak: Math.round(gpuCache.peak * 10) / 10,
    });
  } catch (e) {
    res.status(500).json({ error: 'DB-Fehler' });
  }
}));

// Quicklinks zu Infrastruktur-Diensten (Beszel, Uptime Kuma, n8n, Dozzle, Portainer,
// Swagger, Paperless, Mattermost) für die Nutzungsstatistik-Seite. Nur konfigurierte
// URLs (nicht-leer) werden zurückgegeben, damit auf Instanzen ohne z.B. Portainer
// einfach kein Button erscheint statt auf einen toten Link zu zeigen.
router.get('/api/admin/service-links', (req, res) => {
  const brand = getBrandConfig();
  const links = [
    { key: 'n8n', label: 'n8n', hint: 'Automatisierung', url: config.N8N_URL },
    { key: 'paperless', label: 'Paperless', hint: 'Dokumente', url: process.env.PAPERLESS_ADMIN_URL || brand.paperlessUrl },
    { key: 'mattermost', label: 'Mattermost', hint: 'Team-Chat', url: brand.mattermostUrl },
    { key: 'kuma', label: 'Uptime Kuma', hint: 'Verfügbarkeit', url: config.UPTIME_KUMA_URL },
    { key: 'beszel', label: 'Beszel', hint: 'Server-/GPU-Metriken', url: config.BESZEL_HUB_URL },
    { key: 'dozzle', label: 'Dozzle', hint: 'Container-Logs', url: config.DOZZLE_URL },
    { key: 'portainer', label: 'Portainer', hint: 'Container-Verwaltung', url: config.PORTAINER_URL },
    { key: 'swagger', label: 'Swagger', hint: 'API-Doku', url: config.SWAGGER_URL },
  ].filter(l => l.url);
  res.json({ links });
});

router.get('/api/admin/usage-history', (req, res) => {
  const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
  try {
    res.json(usageStatsReport.getHistoricalStats(days));
  } catch (e) {
    res.status(500).json({ error: 'Statistik konnte nicht geladen werden' });
  }
});

router.get('/api/admin/audit-log', asyncHandler(async (req, res) => {
  try {
    res.json({ entries: await auditLog.list() });
  } catch (e) { console.error('admin/audit-log:', e.message); res.status(500).json({ error: 'Datenbankfehler' }); }
}));

router.get('/api/admin/sensitive-query-log', asyncHandler(async (req, res) => {
  try {
    res.json({ entries: await sensitiveLog.list() });
  } catch (e) { console.error('admin/sensitive-query-log:', e.message); res.status(500).json({ error: 'Datenbankfehler' }); }
}));

// Rendert die Tagesbericht-Mail (nur den Nutzungsstatistik-Teil, siehe usageStatsReport.js) als
// HTML-Seite statt sie zu verschicken (Vorschau-Button im Dashboard) - liest denselben Stand wie
// ein echter Lauf, prunt aber nichts und verschickt nichts, siehe buildDailyReportPreview().
//
// Die Sortierbarkeit ist bewusst nur hier im Preview-Wrapper (Vanilla-JS per <script>) statt in
// buildReportHtml() selbst, da dieselbe HTML-Ausgabe auch die echte Mail ist - E-Mail-Clients
// fuehren kein JS aus, ein Klick-Handler dort waere toter Code. Sortiert wird analog zur
// Nutzungsstatistik-Tabelle im Dashboard (renderTable() in admin-dashboard.html): Klick auf
// Spaltenkopf sortiert, nochmaliger Klick kehrt um, Pfeil zeigt die aktive Sortierung, die
// Gesamt-Summenzeile bleibt fixiert am Tabellenende statt mitsortiert zu werden.
const DAILY_REPORT_PREVIEW_SORT_SCRIPT = `<script>
(function () {
  var table = document.querySelector('#matrix-gesamt table');
  if (!table) return;
  var ths = Array.from(table.querySelectorAll('thead th'));
  var tbody = table.querySelector('tbody');
  var sortKey = null, sortDir = 1;
  function cellValue(tr, idx) {
    var text = tr.children[idx].textContent.trim();
    if (idx === 0) return text.toLowerCase();
    if (text === '–') return 0;
    var n = parseFloat(text.replace(/[^0-9.,-]/g, '').replace(',', '.'));
    return isNaN(n) ? 0 : n;
  }
  function render() {
    var rows = Array.from(tbody.querySelectorAll('tr'));
    var sumRow = rows.pop();
    if (sortKey !== null) {
      rows.sort(function (a, b) {
        var va = cellValue(a, sortKey), vb = cellValue(b, sortKey);
        if (va < vb) return -1 * sortDir;
        if (va > vb) return 1 * sortDir;
        return 0;
      });
    }
    rows.forEach(function (r) { tbody.appendChild(r); });
    tbody.appendChild(sumRow);
    ths.forEach(function (th, i) {
      th.innerHTML = th.innerHTML.replace(/ (▲|▼)$/, '');
      if (i === sortKey) th.innerHTML += sortDir === 1 ? ' ▲' : ' ▼';
    });
  }
  ths.forEach(function (th, i) {
    th.style.cursor = 'pointer';
    th.style.userSelect = 'none';
    th.addEventListener('click', function () {
      if (sortKey === i) sortDir *= -1; else { sortKey = i; sortDir = 1; }
      render();
    });
  });
})();
</script>`;

router.get('/api/admin/daily-report-preview', (req, res) => {
  try {
    const { html, subject } = usageStatsReport.buildDailyReportPreview();
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!DOCTYPE html><html lang="de"><head><meta charset="UTF-8"><title>${subject}</title></head>
<body style="background:#f1f5f9;margin:0;padding:24px 16px">${html}${DAILY_REPORT_PREVIEW_SORT_SCRIPT}</body></html>`);
  } catch (e) {
    res.status(500).send('Vorschau konnte nicht erzeugt werden: ' + e.message);
  }
});

// Vorher: Weiterleitung an einen n8n-Webhook. Jetzt drei unabhängige native Flows direkt
// aufgerufen (siehe jobs/feedbackReport.js, usageStatsReport.js, gpuMetricsReport.js) -
// jeder meldet für sich, ob er wegen fehlender Daten stillbleibt.
router.post('/api/admin/trigger-daily-report', asyncHandler(async (req, res) => {
  const results = await Promise.allSettled([feedbackReport.run(), usageStatsReport.run(), gpuMetricsReport.run()]);
  const errors = results.filter(r => r.status === 'rejected').map(r => r.reason?.message || String(r.reason));
  if (errors.length) return res.status(500).json({ error: errors.join('; ') });
  res.json({ ok: true });
}));

// PPTX-Export-Vorlagen (siehe PptxTemplateService.js/PptxTemplateRepository.js) - Upload,
// Liste und Löschen sind bewusst admin-only (anders als Formular-Vorlagen, die auch Manager
// pflegen dürfen): eine PPTX-Vorlage prägt das Branding aller Nutzer:innen der Instanz.
router.get('/api/admin/pptx-templates', asyncHandler(async (req, res) => {
  res.json({ ok: true, templates: await pptxTemplateRepo.listTemplates() });
}));

router.post('/api/admin/pptx-templates', uploadPptxTemplate.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Keine Datei hochgeladen.' });
  const cleanupUpload = () => { try { fs.unlinkSync(req.file.path); } catch (_) {} };

  const label = (req.body.label || '').trim();
  if (!label) { cleanupUpload(); return res.status(400).json({ error: 'Anzeigename erforderlich.' }); }

  let key = slugifyForFilename(label, 'vorlage');
  const existingKeys = new Set([
    ...Object.keys(pptxTemplateService.TEMPLATES),
    ...(await pptxTemplateRepo.listTemplates()).map(t => t.key),
  ]);
  if (existingKeys.has(key)) {
    let n = 2;
    while (existingKeys.has(`${key}-${n}`)) n++;
    key = `${key}-${n}`;
  }

  let candidateBuffer;
  try {
    candidateBuffer = fs.readFileSync(req.file.path);
    if (/\.potx$/i.test(req.file.originalname)) {
      candidateBuffer = await pptxTemplateService.convertPotxToPptxBuffer(candidateBuffer);
    }
  } catch (e) {
    cleanupUpload();
    return res.status(400).json({ error: 'Datei konnte nicht gelesen werden: ' + e.message });
  }

  const filename = `${crypto.randomUUID()}.pptx`;
  const destPath = path.join(config.PPTX_UPLOAD_DIR, filename);
  fs.writeFileSync(destPath, candidateBuffer);

  try {
    // Testfolie durch die echte Export-Pipeline schicken - fängt Vorlagen ohne nutzbares
    // Titel/Text-Layout ab (siehe find_content_layout() im Python-Skript), bevor sie im
    // Export-Dropdown landen und beim ersten echten Nutzer-Export scheitern würden.
    pptxTemplateService.validateTemplate(destPath);
  } catch (e) {
    fs.rmSync(destPath, { force: true });
    cleanupUpload();
    return res.status(400).json({ error: 'Vorlage nicht kompatibel: ' + e.message });
  }

  cleanupUpload();
  const template = await pptxTemplateRepo.createTemplate({ key, label, filename, createdBy: req.admin.uid });
  res.json({ ok: true, template });
}));

router.delete('/api/admin/pptx-templates/:id', asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const deleted = await pptxTemplateRepo.deleteTemplate(id);
  if (!deleted) return res.status(404).json({ error: 'Vorlage nicht gefunden.' });
  fs.rmSync(path.join(config.PPTX_UPLOAD_DIR, deleted.filename), { force: true });
  res.json({ ok: true });
}));

module.exports = router;
