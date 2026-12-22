// Bot-Schutz für das öffentliche Anmeldeformular (public/register.html), ohne Captcha und
// ohne Drittanbieter: Inhaltsprüfung, Köderfeld und signierter Zeitstempel.
const crypto = require('crypto');
const { config } = require('../../shared/config');

const MIN_FILL_MS = 3 * 1000;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const MAX_LENGTH = {
  first_name: 60, last_name: 60, dienststelle: 120, funktion: 120,
  telefon: 40, email: 254, language: 60,
};
const LABELS = {
  first_name: 'Vorname', last_name: 'Nachname', dienststelle: 'Dienststelle', funktion: 'Funktion',
  telefon: 'Telefon', email: 'E-Mail', language: 'Antwortsprache',
};

const TLDS = 'com|net|org|info|biz|de|at|ch|eu|ru|ly|me|io|co|cc|tk|top|xyz|site|online|shop|link|click|live|club|vip';
const LINK = new RegExp(`://|\\bwww\\.|\\.(?:${TLDS})/\\S`, 'i');
// Nackte Domains nur im Namen sperren - als Dienststelle kann "muster.de" echt sein.
const BARE_DOMAIN = new RegExp(`[a-z0-9-]\\.(?:${TLDS})\\b`, 'i');
const EMOJI = /\p{Extended_Pictographic}/u;

// Bewusst KEIN JWT: AuthMiddleware.getSession() akzeptiert jedes mit JWT_SECRET signierte
// JWT als Sitzung. Der Präfix trennt die Signatur zusätzlich von anderen Verwendungen.
function sign(ts) {
  return crypto.createHmac('sha256', config.JWT_SECRET).update(`registration-form:${ts}`).digest('hex');
}

function createFormToken(now = Date.now()) {
  return `${now}.${sign(String(now))}`;
}

function checkFormToken(token, now = Date.now()) {
  const match = /^(\d{13})\.([0-9a-f]{64})$/.exec(typeof token === 'string' ? token : '');
  if (!match) return 'token-invalid';
  if (!crypto.timingSafeEqual(Buffer.from(match[2], 'hex'), Buffer.from(sign(match[1]), 'hex'))) return 'token-invalid';
  const age = now - Number(match[1]);
  if (age < MIN_FILL_MS) return 'too-fast';
  if (age > MAX_AGE_MS) return 'token-expired';
  return null;
}

// Liefert null oder { reason, error }: reason fürs Log (ohne Personendaten), error fürs Formular.
// Auch das Köderfeld führt zu einer sichtbaren Meldung statt zu einem vorgetäuschten Erfolg -
// sonst ginge die Anfrage eines Menschen, dessen Browser es ausfüllt, unbemerkt verloren.
function checkRegistration(body, now = Date.now()) {
  if (body.website) {
    return { reason: 'honeypot', error: 'Die Anfrage konnte nicht angenommen werden. Bitte lade die Seite neu und fülle das Formular von Hand aus.' };
  }
  const tokenProblem = checkFormToken(body.form_token, now);
  if (tokenProblem === 'too-fast') {
    return { reason: tokenProblem, error: 'Das ging sehr schnell. Bitte warte ein paar Sekunden und sende das Formular erneut ab.' };
  }
  if (tokenProblem) {
    return { reason: tokenProblem, error: 'Das Formular ist abgelaufen. Bitte lade die Seite neu und versuche es noch einmal.' };
  }
  for (const [field, max] of Object.entries(MAX_LENGTH)) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') return { reason: `type:${field}`, error: `${LABELS[field]}: ungültige Eingabe` };
    if (value.length > max) return { reason: `length:${field}`, error: `${LABELS[field]}: höchstens ${max} Zeichen` };
  }
  for (const field of ['first_name', 'last_name']) {
    const value = body[field] || '';
    if (LINK.test(value) || BARE_DOMAIN.test(value)) return { reason: `link:${field}`, error: `${LABELS[field]}: Links sind nicht erlaubt` };
    if (EMOJI.test(value)) return { reason: `emoji:${field}`, error: `${LABELS[field]}: Emojis sind nicht erlaubt` };
  }
  for (const field of ['dienststelle', 'funktion']) {
    if (LINK.test(body[field] || '')) return { reason: `link:${field}`, error: `${LABELS[field]}: Links sind nicht erlaubt` };
  }
  return null;
}

module.exports = { createFormToken, checkFormToken, checkRegistration };
