import test from 'node:test';
import assert from 'node:assert/strict';
import { edgeErrorMessage } from '../services/edge-errors.js';

test('edge error helper reads a safe string error from the response body', async () => {
  const response = new Response(JSON.stringify({ error: 'The assistant is available on Pro and Business plans.' }), {
    status: 403,
    headers: { 'content-type': 'application/json' }
  });
  assert.equal(await edgeErrorMessage({ context: response }, 'fallback'), 'The assistant is available on Pro and Business plans.');
});

test('edge error helper falls back for missing or malformed error bodies', async () => {
  const nonString = new Response(JSON.stringify({ error: { detail: 'private internals' } }), {
    headers: { 'content-type': 'application/json' }
  });
  const malformed = { context: { json: async () => { throw new Error('not JSON'); } } };
  assert.equal(await edgeErrorMessage({ context: nonString }, 'fallback'), 'fallback');
  assert.equal(await edgeErrorMessage(malformed, 'fallback'), 'fallback');
  assert.equal(await edgeErrorMessage({}, 'fallback'), 'fallback');
});
