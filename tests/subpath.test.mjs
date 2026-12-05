import assert from 'node:assert/strict';
import test from 'node:test';
import { corpusDataPath } from '../dist/corpora.mjs';
import { facsimileLink } from '../dist/source-links.mjs';

test('nested corpus assets stay under the mounted site and preserve path separators', () => {
  const page = 'https://example.com/text/patterns.html';
  assert.equal(new URL(corpusDataPath('bible/genesis.txt'), page).pathname, '/text/data/bible/genesis.txt');
  assert.equal(corpusDataPath('bible/part #2.txt'), './data/bible/part%20%232.txt');
  assert.equal(corpusDataPath('voynich-zl3b.txt'), './data/voynich-zl3b.txt');
});

test('Voynich citations retain locus and word in the public and loopback viewers', () => {
  const previous = { document: globalThis.document, location: globalThis.location };
  const requested = { folio: 'f1r', locus: 'f1r.4,+P0', position: 2 };
  try {
    globalThis.document = { createElement: () => ({}) };
    globalThis.location = new URL('https://example.com/text/patterns.html');
    const published = new URL(facsimileLink(requested).href, location.href);
    assert.equal(published.pathname, '/voynich/facsimiles');
    assert.equal(published.searchParams.get('folio'), requested.folio);
    assert.equal(published.searchParams.get('locus'), requested.locus);
    assert.equal(published.searchParams.get('position'), '2');

    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      globalThis.location = new URL('http://' + host + ':8782/text/patterns.html');
      const local = new URL(facsimileLink(requested).href);
      assert.equal(local.origin, 'http://127.0.0.1:8769');
      assert.equal(local.pathname, '/facsimiles');
      assert.equal(local.search, published.search);
    }
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
});
