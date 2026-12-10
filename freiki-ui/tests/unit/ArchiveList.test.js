const { describe, it } = require('node:test');
const assert = require('node:assert');
const { areaTagIds, buildArchiveRows, summarize } = require('../../src/core/knowledge/ArchiveList');

const tags = [
  { id: 1, name: 'br' }, { id: 2, name: 'ready-for-rag' }, { id: 3, name: 'bereich-hlw' },
  { id: 4, name: 'OH-AWS' }, { id: 5, name: 'Sonstiges' }, { id: 6, name: 'hausordnung' },
];

describe('ArchiveList.areaTagIds', () => {
  it('findet Klarname und Präfix-Form, ohne Teiltreffer', () => {
    assert.deepStrictEqual(areaTagIds(tags, 'br'), [1]);
    assert.deepStrictEqual(areaTagIds(tags, 'hlw'), [3]);
    assert.deepStrictEqual(areaTagIds(tags, 'hausordnung'), [6]);
    // "<gruppe>-<bereich>" gilt nur für Bereiche, die in areas.json einer Gruppe angehören
    assert.deepStrictEqual(areaTagIds(tags, 'aws'), []);
    assert.deepStrictEqual(areaTagIds(tags, 'aws', 'oh'), [4]);
    // Der Eltern-Bereich bekommt nicht die Dokumente seiner Unterbereiche
    assert.deepStrictEqual(areaTagIds(tags, 'oh'), []);
    assert.deepStrictEqual(areaTagIds(tags, 'xyz'), []);
    assert.deepStrictEqual(areaTagIds(tags, ''), []);
    assert.deepStrictEqual(areaTagIds(null, 'br'), []);
  });
});

describe('ArchiveList.buildArchiveRows', () => {
  const ctx = {
    tagNameById: new Map(tags.map(t => [t.id, t.name])),
    correspondentById: new Map([[7, 'Mustermann']]),
    typeById: new Map([[8, 'Konzept']]),
    kbSources: [{ source: 'Konzept Fortbildung', chunks: 5, added_at: '2026-12-01T10:00:00Z' }],
    paperlessUrl: 'https://archiv.example.de/',
  };
  const docs = [
    { id: 10, title: 'Konzept Fortbildung.pdf', created: '2026-11-30T00:00:00+01:00', added: '2026-12-01T08:00:00Z', correspondent: 7, document_type: 8, tags: [1], original_file_name: 'k.pdf' },
    { id: 11, title: 'Neu eingegangen', created_date: '2026-12-09', added: '2026-12-09T09:00:00Z', correspondent: null, document_type: null, tags: [1, 2] },
    { id: 12, title: 'Nie übernommen', tags: [1, 5] },
  ];
  const rows = buildArchiveRows(docs, ctx);

  it('Status: im Wissen (Name normalisiert), wartend, nicht im Wissen', () => {
    assert.deepStrictEqual(rows.map(r => r.status), ['im_wissen', 'wartet', 'nicht_im_wissen']);
    assert.strictEqual(rows[0].chunks, 5);
    assert.strictEqual(rows[1].chunks, null);
  });

  it('Metadaten und Link', () => {
    assert.strictEqual(rows[0].correspondent, 'Mustermann');
    assert.strictEqual(rows[0].document_type, 'Konzept');
    assert.strictEqual(rows[0].created, '2026-11-30');
    assert.strictEqual(rows[1].created, '2026-12-09');
    assert.strictEqual(rows[0].url, 'https://archiv.example.de/documents/10/details');
  });

  it('technische Tags werden ausgeblendet', () => {
    assert.deepStrictEqual(rows[1].tags, ['br']);
    assert.deepStrictEqual(rows[2].tags, ['br', 'Sonstiges']);
  });

  it('ohne Paperless-URL kein Link, leere Eingaben stürzen nicht ab', () => {
    assert.strictEqual(buildArchiveRows([{ id: 1, title: 'x', tags: [] }], {})[0].url, null);
    assert.deepStrictEqual(buildArchiveRows(null, null), []);
  });

  it('summarize zählt je Status', () => {
    assert.deepStrictEqual(summarize(rows), { total: 3, im_wissen: 1, wartet: 1, nicht_im_wissen: 1 });
  });
});
