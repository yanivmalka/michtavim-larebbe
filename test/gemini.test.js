import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withFallback, modelChain } from '../src/ai/gemini.js';

const fail = (status) => Object.assign(new Error(`err ${status}`), { status });

test('busy or missing models fall through to the next one', async () => {
  const tried = [];
  const out = await withFallback(async (m) => {
    tried.push(m);
    if (m === 'a') throw fail(503);
    if (m === 'b') throw fail(429);
    return `ok:${m}`;
  }, ['a', 'b', 'c', 'd']);
  assert.equal(out, 'ok:c');
  assert.deepEqual(tried, ['a', 'b', 'c']);
});

test('a real error (bad key, bad request) stops at once', async () => {
  const tried = [];
  await assert.rejects(withFallback(async (m) => { tried.push(m); throw fail(400); }, ['a', 'b']), /err 400/);
  assert.deepEqual(tried, ['a']);
});

test('when every model is busy the last error is reported', async () => {
  await assert.rejects(withFallback(async () => { throw fail(503); }, ['a', 'b']), (e) => e.status === 503);
});

test('GEMINI_MODEL goes first, without duplicates', () => {
  process.env.GEMINI_MODEL = 'gemini-2.5-flash';
  const chain = modelChain();
  assert.equal(chain[0], 'gemini-2.5-flash');
  assert.equal(chain.filter((m) => m === 'gemini-2.5-flash').length, 1);
  delete process.env.GEMINI_MODEL;
});

test('a model that answered 404 is skipped next time, and a busy error wins over "not found"', async () => {
  const { resetModelState } = await import('../src/ai/gemini.js');
  resetModelState();
  const tried = [];
  await assert.rejects(withFallback(async (m) => { tried.push(m); throw fail(m === 'x' ? 503 : 404); }, ['x', 'gone']), (e) => e.status === 503);
  tried.length = 0;
  const out = await withFallback(async (m) => { tried.push(m); return m; }, ['gone', 'x']);
  assert.equal(out, 'x');
  assert.deepEqual(tried, ['x']);
  resetModelState();
});

test('models not offered to the key are skipped before anyone asks', async () => {
  const { discoverModels, resetModelState } = await import('../src/ai/gemini.js');
  resetModelState();
  process.env.GEMINI_API_KEY = 'test';
  process.env.GEMINI_MODELS = 'gemini-flash-latest,gemini-9-flash-old,gemini-2.5-flash';
  const names = await discoverModels(async () => [{ name: 'models/gemini-2.5-flash' }, { name: 'models/gemini-3-flash' }]);
  assert.ok(names.includes('gemini-3-flash'));
  const tried = [];
  await withFallback(async (m) => { tried.push(m); if (m !== 'gemini-2.5-flash') throw fail(503); return m; });
  assert.deepEqual(tried, ['gemini-flash-latest', 'gemini-2.5-flash']); // the unlisted versioned model is skipped, the alias is kept
  delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_MODELS;
  resetModelState();
});
