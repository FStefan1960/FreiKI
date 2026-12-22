const express = require('express');
const fs = require('fs');
const path = require('path');
const { config } = require('../../../shared/config');
const { getBrandConfig } = require('../../../shared/config/BrandConfig');
const { createFormToken } = require('../../../core/auth/RegistrationGuard');
const { findHandbuchPath } = require('../../../core/integrations/EmailService');

const router = express.Router();

const GIT_VERSION = (() => {
  try { return require(path.join(config.APP_ROOT, 'package.json')).version; }
  catch { return 'dev'; }
})();

function getIndexHtml() {
  const brand = getBrandConfig();
  return fs.readFileSync(path.join(config.PUBLIC_DIR, 'index.html'), 'utf8')
    .replace(/\{\{APP_NAME\}\}/g,          brand.name)
    .replace(/\{\{APP_LOGO\}\}/g,          brand.logo)
    .replace(/\{\{APP_LOGO_SIDEBAR\}\}/g,  brand.logoSidebar)
    .replace(/\{\{APP_TAGLINE\}\}/g,       brand.tagline)
    .replace(/\{\{APP_COLOR\}\}/g,         brand.color)
    .replace(/\{\{PAPERLESS_URL\}\}/g,     brand.paperlessUrl)
    .replace(/\{\{MATTERMOST_URL\}\}/g,    brand.mattermostUrl)
    .replace(/\{\{DEMO_MODE\}\}/g,         brand.demoMode ? '' : 'display:none')
    .replace(/\{\{SELF_REGISTRATION_LINK_STYLE\}\}/g, brand.selfRegistration ? '' : 'display:none')
    .replace(/\{\{FOOTER_NOTE\}\}/g,       brand.footerNote || brand.name)
    .replace(/\{\{APP_VERSION\}\}/g,       GIT_VERSION)
    .replace(/\{\{AGPL_SOURCE_NOTICE\}\}/g,
      `<a href="${brand.sourceRepoUrl}" target="_blank" rel="noopener" style="color:inherit">Lizenz: AGPL-3.0-or-later</a>`);
}

// index.html liegt in PUBLIC_DIR und würde von express.static sonst roh (mit ungefüllten
// {{...}}-Platzhaltern) ausgeliefert, wenn man es direkt aufruft statt über '/'. Deshalb
// hier vorher abfangen.
router.get('/index.html', (_req, res) => res.redirect(301, '/'));

router.get('/', (_req, res) => res.type('html').send(getIndexHtml()));

// Öffentliches Anmeldeformular nur ausliefern, wenn APP_SELF_REGISTRATION=true - sonst 404
// statt der rohen Datei mit ungefüllten {{APP_NAME}}-Platzhaltern (siehe app.js, wo aus
// demselben Grund /api/register selbst nur bei aktiviertem Flag gemountet wird).
router.get('/register.html', (_req, res) => {
  const brand = getBrandConfig();
  if (!brand.selfRegistration) return res.status(404).end();
  const html = fs.readFileSync(path.join(config.PUBLIC_DIR, 'register.html'), 'utf8')
    .replace(/\{\{APP_NAME\}\}/g, brand.name)
    .replace(/\{\{FORM_TOKEN\}\}/g, createFormToken());
  // Der Token enthält den Ladezeitpunkt (siehe RegistrationGuard.js) - nie aus einem Cache.
  res.set('Cache-Control', 'no-store').type('html').send(html);
});

// "Passwort vergessen"-Flow: anders als register.html nicht an APP_SELF_REGISTRATION gebunden,
// da das Zurücksetzen des eigenen Passworts unabhängig von der Selbstregistrierung immer
// verfügbar sein soll.
router.get(['/forgot-password.html', '/reset-password.html'], (req, res) => {
  const brand = getBrandConfig();
  const html = fs.readFileSync(path.join(config.PUBLIC_DIR, req.path), 'utf8')
    .replace(/\{\{APP_NAME\}\}/g, brand.name);
  res.type('html').send(html);
});

// Für den Handbuch-Link im Header der Hilfe-Bubble (öffnet in neuem Tab) - dieselbe Datei,
// die auch die Willkommensmail anhängt (siehe findHandbuchPath() in EmailService.js). Liegt
// in APP_ROOT, nicht in PUBLIC_DIR, daher eine eigene Route statt express.static.
router.get('/benutzerhandbuch.pdf', (_req, res) => {
  const brand = getBrandConfig();
  const handbuchPath = findHandbuchPath(brand.name);
  if (!handbuchPath) return res.status(404).end();
  res.download(handbuchPath, `${brand.name}_Benutzerhandbuch.pdf`);
});

// Dynamisch: Cache-Name + Assets richten sich nach der aktuellen Marke (Name, Logo, swVersion).
// (Im Original-server.js gab es hierfür zwei "/sw.js"-Routen, eine davon toter Code durch
// Doppelregistrierung – am 2026-07-05 auf FreiKI/KorKI einheitlich gefixt.)
router.get('/sw.js', (_req, res) => {
  const brand = getBrandConfig();
  const cacheName = `${brand.name.toLowerCase().replace(/\s+/g, '-')}-v${brand.swVersion}`;
  const logoPath  = brand.logo.split('?')[0];
  res.type('application/javascript').send(`
const CACHE_NAME = '${cacheName}';
const STATIC_ASSETS = [
  '/style.css',
  '/brand.css',
  '${logoPath}',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/apple-touch-icon.png',
  '/js/account-self-service.js',
  '/js/admin-stats.js',
  '/js/auth.js',
  '/js/chat-history.js',
  '/js/chat-input.js',
  '/js/chat-send.js',
  '/js/chat-session.js',
  '/js/dictation.js',
  '/js/feedback.js',
  '/js/hilfe-bubble.js',
  '/js/i18n.js',
  '/js/message-actions.js',
  '/js/message-render.js',
  '/js/modes.js',
  '/js/paperless.js',
  '/js/render-math-mermaid.js',
  '/js/session-bootstrap.js',
  '/js/state.js',
  '/js/symbols-wizard.js',
  '/js/ui-chrome.js',
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(STATIC_ASSETS)));
  self.skipWaiting();
});
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  // Cross-Origin-Requests (z.B. literatur-metasuche.html -> eutils.ncbi.nlm.nih.gov)
  // unangetastet durchlassen: STATIC_ASSETS sind ohnehin alle Same-Origin, und ein vom
  // SW aufgefangener Cross-Origin-fetch() ist unnoetiger Umweg ohne Cache-Nutzen.
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response.ok && STATIC_ASSETS.includes(url.pathname)) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
`);
});

router.get('/brand.css', (_req, res) => {
  const brand = getBrandConfig();
  res.type('text/css').send(`
:root {
  --fk-primary:        ${brand.color};
  --fk-primary-hover:  ${brand.colorHover};
  --fk-primary-active: ${brand.colorActive};
  --fk-navy:           ${brand.navy};
}
`);
});

router.get('/manifest.json', (_req, res) => {
  const brand = getBrandConfig();
  res.json({
    name: `${brand.name} – ${brand.tagline}`,
    short_name: brand.name,
    description: 'DSGVO-konformer, quelloffener KI-Assistent',
    start_url: '/',
    display: 'standalone',
    background_color: '#f0f4f8',
    theme_color: brand.color,
    orientation: 'portrait-primary',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ]
  });
});

router.get('/api/brand', (_req, res) => {
  const brand = getBrandConfig();
  res.json({
    name: brand.name,
    logo: brand.logo,
    tagline: brand.tagline,
    color: brand.color,
    mattermost: brand.mattermostUrl,
    paperless: brand.paperlessUrl,
    supportEmail: brand.supportEmail,
    useMetacom: brand.useMetacom,
  });
});

module.exports = { router };
