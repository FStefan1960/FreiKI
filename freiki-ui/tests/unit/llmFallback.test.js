const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { config } = require('../../src/shared/config');
const { fetchWithTimeout } = require('../../src/shared/utils/text');

describe('fetchWithTimeout: Ausweichmodell', () => {
  const saved = {};
  let server, calls, handler;
  const post = (model, extra = {}, path = '/chat/completions') => fetchWithTimeout(`${config.VLLM_URL}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages: [], ...extra }),
  });

  before(async () => {
    for (const k of ['VLLM_URL', 'VLLM_MODEL', 'VLLM_FALLBACK_MODEL', 'LLM_STREAM_HEADER_TIMEOUT_MS']) saved[k] = config[k];
    server = http.createServer(async (req, res) => {
      let raw = '';
      for await (const c of req) raw += c;
      const body = JSON.parse(raw);
      calls.push(body);
      handler(body, res);
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    config.VLLM_URL = `http://127.0.0.1:${server.address().port}/v1`;
  });
  after(() => { Object.assign(config, saved); server.closeAllConnections(); server.close(); });
  beforeEach(() => {
    calls = [];
    config.VLLM_MODEL = 'haupt';
    config.VLLM_FALLBACK_MODEL = 'ersatz';
    handler = (body, res) => { res.statusCode = body.model === 'haupt' ? 429 : 200; res.end(body.model); };
  });
  const models = () => calls.map(c => c.model);

  it('bleibt beim Hauptmodell, wenn es antwortet', async () => {
    handler = (body, res) => res.end(body.model);
    assert.strictEqual(await (await post('haupt')).text(), 'haupt');
    assert.deepStrictEqual(models(), ['haupt']);
  });

  it('wechselt nach zwei Überlast-Antworten und behält die übrigen Parameter', async () => {
    const r = await post('haupt', { max_tokens: 7, stream: true });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(await r.text(), 'ersatz');
    assert.deepStrictEqual(models(), ['haupt', 'haupt', 'ersatz']);
    assert.strictEqual(calls[2].max_tokens, 7);
    assert.strictEqual(calls[2].stream, true);
  });

  it('wechselt nicht bei Anfragefehlern (400)', async () => {
    handler = (_b, res) => { res.statusCode = 400; res.end(); };
    assert.strictEqual((await post('haupt')).status, 400);
    assert.deepStrictEqual(models(), ['haupt']);
  });

  it('ohne Ausweichmodell und bei Embeddings nur Wiederholungen', async () => {
    config.VLLM_FALLBACK_MODEL = '';
    const a = post('haupt');
    config.VLLM_FALLBACK_MODEL = 'ersatz';
    const b = post('haupt', {}, '/embeddings');
    assert.deepStrictEqual((await Promise.all([a, b])).map(r => r.status), [429, 429]);
    assert.deepStrictEqual(models(), Array(6).fill('haupt'));
  });

  it('wechselt, wenn ein Stream ohne Header hängt', async () => {
    config.LLM_STREAM_HEADER_TIMEOUT_MS = 200;
    handler = (body, res) => { if (body.model !== 'haupt') res.end('ersatz'); };
    const r = await post('haupt', { stream: true });
    assert.strictEqual(await r.text(), 'ersatz');
    assert.deepStrictEqual(models(), ['haupt', 'ersatz']);
  });
});
