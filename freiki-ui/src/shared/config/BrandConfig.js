const pool = require('../../infrastructure/database/postgres/pool');

const BRAND_DEFAULTS = {
  name:          process.env.APP_NAME          || 'FreiKI',
  color:         process.env.APP_COLOR         || '#1F54C0',
  colorHover:    process.env.APP_COLOR_HOVER   || '#1A4AAD',
  colorActive:   process.env.APP_COLOR_ACTIVE  || '#173F95',
  navy:          process.env.APP_NAVY          || '#14306B',
  logo:          process.env.APP_LOGO          || '/header.png',
  logoSidebar:   process.env.APP_LOGO_SIDEBAR  || process.env.APP_LOGO || '/header.png',
  tagline:       process.env.APP_TAGLINE       || 'Ihr souveräner KI-Assistent',
  supportEmail:  process.env.APP_SUPPORT_EMAIL || '',
  mattermostUrl: process.env.MATTERMOST_URL    || '',
  paperlessUrl:  process.env.PAPERLESS_URL     || '',
  swVersion:     process.env.APP_SW_VERSION    || '1',
  demoMode:      process.env.APP_DEMO_MODE === 'true',
  footerNote:    process.env.APP_FOOTER_NOTE   || '',
  // AGPL-3.0 verlangt, dass der Quellcode-Link auf das Repo der tatsächlich laufenden
  // Version zeigt - bei Forks (KorKI, Kunden-KI) muss das instanzspezifisch überschrieben werden.
  sourceRepoUrl: process.env.APP_SOURCE_REPO_URL || 'https://github.com/FStefan1960/FreiKI',
  mandatoryTraining: process.env.APP_MANDATORY_TRAINING === 'true',
  selfRegistration:  process.env.APP_SELF_REGISTRATION === 'true',
  useMetacom:        process.env.APP_USE_METACOM === 'true',
};

// Laufzeit-Zustand + Setter statt Export des rohen Objekts: Module, die getBrandConfig()
// aufrufen, sehen so nach jedem loadBrandConfig()/updateBrandConfig() den aktuellen Stand,
// statt eine veraltete Objekt-Referenz von vor dem Reload zu behalten.
/** @type {typeof BRAND_DEFAULTS & {breakingNewsText: string, breakingNewsVersion: number}} */
let brandConfig = { breakingNewsText: '', breakingNewsVersion: 0, ...BRAND_DEFAULTS };

function getBrandConfig() {
  return brandConfig;
}

const ALLOWED_FIELDS = ['name','color','colorHover','colorActive','navy','logo','tagline','supportEmail','mattermostUrl','paperlessUrl','swVersion'];

async function loadBrandConfig() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS app_config (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )
    `);
    const { rows } = await pool.query('SELECT key, value FROM app_config');
    const db = Object.fromEntries(rows.map(r => [r.key, r.value]));
    brandConfig = {
      name:          db.name          ?? BRAND_DEFAULTS.name,
      color:         db.color         ?? BRAND_DEFAULTS.color,
      colorHover:    db.colorHover    ?? BRAND_DEFAULTS.colorHover,
      colorActive:   db.colorActive   ?? BRAND_DEFAULTS.colorActive,
      navy:          db.navy          ?? BRAND_DEFAULTS.navy,
      logo:          db.logo          ?? BRAND_DEFAULTS.logo,
      logoSidebar:   db.logoSidebar   ?? BRAND_DEFAULTS.logoSidebar,
      tagline:       db.tagline       ?? BRAND_DEFAULTS.tagline,
      supportEmail:  db.supportEmail  ?? BRAND_DEFAULTS.supportEmail,
      mattermostUrl: db.mattermostUrl ?? BRAND_DEFAULTS.mattermostUrl,
      paperlessUrl:  db.paperlessUrl  ?? BRAND_DEFAULTS.paperlessUrl,
      swVersion:     db.swVersion     ?? BRAND_DEFAULTS.swVersion,
      demoMode:      BRAND_DEFAULTS.demoMode,   // nur aus .env steuerbar
      footerNote:    db.footerNote    ?? BRAND_DEFAULTS.footerNote,
      sourceRepoUrl: BRAND_DEFAULTS.sourceRepoUrl, // nur aus .env steuerbar
      mandatoryTraining: BRAND_DEFAULTS.mandatoryTraining, // nur aus .env steuerbar
      selfRegistration:  BRAND_DEFAULTS.selfRegistration,  // nur aus .env steuerbar
      useMetacom:        BRAND_DEFAULTS.useMetacom,        // nur aus .env steuerbar
      breakingNewsText:    db.breakingNewsText ?? '',
      breakingNewsVersion: parseInt(db.breakingNewsVersion, 10) || 0,
    };
  } catch (e) {
    console.error('loadBrandConfig Fehler:', e.message);
  }
}

async function updateBrandConfig(fields) {
  for (const key of ALLOWED_FIELDS) {
    const val = (fields[key] || '').trim();
    await pool.query(
      'INSERT INTO app_config(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value',
      [key, val]
    );
  }
  await loadBrandConfig();
}

async function setConfigValue(key, val) {
  await pool.query(
    'INSERT INTO app_config(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value',
    [key, val]
  );
}

// Erhöht breakingNewsVersion bei jeder neuen Nachricht - das allein setzt die Kenntnisnahme
// aller Nutzer zurück (siehe news_ack_version in UserRepository.js), ohne die Nutzertabelle
// anzufassen.
async function publishBreakingNews(text) {
  const nextVersion = (brandConfig.breakingNewsVersion || 0) + 1;
  await setConfigValue('breakingNewsText', (text || '').trim());
  await setConfigValue('breakingNewsVersion', String(nextVersion));
  await loadBrandConfig();
}

// Zieht die Nachricht zurück, ohne die Version zu erhöhen - das Modal verschwindet sofort für
// alle (Bedingung ist breakingNewsText nicht leer), eine künftige neue Nachricht setzt aber
// weiterhin bei allen zurück, unabhängig davon, ob dazwischen zurückgezogen wurde.
async function clearBreakingNews() {
  await setConfigValue('breakingNewsText', '');
  await loadBrandConfig();
}

module.exports = {
  getBrandConfig, loadBrandConfig, updateBrandConfig, BRAND_DEFAULTS, ALLOWED_FIELDS,
  publishBreakingNews, clearBreakingNews,
};
