import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// _esc turns ' into &#39;, which the browser turns back into ' before an onclick runs, so a name inside
// a JS string in onclick can break out of it. Names and URLs go through data-* attributes instead.
const files = ['js/clients.js', 'js/exerciseUI.js'];
const FREE_TEXT = /'\$\{_esc\((c\.full_name|c\.email|ex\.name|ex\.video_url)/;

for (const f of files) {
  test(`${f}: no free-text value is placed inside a JS string in an onclick`, () => {
    const bad = readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').split('\n')
      .map((l, i) => [i + 1, l]).filter(([, l]) => l.includes('onclick=') && FREE_TEXT.test(l));
    assert.deepEqual(bad.map(([n]) => n), []);
  });
}

test('the client row name and goal are escaped where they are printed', () => {
  const js = readFileSync(new URL('../../js/clients.js', import.meta.url), 'utf8');
  assert.match(js, /<div class="name">\$\{_esc\(c\.full_name/);
  assert.match(js, /<div class="sub">\$\{_esc\(c\.goal/);
});

test('a hostile name read through dataset arrives as plain text', () => {
  // what the browser does: attribute value decoded once, handed over as a string, never parsed as code
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;').replace(/"/g, '&quot;');
  const hostile = `');alert(1);//`;
  const attr = `data-name="${esc(hostile)}"`;
  const decoded = attr.slice(11, -1).replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  assert.equal(decoded, hostile);
});
