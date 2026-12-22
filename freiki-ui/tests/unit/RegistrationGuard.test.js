process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_must_be_longer_than_32_characters_for_security_testing';
process.env.VLLM_URL = process.env.VLLM_URL || 'http://localhost:8000';
process.env.VLLM_API_KEY = process.env.VLLM_API_KEY || 'test_vllm_api_key';
process.env.PG_PASS_KB = process.env.PG_PASS_KB || 'test_pg_pass';
process.env.APP_SELF_REGISTRATION = 'true';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { createFormToken, checkRegistration } = require('../../src/core/auth/RegistrationGuard');
const AuthService = require('../../src/core/auth/AuthService');

const NOW = Date.now();
const valid = (extra = {}) => ({
  first_name: 'Anna-Lena', last_name: "O'Neill", dienststelle: 'Haus St.Josef/Nord', funktion: 'Pflege',
  telefon: '+49 7851 123', email: 'anna@example.org', language: '', website: '',
  form_token: createFormToken(NOW - 10000), ...extra,
});
const reason = (extra) => checkRegistration(valid(extra), NOW)?.reason ?? null;

describe('RegistrationGuard', () => {
  it('lässt echte Anfragen durch', () => {
    for (const extra of [{}, { first_name: 'Dr. Jörg', last_name: 'von der Höhe' }, { first_name: 'Dr.Christa' },
      { first_name: 'Наталья', last_name: 'Йылмаз' }, { last_name: '王' }, { dienststelle: 'muster.de' }, { language: undefined }]) {
      assert.strictEqual(reason(extra), null, JSON.stringify(extra));
    }
  });
  it('sperrt die beobachtete Spam-Anfrage, Links und Emojis', () => {
    assert.strictEqual(reason({ first_name: '👑15.000 TL bonus https://shorturl.ly/42XM2 👑' }), 'link:first_name');
    assert.strictEqual(reason({ last_name: 'bonus.com' }), 'link:last_name');
    assert.strictEqual(reason({ first_name: '👑 Go' }), 'emoji:first_name');
    assert.strictEqual(reason({ dienststelle: 'shorturl.ly/42XM2' }), 'link:dienststelle');
    assert.strictEqual(reason({ funktion: 'www.example.org' }), 'link:funktion');
  });
  it('sperrt Überlänge und falsche Typen', () => {
    assert.strictEqual(reason({ first_name: 'a'.repeat(61) }), 'length:first_name');
    assert.strictEqual(reason({ last_name: ['https://x'] }), 'type:last_name');
  });
  it('sperrt Köderfeld, fehlende, gefälschte, zu junge und abgelaufene Token', () => {
    assert.strictEqual(reason({ website: 'x' }), 'honeypot');
    assert.strictEqual(reason({ form_token: undefined }), 'token-invalid');
    assert.strictEqual(reason({ form_token: `${NOW - 10000}.${'0'.repeat(64)}` }), 'token-invalid');
    assert.strictEqual(reason({ form_token: createFormToken(NOW - 1000) }), 'too-fast');
    assert.strictEqual(reason({ form_token: createFormToken(NOW - 25 * 3600 * 1000) }), 'token-expired');
  });
});

describe('Registrierungsroute mit Bot-Schutz', () => {
  let server, base, calls = 0;
  const original = AuthService.registerInterest;
  before(async () => {
    AuthService.registerInterest = async () => { calls++; return { username: 'anna' }; };
    const app = express();
    app.use(require('../../src/infrastructure/express/routes/brandRoutes').router);
    app.use(require('../../src/infrastructure/express/routes/registrationRoutes'));
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => { AuthService.registerInterest = original; await new Promise((r) => server.close(r)); });
  const post = (body) => fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('legt bei Spam nichts an, bei echten Anfragen schon', async () => {
    assert.strictEqual((await post(valid({ website: 'x' }))).status, 400);
    assert.strictEqual((await post(valid({ form_token: undefined }))).status, 400);
    assert.strictEqual(calls, 0);
    assert.strictEqual((await post(valid())).status, 200);
    assert.strictEqual(calls, 1);
  });
  it('liefert das Formular mit frischem Token und ohne Cache', async () => {
    const res = await fetch(`${base}/register.html`);
    const token = /id="r-token" value="([^"]+)"/.exec(await res.text())[1];
    assert.strictEqual(res.headers.get('cache-control'), 'no-store');
    assert.strictEqual(checkRegistration(valid({ form_token: token }), Date.now() + 5000), null);
  });
});
