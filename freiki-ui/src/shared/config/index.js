const path = require('path');

// freiki-ui-Wurzel (drei Ebenen über dieser Datei: config → shared → src → Wurzel).
// Content-Dateien (public/, prompts/, welcome.md, ...) bleiben dort, weil docker-compose.yml
// sie genau an diesen Pfaden bind-mountet.
const APP_ROOT = path.join(__dirname, '..', '..', '..');

const config = {
  APP_ROOT,
  PUBLIC_DIR: path.join(APP_ROOT, 'public'),
  PROMPT_DIR: process.env.PROMPT_DIR || path.join(APP_ROOT, 'prompts'),
  FORM_TEMPLATES_DIR: path.join(APP_ROOT, 'form-templates'),
  // Admin-hochgeladene PPTX-Vorlagen (siehe PptxTemplateRepository.js) - bewusst UNTER
  // FORM_TEMPLATES_DIR (führendes "_" schließt Kollision mit Formular-Slugs aus, siehe
  // SLUG_RE in adminFormRoutes.js), weil dieses Verzeichnis in docker-compose.yml schon
  // volume-gemountet ist - kein zusätzlicher Mount-Eintrag/Container-Recreate nötig.
  PPTX_UPLOAD_DIR: path.join(APP_ROOT, 'form-templates', '_pptx-templates'),
  PORT: 3000,

  VLLM_URL: process.env.VLLM_URL || 'http://vllm:8000',
  VLLM_API_KEY: process.env.VLLM_API_KEY || '',
  VLLM_MODEL: process.env.VLLM_MODEL || 'barrydeen/Qwen3.8-27B-AWQ-4bit',
  VLLM_EMBED_URL: process.env.VLLM_EMBED_URL || 'http://vLLM-Embedding:8001/v1/embeddings',
  VLLM_EMBED_MODEL: process.env.VLLM_EMBED_MODEL || 'BAAI/bge-m3',

  IMAGE_GEN_URL: process.env.IMAGE_GEN_URL || 'https://api.deepinfra.com/v1/openai/images/generations',
  IMAGE_GEN_API_KEY: process.env.IMAGE_GEN_API_KEY || '',
  IMAGE_GEN_MODEL: process.env.IMAGE_GEN_MODEL || 'black-forest-labs/FLUX-2-klein-4b',

  MUSIC_GEN_URL: process.env.MUSIC_GEN_URL || '',
  MUSIC_GEN_API_KEY: process.env.MUSIC_GEN_API_KEY || '',
  MUSIC_GEN_MODEL: process.env.MUSIC_GEN_MODEL || 'ACE-Step/acestep-v15-xl-turbo-diffusers',

  // Nur relevant, wenn IMAGE_GEN_URL auf lokalen image-gen zeigt (KorKI). DeepInfra: no-op.
  GPU_SERIALIZE_CHAT: process.env.GPU_SERIALIZE_CHAT !== 'false',
  GPU_CHAT_WAIT_MS: parseInt(process.env.GPU_CHAT_WAIT_MS || '90000', 10),

  // PPTX-Vorlagen-Export (siehe PptxTemplateService.js) - Kindprozess ruft python-pptx auf.
  PYTHON_BIN: process.env.PYTHON_BIN || 'python3',
  PPTX_TEMPLATE_PATH: process.env.PPTX_TEMPLATE_PATH || path.join(APP_ROOT, 'assets', 'pptx-templates', 'FreiKIBasis.pptx'),

  SEARXNG_URL: process.env.SEARXNG_URL || 'http://searxng:8080',
  // Interner Trigger-Endpunkt des egress-summary-Containers (siehe jobs/egressReport.js) -
  // nur auf Instanzen mit eigenem Egress-Watch gesetzt.
  EGRESS_SUMMARY_URL: process.env.EGRESS_SUMMARY_URL || '',
  N8N_WEBHOOK_URL: process.env.N8N_WEBHOOK_URL || '',
  N8N_DAILY_REPORT_WEBHOOK_URL: process.env.N8N_DAILY_REPORT_WEBHOOK_URL || '',
  WHISPER_URL: process.env.WHISPER_URL || 'http://whisper:9000',
  // Optional: WhisperX mit Sprechertrennung (Wahloption in audio-extrahieren.html). Leer = Option nicht sichtbar.
  WHISPERX_URL: process.env.WHISPERX_URL || '',
  PIPER_URL: process.env.PIPER_URL || 'http://piper:8000',
  TTS_MODEL: process.env.TTS_MODEL || 'speaches-ai/piper-de_DE-thorsten-high',
  TTS_VOICE: process.env.TTS_VOICE || 'thorsten',

  SMTP_HOST: process.env.SMTP_HOST || '',
  SMTP_PORT: parseInt(process.env.SMTP_PORT || '587'),
  SMTP_USER: process.env.SMTP_USER || '',
  SMTP_PASS: process.env.SMTP_PASS || '',
  SMTP_FROM: process.env.SMTP_FROM || process.env.SMTP_USER || '',

  // Sofort-Alarm per Telegram (Bot API, siehe TelegramService.js) bei vLLM-Ausfall und
  // fehlgeschlagenem synthetischem Health-Check - optional, Jobs bleiben inaktiv ohne beide
  // Werte. Ersetzt einen nie scharf geschalteten Signal/CallMeBot-Versuch (SIGNAL_PHONE/
  // SIGNAL_APIKEY fehlten auf KorKI in der Config, Monitor lief seither ins Leere).
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || '',
  TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID || '',

  // Feste Adresse für Benachrichtigungen über neue Selbstregistrierungen (zusätzlich zu
  // allen Admin-Konten mit hinterlegter E-Mail, siehe UserRepository.listAdminEmails()) -
  // deckt z.B. ein Sammelpostfach ab, das keinem einzelnen Admin-Login zugeordnet ist.
  REGISTRATION_NOTIFY_EMAIL: process.env.REGISTRATION_NOTIFY_EMAIL || '',

  // ── Instanzspezifische Berichte (src/jobs/*.js) - alle optional, Job überspringt sich
  // selbst (siehe jeweiliges Modul), wenn die nötigen Werte fehlen. ──
  WEATHER_WARN_LAT: process.env.WEATHER_WARN_LAT || '',
  WEATHER_WARN_LON: process.env.WEATHER_WARN_LON || '',
  WEATHER_WARN_RECIPIENTS: (process.env.WEATHER_WARN_RECIPIENTS || '').split(',').map(s => s.trim()).filter(Boolean),
  // Amtlicher Gemeindeschlüssel (AGS) der Region, siehe warnung.bund.de API-Dokumentation.
  NINA_WARN_AGS: process.env.NINA_WARN_AGS || '',
  NINA_WARN_RECIPIENTS: (process.env.NINA_WARN_RECIPIENTS || '').split(',').map(s => s.trim()).filter(Boolean),
  // Zielgruppen-Beschreibung für den LLM-Gedanken der Tageslosung, z.B. eine diakonische
  // Einrichtung mit eigenem Alltagsbezug. Leer = generischer Default (siehe tageslosung.js).
  TAGESLOSUNG_AUDIENCE: process.env.TAGESLOSUNG_AUDIENCE || '',

  APP_URL: process.env.APP_URL || 'http://localhost:3000',

  PAPERLESS_INTERNAL_URL: process.env.PAPERLESS_INTERNAL_URL || 'http://paperless:8000',
  // Zusätzliche Tag-Präfixe, mit denen Paperless-Tags einem Wissensbereich zugeordnet werden (Komma-Liste)
  PAPERLESS_AREA_TAG_PREFIXES: (process.env.PAPERLESS_AREA_TAG_PREFIXES || 'bereich-').split(',').map(s => s.trim()).filter(Boolean),
  PAPERLESS_TOKEN: process.env.PAPERLESS_TOKEN || '',

  // ── Admin-Quicklinks (Nutzungsstatistik-Seite, siehe /api/admin/service-links) ──
  // Ausschließlich browserseitige URLs zu Infrastruktur-Diensten. Jede leer = Button
  // bleibt ausgeblendet, damit das auf jeder Instanz unabhängig konfigurierbar ist.
  BESZEL_HUB_URL: process.env.BESZEL_HUB_URL || '',
  N8N_URL: process.env.N8N_URL || '',
  UPTIME_KUMA_URL: process.env.UPTIME_KUMA_URL || '',
  DOZZLE_URL: process.env.DOZZLE_URL || '',
  PORTAINER_URL: process.env.PORTAINER_URL || '',
  SWAGGER_URL: process.env.SWAGGER_URL || '',

  // Passwort des dedizierten "healthcheck"-Testnutzers (siehe jobs/syntheticHealthCheck.js) -
  // bisher nur von n8n gelesen, jetzt auch von der App selbst gebraucht.
  HEALTHCHECK_PASSWORD: process.env.HEALTHCHECK_PASSWORD || '',

  MAX_CONTEXT_CHARS: parseInt(process.env.MAX_CONTEXT_CHARS || '40000'),
  // Harte Obergrenze fürs LLM-Request-Budget (System-Prompt + Text + Verlauf zusammen,
  // siehe DirectChatMode.js). Bei --max-model-len 32768 und hartcodierten max_tokens:8192
  // bleiben ~24576 Token Input-Budget; bei ~2,3-2,8 Zeichen/Token (siehe Vorfall vom
  // 2026-08-26) bleibt bei 45000 Zeichen ausreichend Sicherheitsmarge. MULTI bewusst auf
  // denselben Wert gesetzt wie Single - der bisherige Wert von 80000 lag bereits über der
  // physikalisch möglichen Kontextgrenze (Multi läuft über denselben vLLM-Endpoint, kein
  // separates Kontextbudget).
  MAX_VLLM_CHARS: parseInt(process.env.MAX_VLLM_CHARS || '45000'),
  MAX_CONTEXT_CHARS_MULTI: parseInt(process.env.MAX_CONTEXT_CHARS_MULTI || '90000'),
  MAX_VLLM_CHARS_MULTI: parseInt(process.env.MAX_VLLM_CHARS_MULTI || '45000'),
  SEARXNG_RESULTS: 5,

  JWT_SECRET: process.env.JWT_SECRET || '',

  PG_HOST: process.env.PG_HOST || 'PostgreSQL',
  PG_DB: process.env.PG_DB || 'freiki',
  PG_USER_KB: process.env.PG_USER_KB || 'freiki_user',
  PG_PASS_KB: process.env.PG_PASS_KB || '',

  HILFE_KB_TABLE: process.env.HILFE_KB_TABLE || '',
  KB_INGEST_API_KEY: process.env.KB_INGEST_API_KEY || '',
  BOT_API_KEY: process.env.BOT_API_KEY || '',

  OIDC_CLIENT_ID: process.env.MATTERMOST_OIDC_CLIENT_ID || '',
  OIDC_CLIENT_SECRET: process.env.MATTERMOST_OIDC_CLIENT_SECRET || '',
  OIDC_REDIRECT_URI: process.env.MATTERMOST_OIDC_REDIRECT_URI || '',

  MATTERMOST_URL: process.env.MATTERMOST_URL || '',
  // Verifikations-Token des Mattermost-Slash-Commands "/freiki" (siehe commands-Tabelle in der
  // Mattermost-DB) - ersetzt den früheren n8n-Webhook-Workflow "FreiKI Mattermost Bot".
  MATTERMOST_SLASH_TOKEN: process.env.MATTERMOST_SLASH_TOKEN || '',
  // Verifikations-Token des Outgoing Webhooks "@freiki" (siehe outgoingwebhooks-Tabelle in der
  // Mattermost-DB) - ersetzt den früheren n8n-Workflow "FreiKI @mention Handler".
  MATTERMOST_MENTION_TOKEN: process.env.MATTERMOST_MENTION_TOKEN || '',
  // Personal Access Token des Mattermost-Bot-Nutzers "freiki", zum Zurückposten der Antwort.
  MATTERMOST_BOT_TOKEN: process.env.MATTERMOST_BOT_TOKEN || '',
};

const REQUIRED_ENV = ['JWT_SECRET', 'VLLM_URL', 'VLLM_API_KEY', 'PG_PASS_KB'];
const OPTIONAL_ENV = ['SMTP_HOST', 'WHISPER_URL', 'PIPER_URL', 'PAPERLESS_TOKEN',
                      'MATTERMOST_URL', 'KB_INGEST_API_KEY', 'BOT_API_KEY'];

function validateEnv() {
  const missingRequired = REQUIRED_ENV.filter(k => !process.env[k]);
  if (missingRequired.length) {
    console.error(`FATAL: Fehlende Pflicht-Umgebungsvariablen: ${missingRequired.join(', ')}`);
    process.exit(1);
  }
  const missingOptional = OPTIONAL_ENV.filter(k => !process.env[k]);
  if (missingOptional.length) {
    console.warn(`WARNUNG: Optionale Variablen nicht gesetzt (Features deaktiviert): ${missingOptional.join(', ')}`);
  }
  if (!config.JWT_SECRET || config.JWT_SECRET.length < 32) {
    console.error('FEHLER: JWT_SECRET muss gesetzt sein und mindestens 32 Zeichen lang!');
    process.exit(1);
  }
  // Entropie-Check: Secret sollte nicht aus sich wiederholenden Zeichen bestehen
  // Min 128 bit (~16 Zeichen bei ~8 bit/Zeichen), akzeptiert aber auch schwächere Secrets
  if (/^(.)\1{15,}$/.test(config.JWT_SECRET)) {
    console.warn('WARNUNG: JWT_SECRET besteht aus sich wiederholenden Zeichen – sehr schwach! Bitte einen zufälligen Secret generieren.');
  }
  if (!/[a-z]/.test(config.JWT_SECRET) && !/[A-Z]/.test(config.JWT_SECRET)) {
    console.warn('WARNUNG: JWT_SECRET hat keine Buchstaben – Diversität niedrig.');
  }
  if (!/[0-9]/.test(config.JWT_SECRET)) {
    console.warn('WARNUNG: JWT_SECRET hat keine Ziffern – Diversität niedrig.');
  }
  if (!/[^a-zA-Z0-9]/.test(config.JWT_SECRET)) {
    console.warn('WARNUNG: JWT_SECRET hat keine Sonderzeichen – Diversität niedrig.');
  }
}

module.exports = { config, validateEnv };
