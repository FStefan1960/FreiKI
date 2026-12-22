const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { config } = require('../../shared/config');
const { getBrandConfig } = require('../../shared/config/BrandConfig');
const { htmlAttrEscape } = require('../../shared/utils/text');

// Wird von Auth (Willkommensmail) UND Speech (Transkript-Versand) genutzt,
// daher als eigenständiger Integrations-Service statt in einer der beiden Domänen.
function createTransporter() {
  return nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    auth: { user: config.SMTP_USER, pass: config.SMTP_PASS }
  });
}

function renderWelcomeText(username, password, firstName = '', lastName = '') {
  const brand = getBrandConfig();
  const template = fs.readFileSync(path.join(config.APP_ROOT, 'welcome.md'), 'utf8');
  return template
    .replace(/\{\{APP_NAME\}\}/g, brand.name)
    .replace(/\{\{APP_URL\}\}/g, config.APP_URL)
    .replace(/\{\{USERNAME\}\}/g, username)
    .replace(/\{\{PASSWORD\}\}/g, password)
    .replace(/\{\{FIRST_NAME\}\}/g, firstName)
    .replace(/\{\{LAST_NAME\}\}/g, lastName);
}

function renderBgtWelcomeText(firstName = '', lastName = '') {
  const brand = getBrandConfig();
  const template = fs.readFileSync(path.join(config.APP_ROOT, 'bgt-welcome.md'), 'utf8');
  return template
    .replace(/\{\{APP_NAME\}\}/g, brand.name)
    .replace(/\{\{APP_URL\}\}/g, config.APP_URL)
    .replace(/\{\{FIRST_NAME\}\}/g, firstName)
    .replace(/\{\{LAST_NAME\}\}/g, lastName);
}

// Separat von der Willkommensmail, da sie unabhängig von Zugangsdaten (auch bei manuell
// gesetztem Passwort) verschickt wird, sobald die Rolle "high_risk" (BGT) vergeben wird.
async function sendBgtWelcomeMail(to, firstName = '', lastName = '') {
  if (!to || !config.SMTP_HOST) return;
  const brand = getBrandConfig();
  const transporter = createTransporter();
  await transporter.sendMail({
    from: `${brand.name} <${config.SMTP_FROM}>`,
    to,
    subject: `${brand.name}: Zwei-Faktor-Pflicht für Ihren BGT-Zugang`,
    text: renderBgtWelcomeText(firstName, lastName)
  });
}

// Gesucht in der App-Wurzel (Docker-Image = freiki-ui/) und – falls das Repo daneben
// gemountet ist – unter ../docs/. Bindestrich und Unterstrich, weil die Quellen in docs/
// mit Bindestrich liegen (<AppName>-Benutzerhandbuch.pdf). Auch von brandRoutes.js genutzt,
// um dieselbe Datei als Download anzubieten (Link im Header der Hilfe-Bubble).
function findHandbuchPath(name) {
  return [
    path.join(config.APP_ROOT, `${name}_Benutzerhandbuch.pdf`),
    path.join(config.APP_ROOT, `${name}-Benutzerhandbuch.pdf`),
    path.join(config.APP_ROOT, '..', 'docs', `${name}-Benutzerhandbuch.pdf`),
    path.join(config.APP_ROOT, '..', 'docs', `${name}_Benutzerhandbuch.pdf`),
  ].find((p) => fs.existsSync(p));
}

async function sendWelcomeMail(to, username, password, firstName = '', lastName = '') {
  if (!to || !config.SMTP_HOST) return;
  const brand = getBrandConfig();
  const transporter = createTransporter();
  const name = brand.name;
  const handbuchPath = findHandbuchPath(name);
  const attachments = handbuchPath
    ? [{ filename: `${name}_Benutzerhandbuch.pdf`, path: handbuchPath }]
    : [];
  if (!attachments.length) {
    console.warn(`Willkommensmail ohne Handbuch-Anhang: ${name}_Benutzerhandbuch.pdf fehlt unter freiki-ui/ (und docs/)`);
  }
  await transporter.sendMail({
    from: `${brand.name} <${config.SMTP_FROM}>`,
    to,
    subject: `Ihr ${brand.name}-Zugang`,
    text: renderWelcomeText(username, password, firstName, lastName),
    attachments
  });
}

async function sendPasswordResetMail(to, username, resetUrl) {
  if (!to || !config.SMTP_HOST) return;
  const brand = getBrandConfig();
  const transporter = createTransporter();
  await transporter.sendMail({
    from: `${brand.name} <${config.SMTP_FROM}>`,
    to,
    subject: `${brand.name}: Passwort zurücksetzen`,
    text: `Hallo ${username},\n\n` +
      `für Ihr ${brand.name}-Konto wurde ein neues Passwort angefordert. Über den folgenden Link können Sie ein neues Passwort vergeben (gültig für 1 Stunde):\n\n` +
      `${resetUrl}\n\n` +
      `Falls Sie diese Anfrage nicht gestellt haben, können Sie diese E-Mail ignorieren – Ihr Passwort bleibt unverändert.\n\n` +
      `Viele Grüße\n${brand.name}`
  });
}

async function sendTranscriptMail(to, originalFilename, transcriptText) {
  const brand = getBrandConfig();
  const transporter = createTransporter();
  const filename = (originalFilename || 'aufnahme').replace(/\.[^.]+$/, '') + '_Transkript.txt';
  await transporter.sendMail({
    from: `${brand.name} Transkription <${config.SMTP_FROM}>`,
    to,
    subject: `Transkript: ${originalFilename || 'Aufnahme'}`,
    text: `Hallo,\n\nanbei das Transkript deiner Aufnahme.\n\nDas Transkript kann in ${brand.name} weiterverarbeitet werden (z. B. Zusammenfassung, Protokoll).\n\nViele Grüße\n${brand.name}`,
    attachments: [{ filename, content: transcriptText, contentType: 'text/plain; charset=utf-8' }]
  });
}

async function sendTranscriptFailureMail(to, errorMessage) {
  const transporter = createTransporter();
  await transporter.sendMail({
    from: `${getBrandConfig().name} Transkription <${config.SMTP_FROM}>`,
    to,
    subject: 'Transkription fehlgeschlagen',
    text: `Die Transkription deiner Aufnahme ist leider fehlgeschlagen.\n\nFehler: ${errorMessage}\n\nBitte wende dich an den Administrator.`
  });
}

// Zweite, eigenständige Mail für den Button "Extrahieren, Transkribieren & Formatieren"
// (audio-extrahieren.html) - kommt zusätzlich zur normalen Transkript-Mail (sendTranscriptMail),
// nicht statt ihr, siehe transcribeStructureAndEmail() in TranscriptionService.js.
async function sendStructuredTranscriptMail(to, originalFilename, docxBuffer) {
  const brand = getBrandConfig();
  const transporter = createTransporter();
  const filename = (originalFilename || 'aufnahme').replace(/\.[^.]+$/, '') + '_Protokoll.docx';
  await transporter.sendMail({
    from: `${brand.name} Transkription <${config.SMTP_FROM}>`,
    to,
    subject: `Protokoll (formatiert): ${originalFilename || 'Aufnahme'}`,
    text: `Hallo,\n\nanbei die strukturierte Word-Fassung deiner Aufnahme mit Termine- und ToDo-Übersicht.\n\nDas Rohtranskript hast du bereits in einer separaten E-Mail erhalten.\n\nViele Grüße\n${brand.name}`,
    attachments: [{ filename, content: docxBuffer, contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }]
  });
}

async function sendStructureFailureMail(to, errorMessage) {
  const transporter = createTransporter();
  await transporter.sendMail({
    from: `${getBrandConfig().name} Transkription <${config.SMTP_FROM}>`,
    to,
    subject: 'Formatierte Fassung konnte nicht erstellt werden',
    text: `Das Rohtranskript deiner Aufnahme hast du bereits per E-Mail erhalten. Die zusätzliche strukturierte Word-Fassung (Themen, Termine, ToDos) konnte leider nicht erstellt werden.\n\nFehler: ${errorMessage}\n\nBitte wende dich an den Administrator, falls das öfter passiert.`
  });
}

async function sendSensitiveQueryReportMail(to, entries) {
  if (!to || !to.length || !config.SMTP_HOST) return;
  const brand = getBrandConfig();
  const transporter = createTransporter();
  const fmt = (ts) => new Date(ts).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });

  const lines = entries.map((e) => `${fmt(e.ts)} – ${e.username} – ${e.tool} – ${e.category}`);
  const text = `Tägliche Zusammenfassung: ${brand.name} hat in den letzten 24 Stunden ${entries.length} Anfrage(n) von Standard-Nutzern (Rolle "default") mit möglicherweise besonders schützenswerten Inhalten protokolliert.\n\n` +
    `Zeitpunkt – Benutzer – Werkzeug – Kategorie\n${lines.join('\n')}\n\n` +
    `Es wird nur protokolliert, WER wann WELCHES Werkzeug mit welcher Kategorie genutzt hat – nicht der Inhalt der Anfrage selbst.\n\n` +
    `Details: Benutzerverwaltung → Protokoll sensibler Anfragen.`;

  const rows = entries.map((e) => `
    <tr>
      <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:13px;color:#374151;white-space:nowrap">${htmlAttrEscape(fmt(e.ts))}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:13px;color:#374151">${htmlAttrEscape(e.username)}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:13px;color:#374151">${htmlAttrEscape(e.tool)}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:13px"><span style="background:#fef3c7;color:#92400e;border-radius:999px;padding:2px 9px;font-size:12px;font-weight:600">${htmlAttrEscape(e.category)}</span></td>
    </tr>`).join('');

  const html = `
<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;color:#15294a">
  <div style="background:#14306b;border-radius:12px 12px 0 0;padding:18px 24px">
    <h1 style="margin:0;font-size:16px;color:#fff;font-weight:700">${htmlAttrEscape(brand.name)} – Tägliche Zusammenfassung sensibler Anfragen</h1>
  </div>
  <div style="background:#fff;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 12px 12px;padding:20px 24px">
    <p style="font-size:14px;line-height:1.5;margin:0 0 16px">
      In den letzten 24 Stunden wurden <strong>${entries.length}</strong> Anfrage(n) von Standard-Nutzern (Rolle „default") mit möglicherweise besonders schützenswerten Inhalten protokolliert.
    </p>
    <table style="width:100%;border-collapse:collapse;margin-bottom:16px">
      <thead>
        <tr>
          <th style="text-align:left;padding:8px 12px;font-size:11px;text-transform:uppercase;letter-spacing:.03em;color:#6b7280;border-bottom:2px solid #e5e7eb">Zeitpunkt</th>
          <th style="text-align:left;padding:8px 12px;font-size:11px;text-transform:uppercase;letter-spacing:.03em;color:#6b7280;border-bottom:2px solid #e5e7eb">Benutzer</th>
          <th style="text-align:left;padding:8px 12px;font-size:11px;text-transform:uppercase;letter-spacing:.03em;color:#6b7280;border-bottom:2px solid #e5e7eb">Werkzeug</th>
          <th style="text-align:left;padding:8px 12px;font-size:11px;text-transform:uppercase;letter-spacing:.03em;color:#6b7280;border-bottom:2px solid #e5e7eb">Kategorie</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <p style="font-size:12px;line-height:1.6;color:#6b7280;margin:0 0 8px">
      Es wird nur protokolliert, <strong>wer wann welches Werkzeug</strong> mit welcher Kategorie genutzt hat – <strong>nicht der Inhalt der Anfrage selbst.</strong>
    </p>
    <p style="font-size:12px;color:#9ca3af;margin:0">Details: Benutzerverwaltung → Protokoll sensibler Anfragen.</p>
  </div>
</div>`;

  await transporter.sendMail({
    from: `${brand.name} <${config.SMTP_FROM}>`,
    to,
    subject: `${brand.name}: Tägliche Zusammenfassung sensibler Anfragen (${entries.length})`,
    text,
    html
  });
}

// Benachrichtigt alle aktiven Admins über eine neue Selbstregistrierung (siehe
// registerInterest() in AuthService.js) - Admins müssen sonst aktiv die Nutzerverwaltung
// aufrufen, um von wartenden Anfragen zu erfahren.
async function sendRegistrationNotificationMail(adminEmails, registrant) {
  if (!adminEmails || !adminEmails.length || !config.SMTP_HOST) return;
  const brand = getBrandConfig();
  const transporter = createTransporter();
  const name = `${registrant.first_name || ''} ${registrant.last_name || ''}`.trim() || registrant.username;
  const text = `Neue Registrierungsanfrage für ${brand.name}:\n\n` +
    `Name: ${name}\nBenutzername: ${registrant.username}\nDienststelle: ${registrant.dienststelle || '–'}\nFunktion: ${registrant.funktion || '–'}\n` +
    `Telefon: ${registrant.telefon || '–'}\nE-Mail: ${registrant.email || '–'}\n\n` +
    `Zur Freischaltung: ${config.APP_URL}/users.html`;
  await transporter.sendMail({
    from: `${brand.name} <${config.SMTP_FROM}>`,
    to: adminEmails.join(','),
    subject: `${brand.name}: Neue Registrierungsanfrage von ${name}`,
    text,
  });
}

// Generischer Versand für Berichte/Warnmeldungen (jobs/*.js) - eigene Betreff/Body-Logik
// pro Job, aber dieselbe Transport-Konfiguration wie alle anderen Mails.
async function sendReportMail(to, subject, { text, html } = {}) {
  if (!to || !to.length || !config.SMTP_HOST) return;
  const brand = getBrandConfig();
  const transporter = createTransporter();
  const recipients = Array.isArray(to) ? to.join(',') : to;
  await transporter.sendMail({
    from: `${brand.name} <${config.SMTP_FROM}>`,
    to: recipients,
    subject,
    text,
    html,
  });
}

// Rundmail an mehrere Nutzer (Admin-Tool "Mail an alle User", siehe adminRoutes.js) - einzeln
// statt To:/Bcc: mit allen Adressen zusammen, damit Empfänger sich untereinander nicht sehen.
async function sendBroadcastMail(recipients, subject, text, attachments = []) {
  const list = [...new Set((recipients || []).filter(Boolean))];
  if (!list.length || !config.SMTP_HOST) return { sent: 0, failed: 0 };
  const brand = getBrandConfig();
  const transporter = createTransporter();
  let sent = 0, failed = 0;
  for (const to of list) {
    try {
      await transporter.sendMail({ from: `${brand.name} <${config.SMTP_FROM}>`, to, subject, text, attachments });
      sent++;
    } catch (e) {
      console.error('sendBroadcastMail:', to, e.message);
      failed++;
    }
  }
  return { sent, failed };
}

module.exports = { sendWelcomeMail, sendBgtWelcomeMail, sendPasswordResetMail, sendTranscriptMail, sendTranscriptFailureMail, sendStructuredTranscriptMail, sendStructureFailureMail, sendSensitiveQueryReportMail, sendRegistrationNotificationMail, sendReportMail, sendBroadcastMail, findHandbuchPath };
