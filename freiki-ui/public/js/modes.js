// ── Load modes from server ──
function switchTab(tab) {
  ['werkzeuge','wissen','extras','verlauf'].forEach(t => {
    const btn = document.getElementById('tab-' + t);
    const panel = document.getElementById('mode-buttons-' + t);
    if (btn) btn.classList.toggle('active', tab === t);
    if (panel) panel.style.display = tab === t ? '' : 'none';
  });
  if (tab === 'verlauf') renderHistoryPanel();
}

const ICON_MAP = {
  '🧐': 'chat', '💬': 'chat',
  '📄': 'document', '📃': 'document',
  '🌐': 'globe', '🌍': 'globe',
  'search': 'search',
  '✏️': 'pencil',
  '📝': 'report',
  '📚': 'multidoc',
  '🖼️': 'image',
  '🎞️': 'comic',
  '🎙️': 'mic',
  '📅': 'calendar',
  '🙏': 'book',
  '📋': 'form-fill',
  '🔲': 'qrcode',
  '📷': 'scan',
  '🛡️': 'shield',
  '📊': 'chart',
  '📰': 'newspaper',
  '🎵': 'music',
  '🔬': 'med_suche',
  '📖': 'book',
};

// Emoji, die als Text-Badge dargestellt werden (z. B. Flaggen)
const TEXT_ICON_MAP = {
  '🇩🇪': 'DE',
};

// Liefert den SVG-Dateinamen für einen Mode, sonst null.
// Wissen-Kategorien (key w_*) haben eine eigene SVG: /icons/<key>.svg
function modeSvgName(icon, key) {
  if (key && key.startsWith('w_')) return key;
  return ICON_MAP[icon] || null;
}

function modeIconHTML(icon, key) {
  if (TEXT_ICON_MAP[icon]) {
    return `<span class="icon-text-badge">${TEXT_ICON_MAP[icon]}</span>`;
  }
  const name = modeSvgName(icon, key);
  return name
    ? `<img src="/icons/${name}.svg" width="19" height="19" alt="">`
    : icon;
}

function setHeaderIcon(icon, key) {
  const el = document.getElementById('header-icon');
  if (!el) return;
  if (TEXT_ICON_MAP[icon]) {
    el.innerHTML = `<span style="font-size:11px;font-weight:800;letter-spacing:0.02em;">${TEXT_ICON_MAP[icon]}</span>`;
    return;
  }
  const name = modeSvgName(icon, key);
  if (name) {
    el.innerHTML = `<img src="/icons/${name}.svg" width="20" height="20" alt="" style="filter:var(--header-icon-filter,none)">`;
  } else {
    el.textContent = icon || '💬';
  }
}

// Einzige Schreibstelle für die Kopfzeile (Titel/Beschreibung/Icon) und die aktive
// Sidebar-Markierung - genutzt sowohl beim Wechsel eines Chat-Modus (applyModeChrome)
// als auch beim Öffnen eines eingebetteten Werkzeug-/Extra-iframes (openToolPanel/
// openExtraPanel in ui-chrome.js). So bleibt die Kopfzeile immer im Sync mit dem, was
// tatsächlich sichtbar ist, egal über welchen der beiden Wege man dorthin kommt.
function setShellChrome(chrome, navBtn) {
  document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
  if (navBtn) navBtn.classList.add('active');
  if (!chrome) return;
  document.getElementById('header-title').textContent = chrome.title || '';
  document.getElementById('header-desc').textContent = chrome.desc || '';
  setHeaderIcon(chrome.icon, chrome.key);
}

// Tooltip-Bubble für abgeschnittene Menü-Titel/-Untertitel (Sidebar). Delegiert
// auf document, weil die Buttons in loadModes() bei jedem Reload neu erzeugt werden.
(function initModeNavTooltip() {
  let bubble = null;
  function ensureBubble() {
    if (!bubble) {
      bubble = document.createElement('div');
      bubble.className = 'mode-nav-tooltip';
      document.body.appendChild(bubble);
    }
    return bubble;
  }

  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest('.mode-nav-title, .mode-nav-sub');
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const b = ensureBubble();
    b.textContent = el.textContent;
    b.classList.remove('visible');
    b.style.left = '0px';
    b.style.top = '0px';
    const r = el.getBoundingClientRect();
    const bw = b.offsetWidth, bh = b.offsetHeight;
    let left = Math.min(Math.max(8, r.left), window.innerWidth - bw - 8);
    let top = r.top - bh - 8;
    let arrowDown = true;
    if (top < 8) { top = r.bottom + 8; arrowDown = false; }
    b.style.setProperty('--arrow-left', Math.min(Math.max(12, r.left + r.width / 2 - left), bw - 12) + 'px');
    b.style.left = left + 'px';
    b.style.top = top + 'px';
    b.classList.toggle('arrow-down', arrowDown);
    b.classList.toggle('arrow-up', !arrowDown);
    b.classList.add('visible');
  });

  document.addEventListener('mouseout', (e) => {
    if (!bubble || !e.target.closest('.mode-nav-title, .mode-nav-sub')) return;
    bubble.classList.remove('visible');
  });
})();

function makeModeBtn(m) {
  const btn = document.createElement('button');
  btn.className = 'mode-btn' + (m.websearch ? ' mode-btn-web' : '');
  btn.id = 'btn-' + m.key;
  btn.onclick = () => setMode(m.key);
  btn.innerHTML = `<div class="mode-icon">${modeIconHTML(m.icon, m.key)}</div><div class="mode-nav-text"><div class="mode-nav-title">${m.title}</div>${m.desc ? `<div class="mode-nav-sub">${m.desc}</div>` : ''}</div>`;
  return btn;
}

// Merkt sich pro Browser, welche Wissen-Gruppen der Nutzer eingeklappt hat (Fileexplorer-
// artiges Verhalten), damit die Wahl auch nach einem Reload erhalten bleibt.
const WISSEN_COLLAPSE_STORAGE_KEY = 'fk-wissen-collapsed-groups';
function loadCollapsedWissenGroups() {
  try {
    return new Set(JSON.parse(localStorage.getItem(WISSEN_COLLAPSE_STORAGE_KEY) || '[]'));
  } catch { return new Set(); }
}
function saveCollapsedWissenGroups(set) {
  try { localStorage.setItem(WISSEN_COLLAPSE_STORAGE_KEY, JSON.stringify([...set])); } catch {}
}

// Rendert die Wissen-Buttons gruppiert: Bereiche mit "group" (aus areas.json, z.B. AWS/AD/ID/
// Rufbereitschaft → OH) erscheinen eingerückt unter dem Button ihrer übergeordneten Kategorie.
// Bereiche ohne group (die meisten) bleiben unverändert eine flache Liste.
function renderWissenMenu(container, wissen) {
  // "group" (aus areas.json) verweist auf den unpräfixten Area-Key (z.B. "oh"), der Mode-Key
  // trägt aber das "w_"-Präfix (z.B. "w_oh") - für den Gruppen-Abgleich muss das Präfix runter.
  const bareKey = (k) => k.replace(/^w_/, '');
  // Nur Bereiche, die der Nutzer aktuell auch sieht (use_areas), zählen als "vorhandener Root" -
  // sonst würde eine Unterkategorie ohne freigeschalteten Eltern-Bereich (z.B. nur AWS, nicht OH)
  // beim fehlenden Root stillschweigend verschwinden, obwohl der Server sie korrekt freigegeben hat.
  const presentKeys = new Set(wissen.map(m => bareKey(m.key)));
  const rendered = new Set();
  const collapsed = loadCollapsedWissenGroups();
  wissen.forEach(m => {
    if (rendered.has(m.key)) return;
    if (m.group && !presentKeys.has(m.group)) {
      container.appendChild(makeModeBtn(m));
      rendered.add(m.key);
      return;
    }
    if (m.group) return; // wird gleich beim zugehörigen Root mitgerendert
    const btn = makeModeBtn(m);
    rendered.add(m.key);
    const children = wissen.filter(x => x.group === bareKey(m.key));
    if (children.length) {
      btn.classList.add('mode-btn-group-head');

      const row = document.createElement('div');
      row.className = 'mode-group-head-row';

      const isCollapsed = collapsed.has(m.key);
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'mode-group-toggle';
      toggle.setAttribute('aria-expanded', String(!isCollapsed));
      toggle.setAttribute('aria-label', t('sidebar.group_toggle', 'Unterkategorien ein-/ausblenden'));
      toggle.innerHTML = '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M4 2l8 6-8 6z" fill="currentColor"/></svg>';

      const childrenWrap = document.createElement('div');
      childrenWrap.className = 'mode-group-children';
      children.forEach(child => {
        childrenWrap.appendChild(makeModeBtn(child));
        rendered.add(child.key);
      });

      const setCollapsed = (val) => {
        childrenWrap.hidden = val;
        row.classList.toggle('collapsed', val);
        toggle.setAttribute('aria-expanded', String(!val));
        if (val) collapsed.add(m.key); else collapsed.delete(m.key);
        saveCollapsedWissenGroups(collapsed);
      };
      toggle.onclick = (e) => { e.stopPropagation(); setCollapsed(!childrenWrap.hidden); };

      row.appendChild(toggle);
      row.appendChild(btn);
      if (isCollapsed) setCollapsed(true);
      container.appendChild(row);
      container.appendChild(childrenWrap);
    } else {
      container.appendChild(btn);
    }
  });
}

// Reihenfolge im Tab Extras, thematisch gruppiert - gemeinsam für alle drei Quellen (Chat-Modi mit
// "extra: true", feste Panels, public/extras/*.json). Nicht auf der Instanz vorhandene Schlüssel
// stören nicht; nicht gelistete Extras erscheinen am Ende (untereinander nach Dateiname).
const EXTRAS_ORDER = [
  '6bild', '6bcomic', 'bild-verbessern', 'bild-ki',                                  // Bilder
  'picto', 'tagesplan',                                                              // Symbole
  '9qrcode', 'scanner',                                                              // QR-Codes
  'audio-extrahieren', '6cmusik',                                                    // Audio und Video
  'excel-chat', 'formular-chat', 'formular-vorlagen',                                // Tabellen und Formulare
  'dienstplan', 'personalabgleich',                                                  // Personal
  'literatur-metasuche', 'medienspiegel', 'gesellschaftstrends', 'sicherheitslage', 'losung', // Informationen
];
function sortExtras(container) {
  const rank = el => { const i = EXTRAS_ORDER.indexOf(el.dataset.extraKey); return i < 0 ? EXTRAS_ORDER.length : i; };
  [...container.children].sort((a, b) => rank(a) - rank(b)).forEach(el => container.appendChild(el));
}

async function loadModes() {
  try {
    const res = await fetch('/api/modes?lang=' + encodeURIComponent(fkGetUiLang()), { cache: 'no-store' });
    const list = await res.json();
    State.modes = {};
    list.forEach(m => { State.modes[m.key] = m; });

    const cw = document.getElementById('mode-buttons-werkzeuge');
    const ck = document.getElementById('mode-buttons-wissen');
    cw.innerHTML = '';
    ck.innerHTML = '';

    const werkzeuge = list.filter(m => !m.workspace && !m.extra);
    const extraModes = list.filter(m => !m.workspace && m.extra); // Chat-Modi, die im Tab Extras erscheinen
    const wissen    = list.filter(m =>  m.workspace);

    werkzeuge.forEach(m => cw.appendChild(makeModeBtn(m)));
    // Fest eingebaute Panel-Werkzeuge (bei allen Instanzen gleich)
    const builtinTools = [
    ];
    // PPT-Vorlagen bewusst NICHT hier (Werkzeuge-Menü) - liegt im Admin-Panel
    // (admin-dashboard.html), damit es nicht wie ein reguläres Werkzeug für alle
    // Rollen im selben Menü auftaucht.
    builtinTools.forEach(t => {
      const b = document.createElement('button');
      b.className = 'mode-btn';
      b.onclick = () => openToolPanel(t.panel, { title: t.title, desc: t.desc, icon: t.icon }, b);
      b.innerHTML = `<div class="mode-icon">${modeIconHTML(t.icon)}</div><div class="mode-nav-text"><div class="mode-nav-title">${t.title}</div><div class="mode-nav-sub">${t.desc}</div></div>`;
      cw.appendChild(b);
    });
    renderWissenMenu(ck, wissen);

    // Kundenspezifische Extras aus public/extras/*.json
    try {
      const extRes = await fetch('/api/extras', { cache: 'no-store' });
      const extras = await extRes.json();
      // Optionales roles-Feld im Manifest (analog zum admin/manager-Filter oben bei
      // builtinTools): fehlt es, ist das Extra wie bisher für alle Rollen sichtbar.
      const visibleExtras = extras.filter(t => !t.roles || t.roles.includes(State.currentRole));
      const ce = document.getElementById('mode-buttons-extras');
      const tabExtras = document.getElementById('tab-extras');
      if (ce) ce.innerHTML = '';
      if (ce && tabExtras) {
        // Drei Quellen einsammeln: Chat-Modi, feste Panels, public/extras/*.json. Die Anzeige-
        // reihenfolge legt danach sortExtras() über EXTRAS_ORDER fest.
        extraModes.forEach(m => { const b = makeModeBtn(m); b.dataset.extraKey = m.key; ce.appendChild(b); });
        [
          { key: 'scanner', panel: '/scanner.html', icon: '📷', title: t('tools.scanner.title', 'QR/Barcode-Scanner'), desc: t('tools.scanner.desc', 'Code mit der Kamera scannen') },
          { key: 'excel-chat', panel: '/excel-chat.html', icon: '📊', title: t('tools.excel.title', 'Excel-Chat'), desc: t('tools.excel.desc', 'Excel-Datei hochladen und per Chat lesen oder bearbeiten') },
          { key: 'formular-chat', panel: '/formular-chat.html', icon: '📋', title: t('tools.form_chat.title', 'Formular-Chat'), desc: t('tools.form_chat.desc', 'Formular per Dialog ausfüllen & drucken') },
          ...(['admin', 'manager'].includes(State.currentRole)
            ? [{ key: 'formular-vorlagen', panel: '/admin-formulare.html', icon: '📋', title: t('tools.form_templates.title', 'Formular-Vorlagen'), desc: t('tools.form_templates.desc', 'Scans hochladen & Felder markieren') }]
            : []),
        ].forEach(x => {
          const b = document.createElement('button');
          b.className = 'mode-btn';
          b.dataset.extraKey = x.key;
          b.onclick = () => openToolPanel(x.panel, { title: x.title, desc: x.desc, icon: x.icon }, b);
          b.innerHTML = `<div class="mode-icon">${modeIconHTML(x.icon)}</div><div class="mode-nav-text"><div class="mode-nav-title">${x.title}</div><div class="mode-nav-sub">${x.desc}</div></div>`;
          ce.appendChild(b);
        });
        visibleExtras.forEach(t => {
          const b = document.createElement('button');
          b.className = 'mode-btn' + (t.external ? ' mode-btn-web' : '');
          b.dataset.extraKey = t.key;
          b.onclick = () => t.api ? openExtraPanel(t, b) : t.panel ? openToolPanel(t.panel, { title: t.title, desc: t.desc, icon: t.icon }, b) : t.url ? window.open(t.url, '_blank') : null;
          b.innerHTML = `<div class="mode-icon">${modeIconHTML(t.icon)}</div><div class="mode-nav-text"><div class="mode-nav-title">${t.title}</div><div class="mode-nav-sub">${t.desc || ''}</div></div>`;
          ce.appendChild(b);
        });
        sortExtras(ce);
        tabExtras.style.display = ce.children.length ? '' : 'none';
      }
    } catch (e) { /* Extras nicht verfügbar – kein Problem */ }

    // Beim Laden zuletzt offene Unterhaltung wiederherstellen (Reload-Schutz), sonst
    // normalen Standard-Modus starten - siehe chat-history.js für das History-Modell.
    const resumable = getResumableConversation();
    if (resumable && State.modes[resumable.mode]) {
      loadConversation(resumable.id);
    } else {
      const first = werkzeuge[0] || wissen[0];
      if (first) setMode(first.key);
    }
  } catch (e) {
    console.error('Fehler beim Laden der Modes:', e);
  }
}

// ── Demo-Hinweis ──
function closeDemoModal() {
  document.getElementById('demo-modal').classList.add('hide');
}
