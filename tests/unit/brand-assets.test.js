import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';

// public/brand/: the NeuCore logo files (vector traced from the approved logo, favicon set, link-preview image).
// Step 3 of the brand rollout adds the files; later steps wire them into the website and app.
const DIR = new URL('../../public/brand/', import.meta.url);
const read = (f) => readFileSync(new URL(f, DIR), 'utf8');
const MARKS = ['full', 'on-light', 'flat', 'flat-light', 'mono'].map((m) => `neucore-mark-${m}.svg`);

function pngSize(file) {
  const b = readFileSync(new URL(file, DIR));
  assert.equal(b.toString('latin1', 1, 4), 'PNG', `${file} is not a PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

test('every brand file exists', () => {
  for (const f of [...MARKS, 'favicon.svg', 'favicon-16.png', 'favicon-32.png', 'favicon-48.png', 'apple-touch-icon.png',
    'icon-192.png', 'icon-512.png', 'icon-512-maskable.png', 'og-image.png', 'neucore-lockup-on-dark.png', 'neucore-lockup-on-light.png']) {
    assert.ok(existsSync(new URL(f, DIR)), `${f} is missing`);
  }
});

test('the SVGs are self-contained: no scripts, no fonts, no embedded rasters, no external references', () => {
  for (const f of [...MARKS, 'favicon.svg']) {
    const s = read(f);
    assert.match(s, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, `${f} root`);
    assert.ok(!/<script|<text|<image|<foreignObject|<style|href=["']?https?:/i.test(s), `${f} must be pure shapes`);
  }
});

test('gradient ids never collide between files, so several marks can be inlined in one page', () => {
  const seen = new Map();
  for (const f of MARKS) {
    const ids = [...read(f).matchAll(/<linearGradient id="([^"]+)"/g)].map((m) => m[1]);
    for (const id of ids) {
      assert.ok(!seen.has(id), `gradient id ${id} is used by both ${seen.get(id)} and ${f}`);
      seen.set(id, f);
    }
    for (const ref of [...read(f).matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1])) assert.ok(ids.includes(ref), `${f} references a missing gradient ${ref}`);
  }
});

test('the mono mark takes its colour from the page, and is light enough to inline', () => {
  const s = read('neucore-mark-mono.svg');
  assert.match(s, /fill="currentColor"/);
  assert.ok(statSync(new URL('neucore-mark-mono.svg', DIR)).size < 12 * 1024);
});

test('icon PNGs have the exact sizes a browser or phone expects', () => {
  const want = { 'favicon-16.png': [16, 16], 'favicon-32.png': [32, 32], 'favicon-48.png': [48, 48], 'apple-touch-icon.png': [180, 180],
    'icon-192.png': [192, 192], 'icon-512.png': [512, 512], 'icon-512-maskable.png': [512, 512], 'og-image.png': [1200, 630] };
  for (const [f, size] of Object.entries(want)) assert.deepEqual(pngSize(f), size, f);
});

test('weight budgets: a favicon must stay tiny and the preview image reasonable', () => {
  const kb = (f) => statSync(new URL(f, DIR)).size / 1024;
  assert.ok(kb('favicon.svg') < 6, 'favicon.svg under 6 KB');
  for (const f of ['favicon-16.png', 'favicon-32.png', 'favicon-48.png']) assert.ok(kb(f) < 5, `${f} under 5 KB`);
  assert.ok(kb('apple-touch-icon.png') < 12);
  assert.ok(kb('og-image.png') < 400, 'og-image.png under 400 KB');
});
