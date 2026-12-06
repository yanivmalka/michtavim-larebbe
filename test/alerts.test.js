import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportError, resetAlerts } from '../src/alerts.js';
import { listVolumes } from '../src/igrot/chabadlibrary.js';
import { userMessage } from '../src/errors.js';

const quiet = () => { const orig = console.error; console.error = () => {}; return () => { console.error = orig; }; };
const req = { method: 'POST', originalUrl: '/api/letters' };
const e = { status: 500, code: 'INTERNAL', message: 'אירעה שגיאה. נסו שוב בעוד רגע.' };

test('no mail without RESEND_API_KEY / ALERT_EMAIL', async () => {
  resetAlerts(); const restore = quiet();
  let called = false;
  const sent = await reportError(new Error('x'), e, req, { env: {}, fetchFn: async () => { called = true; } });
  restore();
  assert.equal(sent, false); assert.equal(called, false);
});

test('mails the owner once per code within the quiet window, without API keys in the body', async () => {
  resetAlerts(); const restore = quiet();
  const calls = [];
  const fetchFn = async (url, opts) => { calls.push({ url, body: JSON.parse(opts.body), auth: opts.headers.Authorization }); return { ok: true }; };
  const env = { RESEND_API_KEY: 're_test', ALERT_EMAIL: 'me@example.com' };
  const err = new Error('fetch failed AIzaSyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  assert.equal(await reportError(err, e, req, { env, fetchFn, now: 1e12 }), true);
  assert.equal(await reportError(err, e, req, { env, fetchFn, now: 1e12 + 60e3 }), false); // 1 min later: quiet
  assert.equal(await reportError(err, e, req, { env, fetchFn, now: 1e12 + 11 * 60e3 }), true); // 11 min later
  restore();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].auth, 'Bearer re_test');
  assert.deepEqual(calls[0].body.to, ['me@example.com']);
  assert.match(calls[0].body.subject, /INTERNAL/);
  assert.match(calls[0].body.html, /\/api\/letters/);
  assert.doesNotMatch(calls[0].body.html, /AIza/);
});

test('a failing mail service does not throw', async () => {
  resetAlerts(); const restore = quiet();
  const sent = await reportError(new Error('x'), e, req, {
    env: { RESEND_API_KEY: 'k', ALERT_EMAIL: 'a@b.c' }, fetchFn: async () => { throw new Error('down'); },
  });
  restore();
  assert.equal(sent, false);
});

test('library: a dropped connection is retried, then succeeds', async () => {
  let n = 0;
  const fetchFn = async () => {
    if (++n < 3) throw new TypeError('fetch failed');
    return { ok: true, status: 200, json: async () => ({ content: { type: 'folder', children: [] } }) };
  };
  await listVolumes(fetchFn).catch(() => {}); // shape aside, it must get past the network
  assert.equal(n, 3);
});

test('library: when every try fails the user gets SOURCE_UNAVAILABLE, not the general error', async () => {
  const fetchFn = async () => { throw new TypeError('fetch failed'); };
  const err = await listVolumes(fetchFn).catch((x) => x);
  assert.equal(err.message, 'SOURCE_UNAVAILABLE');
  assert.equal(err.cause.message, 'fetch failed');
  const shown = userMessage(err);
  assert.equal(shown.code, 'SOURCE_UNAVAILABLE');
  assert.match(shown.message, /אינו זמין/);
});
