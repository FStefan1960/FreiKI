// Ersatz für den n8n-Workflow "Health-Check: LLM + Embedding + RAG + Login + Archiv".
// Login+RAG-Chat werden bewusst per echtem Self-HTTP-Call gegen den eigenen, laufenden
// Server getestet (nicht per internem Funktionsaufruf) - hier soll ja genau der reale
// HTTP-Pfad (Routing, Middleware, Auth) mitgeprüft werden, nicht nur die Kernlogik.
// Alarmiert nur bei Fehler (kein Erfolgsrauschen), analog zum Original.
const { config } = require('../shared/config');
const { fetchWithTimeout } = require('../shared/utils/text');
const { getEmbeddings } = require('../core/knowledge/EmbeddingService');
const users = require('../core/auth/UserRepository');
const { sendReportMail } = require('../core/integrations/EmailService');
const { sendTelegramMessage } = require('../core/integrations/TelegramService');
const { getBrandConfig } = require('../shared/config/BrandConfig');
const { isTranscribing } = require('../core/speech/TranscriptionService');

// Kurze Aussetzer des externen LLM-Anbieters (429/leere Antwort) sind nach Sekunden bis
// wenigen Minuten vorbei - daher erst alarmieren, wenn ein Test auch bei der Nachprüfung scheitert.
const RECHECK_DELAY_MS = 3 * 60 * 1000;

const SELF_URL = `http://127.0.0.1:${config.PORT}`;

async function testLLM() {
  const r = await fetchWithTimeout(`${config.VLLM_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.VLLM_API_KEY}` },
    body: JSON.stringify({ model: config.VLLM_MODEL, messages: [{ role: 'user', content: 'Hallo' }], max_tokens: 10 }),
  }, 30000);
  if (!r.ok) {
    // Ablehnungsgrund mitnehmen (z. B. Überlast vs. Kontolimit), sonst ist ein 429 nicht einzuordnen.
    const reason = (await r.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new Error(`HTTP ${r.status}${reason ? ` - ${reason}` : ''}`);
  }
  const d = await r.json();
  if (!d.choices?.[0]) throw new Error('Keine Antwort');
}

async function testEmbedding() {
  const vectors = await getEmbeddings(['Test']);
  if (!vectors?.[0]?.length) throw new Error('Kein Vektor');
}

async function testLoginAndRag() {
  if (!config.HEALTHCHECK_PASSWORD) throw new Error('HEALTHCHECK_PASSWORD nicht konfiguriert');
  const loginRes = await fetchWithTimeout(`${SELF_URL}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'healthcheck', password: config.HEALTHCHECK_PASSWORD }),
  }, 10000);
  const loginData = await loginRes.json();
  if (!loginRes.ok || !loginData.token) throw new Error('Login: ' + (loginData.error || 'Kein Token'));

  const ragRes = await fetchWithTimeout(`${SELF_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginData.token}` },
    body: JSON.stringify({ message: 'Wie funktioniert die Hilfe-Funktion?', mode: 'w_hilfe' }),
  }, 30000);
  if (!ragRes.ok) throw new Error('RAG-Chat: HTTP ' + ragRes.status);
  const raw = await ragRes.text();
  let answer = '';
  for (const line of raw.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    const payload = line.slice(6).trim();
    if (payload === '[DONE]' || !payload) continue;
    try {
      const delta = JSON.parse(payload).choices?.[0]?.delta?.content;
      if (delta) answer += delta;
    } catch { /* nicht-JSON-Zeile ignorieren */ }
  }
  answer = answer.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  // Fehler nach Stream-Start schickt ChatService als normalen Text "⚠️ ..." mit HTTP 200.
  if (answer.startsWith('⚠️')) throw new Error('RAG-Chat: ' + answer.replace(/^⚠️\s*/, '').slice(0, 200));
  if (!answer) throw new Error('RAG-Chat: Keine Antwort erhalten (Modus w_hilfe) - LLM, Embedding oder RAG-DB gestört');
}

async function testArchive() {
  if (!config.PAPERLESS_TOKEN) return; // Paperless optional pro Instanz
  const r = await fetchWithTimeout(`${config.PAPERLESS_INTERNAL_URL}/api/documents/?query=und&page_size=1`, {
    headers: { Authorization: `Token ${config.PAPERLESS_TOKEN}` },
  }, 15000);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = await r.json();
  if (!d.count) throw new Error('Keine Ergebnisse');
}

// Whisper bewusst NICHT mehr im request-time /api/health (siehe healthRoutes.js) - dessen
// 5s-Timeout kippte bei JEDER laufenden Transkription auf "down", weil
// openai-whisper-asr-webservice /asr synchron im einzigen Worker verarbeitet und dabei den
// eigenen GET /-Healthcheck blockiert. Statt eines Timeout-Ratespiels (Whisper läuft auf
// FreiKI zwangsläufig CPU-only, IONOS-VPS ohne GPU - eine reale Transkription kann jeden
// fixen Timeout überschreiten) hier stattdessen: Check komplett aussetzen, solange laut
// TranscriptionService.isTranscribing() eine echte Transkription aktiv ist - dann läuft
// Whisper erwartungsgemäß beschäftigt, kein Fehlalarm nötig. Ist gerade nichts aktiv, sollte
// Whisper sofort antworten (auch auf CPU, GET / braucht keine Inferenz), daher genügt ein
// kurzer Timeout, um einen wirklich gehängten Container zuverlässig zu erkennen.
async function testWhisper() {
  if (!config.WHISPER_URL) return; // optional pro Instanz
  if (isTranscribing()) return; // aktive Transkription - kein Fehlalarm, siehe Kommentar oben
  const r = await fetchWithTimeout(`${config.WHISPER_URL}/`, {}, 15000);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
}

async function runChecks(checks) {
  const failed = [];
  for (const [label, fn] of checks) {
    try { await fn(); } catch (e) { failed.push({ label, fn, message: e.message }); }
  }
  return failed;
}

const describe = failed => failed.map(f => `${f.label}: ${f.message}`);

async function run() {
  const checks = [
    ['LLM', testLLM],
    ['Embedding', testEmbedding],
    ['Login + RAG-Chat', testLoginAndRag],
    ['Archiv', testArchive],
    ['Whisper', testWhisper],
  ];
  const firstFailed = await runChecks(checks);
  if (!firstFailed.length) return;
  console.warn(`[health-check] Fehler, Nachprüfung in ${RECHECK_DELAY_MS / 1000} s: ${describe(firstFailed).join(' | ')}`);

  await new Promise(resolve => setTimeout(resolve, RECHECK_DELAY_MS));
  const errors = describe(await runChecks(firstFailed.map(f => [f.label, f.fn])));
  if (!errors.length) {
    console.warn('[health-check] Nachprüfung ok, kein Alarm');
    return;
  }
  console.error(`[health-check] Nachprüfung erneut fehlgeschlagen, Alarm: ${errors.join(' | ')}`);

  const appName = getBrandConfig().name;
  await sendTelegramMessage(`🚨 ${appName} Health-Check: ${errors.length} Problem(e)\n\n${errors.join('\n')}`);

  const recipients = await users.listAdminEmails();
  if (!recipients.length) return;
  await sendReportMail(
    recipients,
    `[FEHLER] ${appName} Health-Check: ${errors.length} Problem(e)`,
    { text: `${appName} meldet Probleme:\n\n${errors.join('\n')}\n\nBitte prüfen.` }
  );
}

module.exports = { run };
