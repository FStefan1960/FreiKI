// ── Sidebar Mobile ──
function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('sidebar-overlay').classList.toggle('show');
}

function closeSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const menuBtn = document.querySelector('.menu-btn');
  if (sidebar) sidebar.classList.remove('open');
  if (overlay) overlay.classList.remove('show');
  if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
}

// ── Sidebar-Breite ziehbar (Desktop) ──
(function () {
  const MIN_WIDTH = 200;
  const MAX_WIDTH = 480;
  const STORAGE_KEY = 'fk_sidebar_width';

  const sidebar = document.getElementById('sidebar');
  const handle = document.getElementById('sidebar-resize-handle');
  if (!sidebar || !handle) return;

  const saved = parseInt(localStorage.getItem(STORAGE_KEY), 10);
  if (saved >= MIN_WIDTH && saved <= MAX_WIDTH) {
    sidebar.style.setProperty('--fk-sidebar-w', saved + 'px');
  }

  let startX = 0;
  let startWidth = 0;

  function onPointerMove(e) {
    const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + (e.clientX - startX)));
    sidebar.style.setProperty('--fk-sidebar-w', width + 'px');
  }

  function onPointerUp() {
    handle.classList.remove('dragging');
    document.body.classList.remove('sidebar-resizing');
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    localStorage.setItem(STORAGE_KEY, parseInt(sidebar.getBoundingClientRect().width, 10));
  }

  handle.addEventListener('pointerdown', (e) => {
    if (window.innerWidth <= 640) return; // mobil: Sidebar ist Overlay, kein Resize
    e.preventDefault();
    startX = e.clientX;
    startWidth = sidebar.getBoundingClientRect().width;
    handle.classList.add('dragging');
    document.body.classList.add('sidebar-resizing');
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
  });
})();

function toggleAccountMenu(e) {
  e.stopPropagation();
  const menu = document.getElementById('account-menu');
  if (menu.classList.contains('open')) { closeAccountMenu(); return; }
  const r = e.currentTarget.getBoundingClientRect();
  menu.style.left = r.left + 'px';
  menu.style.bottom = (window.innerHeight - r.top + 8) + 'px';
  menu.classList.add('open');
  e.currentTarget.setAttribute('aria-expanded', 'true');
}
function closeAccountMenu() {
  document.getElementById('account-menu').classList.remove('open');
  const trigger = document.querySelector('.user-info[aria-haspopup]');
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}
document.addEventListener('click', (e) => {
  const menu = document.getElementById('account-menu');
  if (menu && menu.classList.contains('open') && !menu.contains(e.target)) closeAccountMenu();
});

// ── Panel-Hilfsfunktionen ──
function closeAllPanels() {
  document.getElementById('messages').style.display = 'none';
  document.querySelector('.input-area').style.display = 'none';
  document.getElementById('tool-panel').style.display = 'none';
  document.getElementById('extra-panel').style.display = 'none';
  document.getElementById('paperless-filter-panel').style.display = 'none';
  document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
  closeSidebar();
}

function showChat() {
  document.getElementById('tool-panel').style.display = 'none';
  document.getElementById('extra-panel').style.display = 'none';
  document.getElementById('paperless-filter-panel').style.display = 'none';
  document.getElementById('messages').style.display = '';
  document.querySelector('.input-area').style.display = '';
  document.body.classList.remove('tool-open');
}

// Stellt die Kopfzeile des zuletzt aktiven Chat-Modus wieder her - Gegenstück zum
// setShellChrome()-Aufruf in openToolPanel()/openExtraPanel(), damit "Zurück zum Chat"
// nicht die Kopfzeile des zuletzt geöffneten Werkzeugs stehen lässt (siehe modes.js).
function restoreModeChrome() {
  setShellChrome(State.modes[State.currentMode], document.getElementById('btn-' + State.currentMode));
}


// ── Eingebettete Werkzeug-Panels (iframe) ──
function openToolPanel(src, chrome, navBtn) {
  closeAllPanels();
  if (chrome) setShellChrome(chrome, navBtn);
  const frame = document.getElementById('tool-frame');
  // Formular-Chat immer frisch laden: die Ansicht bleibt sonst (gleicher iframe-src wird
  // nicht neu geladen) beim zuletzt begonnenen Formular stehen, statt wieder die Startmaske
  // zu zeigen - laufende Sitzungen sind serverseitig gespeichert und per PIN wieder erreichbar.
  // Scanner ebenfalls: sonst bleibt eine einmal geladene scanner.html
  // (ohne neuen APPDOC-Button, mit veralteter Antwortsprache) für die ganze Tab-Sitzung liegen.
  // Admin-Dashboard/Prompt-Editor ebenfalls: zeigen Live-Serverdaten (Nutzungsstatistik,
  // Prompt-Inhalte), die sich zwischen zwei Öffnungen in derselben Tab-Sitzung geändert haben
  // können - ohne Reload bliebe der Stand vom letzten Öffnen stehen.
  const forceReload = ['/formular-chat.html', '/scanner.html', '/admin-dashboard.html', '/admin-prompts.html', '/admin-pptx-templates.html'].includes(src);
  if (forceReload) {
    frame.setAttribute('src', src + '?_r=' + Date.now());
  } else if (frame.getAttribute('src') !== src) {
    frame.setAttribute('src', src);
  }
  document.getElementById('tool-panel').style.display = 'flex';
  document.body.classList.add('tool-open');
}

function closeToolPanel() {
  showChat();
  restoreModeChrome();
}

// Generisches In-App-Panel für "api"-Extras aus public/extras/*.json (Medienspiegel,
// Gesellschaftstrends, Sicherheitslage, Losung) - ersetzt vier frühere, fast identische
// open*()-Funktionen. Losung bleibt als einzige Ausnahme in renderExtraPanelContent(), weil
// sie drei strukturierte Felder statt eines HTML-Blobs liefert.
async function openExtraPanel(extra, navBtn) {
  closeAllPanels();
  setShellChrome({ title: extra.title, desc: extra.desc, icon: extra.icon }, navBtn);
  document.getElementById('extra-panel').style.display = 'flex';
  document.body.classList.add('tool-open');
  document.getElementById('extra-panel-title').textContent =
    t('panel.' + extra.key + '_title', (extra.icon ? extra.icon + ' ' : '') + extra.title);
  const dateEl = document.getElementById('extra-panel-date');
  const content = document.getElementById('extra-panel-content');
  dateEl.textContent = '';
  content.innerHTML = '<span style="color:var(--fk-muted);">' + t('common.loading', 'Lade…') + '</span>';
  try {
    const res = await fetch(extra.api);
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    dateEl.textContent = data.date ? t('common.as_of_prefix', 'Stand: ') + data.date : '';
    content.innerHTML = renderExtraPanelContent(extra.key, data);
    content.querySelectorAll('a').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });
  } catch (e) {
    content.innerHTML = '<span style="color:var(--fk-muted);">' + t('common.load_error', 'Fehler beim Laden.') + '</span>';
  }
}

function renderExtraPanelContent(key, data) {
  if (key === 'losung') {
    if (!data.losung) return '<span style="color:var(--fk-muted);">' + t('panel.no_losung', 'Noch keine Losung verfügbar.') + '</span>';
    return `
      <div style="margin-bottom:20px;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--fk-muted);margin-bottom:4px;">${t('panel.losung_label', 'Losung')}</div>
        <p style="font-size:16px;line-height:1.5;">${data.losung}</p>
        <div style="font-size:12px;color:var(--fk-muted);">${data.losungRef || ''}</div>
      </div>
      <div style="margin-bottom:20px;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--fk-muted);margin-bottom:4px;">${t('panel.lehrtext_label', 'Lehrtext')}</div>
        <p style="font-size:16px;line-height:1.5;">${data.lehrtext}</p>
        <div style="font-size:12px;color:var(--fk-muted);">${data.lehrtextRef || ''}</div>
      </div>
      ${data.gedanken ? `<div>
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--fk-muted);margin-bottom:4px;">${t('panel.gedanke_label', 'Gedanke für den Tag')}</div>
        <p style="font-size:15px;line-height:1.6;">${data.gedanken}</p>
      </div>` : ''}`;
  }
  return data.html || '<span style="color:var(--fk-muted);">' + t('common.no_data_available', 'Noch keine Daten verfügbar.') + '</span>';
}

function closeExtraPanel() {
  showChat();
  restoreModeChrome();
}


// Scanner-APPDOC: OCR-Text in „Übersetzen nach“ legen und direkt übersetzen.
// language ist die gespeicherte Antwortsprache (Adjektiv, z.B. "türkisch").
function openTranslateWithText(text, language) {
  const body = (text || '').trim();
  if (!body) return;
  setMode('3translate');
  newChat();
  const raw = String(language || 'deutsch').trim() || 'deutsch';
  const label = /^de$/i.test(raw) ? 'Deutsch' : (raw.charAt(0).toUpperCase() + raw.slice(1));
  const prefix = /^Deutsch$/i.test(label) ? 'Übersetze ins Deutsche:' : `Übersetze ins ${label}:`;
  const input = document.getElementById('message-input');
  input.value = `${prefix}\n\n${body}`;
  autoResize(input);
  sendMessage();
}

// ── Kontextuelle Hinweise (einmalig pro Browser, siehe localStorage-Flag) ──
let _featureHintKey = null;
function showFeatureHint(key, title, bodyHtml) {
  if (localStorage.getItem('freiki_hint_' + key)) return;
  _featureHintKey = key;
  document.getElementById('feature-hint-title').textContent = title;
  document.getElementById('feature-hint-body').innerHTML = bodyHtml;
  document.getElementById('feature-hint-modal').classList.add('show');
}
function closeFeatureHint() {
  document.getElementById('feature-hint-modal').classList.remove('show');
  if (_featureHintKey) localStorage.setItem('freiki_hint_' + _featureHintKey, '1');
  _featureHintKey = null;
}

// ── Teamchat-Modal (Mattermost-SSO-Hinweis vor dem Öffnen) ──
var _tcUrl = '';
function openTeamchat() {
  var btn = document.getElementById('teamchat-btn');
  _tcUrl = btn ? btn.dataset.url : '';
  if (!_tcUrl) return;
  document.getElementById('tc-modal-overlay').classList.add('visible');
}
function tcClose(open) {
  document.getElementById('tc-modal-overlay').classList.remove('visible');
  if (open) { window.open(_tcUrl,'_blank'); }
}
