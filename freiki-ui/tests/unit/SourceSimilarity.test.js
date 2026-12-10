const { describe, it } = require('node:test');
const assert = require('node:assert');
const { similarityKey, findSimilarSources, groupSimilar } = require('../../src/core/knowledge/SourceSimilarity');

describe('SourceSimilarity', () => {
  it('Fassungsmarker am Namensende ergeben denselben Schlüssel', () => {
    const names = ['Testdatei_v1.doc', 'Testdatei_v2.docx', 'Testdatei v3', 'Testdatei-V10.pdf', 'Testdatei (2)', 'Testdatei - Kopie', 'Testdatei_final', 'Testdatei_v2_final', 'Testdatei Version 2.1', 'Testdatei_Entwurf'];
    for (const n of names) assert.strictEqual(similarityKey(n), 'testdatei', n);
  });

  it('Jahre und Datumsangaben im Namen werden ignoriert', () => {
    assert.strictEqual(similarityKey('Konzept_2025.pdf'), similarityKey('Konzept_2026.pdf'));
    assert.strictEqual(similarityKey('Dienstanweisung 01.03.2026'), similarityKey('Dienstanweisung 15.09.2026'));
    assert.strictEqual(similarityKey('Protokoll_2026-03-01'), similarityKey('Protokoll_2026-04-05'));
    assert.strictEqual(similarityKey('Fortbildungskonzept Stand 2025'), 'fortbildungskonzept');
  });

  it('verschiedene Dokumente haben verschiedene Schlüssel', () => {
    assert.notStrictEqual(similarityKey('Hausordnung'), similarityKey('Datenschutzkonzept'));
    assert.notStrictEqual(similarityKey('Dienstanweisung Hygiene'), similarityKey('Dienstanweisung Datenschutz'));
  });

  it('Umlaute und Groß-/Kleinschreibung', () => {
    assert.strictEqual(similarityKey('Überleitung_V2.DOCX'), similarityKey('überleitung'));
    // NFD-Kodierung (Mac) = NFC
    assert.strictEqual(similarityKey('Überleitung v1'), similarityKey('Überleitung v2'));
  });

  it('findSimilarSources: ähnlich ja, identisch (wird ersetzt) nein, Fremdes nein', () => {
    const existing = ['Testdatei_v1.doc', 'Testdatei_v2.docx', 'Hausordnung.pdf', 'testdatei_v3'];
    assert.deepStrictEqual(findSimilarSources('Testdatei_v3.doc', existing).sort(), ['Testdatei_v1.doc', 'Testdatei_v2.docx']);
    assert.deepStrictEqual(findSimilarSources('Hausordnung.pdf', existing), []);
    assert.deepStrictEqual(findSimilarSources('Etwas ganz anderes', existing), []);
  });

  it('gleicher Name ohne Endung gilt als identisch, nicht als ähnlich', () => {
    assert.deepStrictEqual(findSimilarSources('Konzept', ['Konzept.PDF']), []);
  });

  it('sehr kurze Schlüssel lösen keinen Alarm aus', () => {
    assert.deepStrictEqual(findSimilarSources('A_v2', ['A_v1']), []);
    assert.deepStrictEqual(findSimilarSources('2026', ['2025']), []);
  });

  it('leere Eingaben stürzen nicht ab', () => {
    assert.deepStrictEqual(findSimilarSources('', null), []);
    assert.deepStrictEqual(findSimilarSources(undefined, [undefined, '']), []);
    assert.strictEqual(similarityKey(null), '');
  });

  it('nackte Endziffern allein sind keine Fassung (nummerierte Paragraphen, Rundschreiben)', () => {
    const paragraphen = ['StVO1', 'StVO2', 'StVO27', 'StVO53'];
    assert.strictEqual(groupSimilar(paragraphen).size, 0);
    assert.deepStrictEqual(findSimilarSources('StVO54', paragraphen), []);
    assert.strictEqual(groupSimilar(['Rundschreiben-79', 'Rundschreiben-81', 'Rundschreiben_82_FINAL']).size, 0);
    assert.strictEqual(groupSimilar(['Fachtag-2026-Plakat-A3', 'Fachtag-2026-Plakat-A4']).size, 0);
    assert.deepStrictEqual(findSimilarSources('Testdatei_2', ['Testdatei_1']), []);
  });

  it('Name mit Endziffer neben dem Namen ohne Ziffer = vermutlich Kopie', () => {
    assert.deepStrictEqual(findSimilarSources('Leitbild1', ['Leitbild']), ['Leitbild']);
    assert.deepStrictEqual(findSimilarSources('Wahlordnung-2023-1-1', ['Wahlordnung-2023-']), ['Wahlordnung-2023-']);
    assert.deepStrictEqual(findSimilarSources('Testdatei_1', ['Testdatei.doc']), ['Testdatei.doc']);
    assert.ok(groupSimilar(['Leitbild', 'Leitbild1']).has('Leitbild'));
  });

  it('reale Fälle: _final neben Grundfassung, Leerzeichen-Variante', () => {
    assert.deepStrictEqual(findSimilarSources('2023_DV Mobiles Arbeiten_final', ['2023_DV Mobiles Arbeiten']), ['2023_DV Mobiles Arbeiten']);
    assert.deepStrictEqual(findSimilarSources('2026_ DV KI', ['2026_DV KI']), ['2026_DV KI']);
  });

  it('groupSimilar markiert beide Seiten gegenseitig', () => {
    const m = groupSimilar(['Konzept_v1', 'Konzept_v2', 'Satzung', 'Konzept 2026']);
    assert.deepStrictEqual(m.get('Konzept_v1').sort(), ['Konzept 2026', 'Konzept_v2']);
    assert.ok(m.has('Konzept_v2'));
    assert.ok(!m.has('Satzung'));
  });
});
