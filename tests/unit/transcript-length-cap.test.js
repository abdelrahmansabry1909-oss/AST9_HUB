// tests/unit/transcript-length-cap.test.js
//
// The transcript assistant has two copies of one limit: the edge function
// (the real gate, answers 413) and js/transcriptAssistant.js (a courtesy check
// before the request is sent). The client copy must never be larger than the
// server's, or a transcript the UI accepts is rejected with a 413 the coach
// cannot act on. The server may be larger: that is how the limit was raised
// from 16 000 without touching the frontend.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

const server = read('supabase/functions/subjective-transcript-assistant/index.ts');
const client = read('js/transcriptAssistant.js');

const serverMax = Number(/const MAX_TRANSCRIPT = ([\d_]+);/.exec(server)?.[1]?.replace(/_/g, ''));
const clientMax = Number(/const MAX\s*=\s*([\d_]+);/.exec(client)?.[1]?.replace(/_/g, ''));

test('both limits are found and numeric', () => {
  assert.ok(Number.isInteger(serverMax) && serverMax > 0, 'server MAX_TRANSCRIPT not found');
  assert.ok(Number.isInteger(clientMax) && clientMax > 0, 'client MAX not found');
});

test('the client limit never exceeds the server limit', () => {
  assert.ok(clientMax <= serverMax, `client ${clientMax} > server ${serverMax}`);
});

test('the server limit has a ceiling so one call cannot grow without bound', () => {
  assert.ok(serverMax <= 100_000, `server limit ${serverMax} is above the 100 000-char ceiling`);
});

test('the 413 gate reads the constant, not a literal', () => {
  assert.match(server, /transcript\.length > MAX_TRANSCRIPT/);
});
