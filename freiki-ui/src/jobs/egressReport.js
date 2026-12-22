// Stößt den Datenabfluss-Bericht im egress-summary-Container an (siehe
// egress-watch/summarize.js) - eigener Container, weil der die tcpdump-Logs unter
// /var/log/egress braucht, die die App selbst nicht gemountet hat. Nur auf Instanzen mit
// eigenem Egress-Watch - ohne EGRESS_SUMMARY_URL überspringt sich der
// Job selbst.
const { config } = require('../shared/config');
const { fetchWithTimeout } = require('../shared/utils/text');

async function run() {
  if (!config.EGRESS_SUMMARY_URL) return { sent: false, skipped: 'Auf dieser Instanz nicht konfiguriert' };
  const res = await fetchWithTimeout(`${config.EGRESS_SUMMARY_URL}/run`, { method: 'POST' }, 120000);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `egress-summary -> HTTP ${res.status}`);
  }
  const result = await res.json();
  return { ...result, label: 'Datenabfluss' };
}

module.exports = { run };
