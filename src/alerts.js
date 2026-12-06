// Server errors → the log, and an e-mail to the owner (Resend API, no extra package).
// Turned on by two environment variables on Render:
//   RESEND_API_KEY – from https://resend.com/api-keys
//   ALERT_EMAIL    – where to send (on Resend's free plan without a verified domain:
//                    the address the Resend account was opened with)
// At most one mail per error code every ALERT_QUIET_MINUTES (default 10), so a bad hour is not a flood.

const sentAt = new Map();

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

/**
 * @param {Error} err the original error
 * @param {{status:number, code:string, message:string}} e what the user was shown (from userMessage)
 * @param {import('express').Request} [req]
 * @param {{ env?: object, fetchFn?: typeof fetch, now?: number }} [opts] for tests
 * @returns {Promise<boolean>} whether a mail was sent
 */
export async function reportError(err, e, req, { env = process.env, fetchFn = fetch, now = Date.now() } = {}) {
  console.error(err);
  const key = env.RESEND_API_KEY;
  const to = env.ALERT_EMAIL;
  if (!key || !to) return false;

  const quietMs = Number(env.ALERT_QUIET_MINUTES || 10) * 60e3;
  const code = e?.code || 'INTERNAL';
  if (now - (sentAt.get(code) || 0) < quietMs) return false;
  sentAt.set(code, now);

  const when = new Date(now).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' });
  const route = req ? `${req.method} ${req.originalUrl || req.url}` : '';
  const stack = String(err?.stack || err?.message || err).replace(/AIza[\w-]{20,}/g, '…').replace(/sk-ant-[\w-]+/g, '…').slice(0, 4000);
  const cause = err?.cause ? String(err.cause?.stack || err.cause?.message || err.cause).slice(0, 1500) : '';
  const html = `<div dir="rtl" style="font-family:Arial,sans-serif">
<h2>שגיאה בשרת מכתבים לרבי</h2>
<p><b>זמן:</b> ${escapeHtml(when)}<br><b>נתיב:</b> ${escapeHtml(route)}<br>
<b>קוד:</b> ${escapeHtml(code)} (${e?.status || 500})<br><b>מה המשתמש ראה:</b> ${escapeHtml(e?.message || '')}</p>
<p><b>השגיאה:</b></p><pre dir="ltr" style="background:#f4f4f4;padding:8px;white-space:pre-wrap">${escapeHtml(stack)}</pre>
${cause ? `<p><b>סיבה (cause):</b></p><pre dir="ltr" style="background:#f4f4f4;padding:8px;white-space:pre-wrap">${escapeHtml(cause)}</pre>` : ''}
<p style="color:#777">שגיאות נוספות עם אותו קוד לא יישלחו במשך ${Math.round(quietMs / 60e3)} דקות. הלוג המלא: Render → Logs.</p>
</div>`;

  try {
    const res = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.ALERT_FROM || 'מכתבים לרבי <onboarding@resend.dev>',
        to: to.split(',').map((s) => s.trim()).filter(Boolean),
        subject: `⚠️ שגיאה בשרת: ${code} – ${route}`.slice(0, 150),
        html,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) { console.error('alert mail failed', res.status, await res.text().catch(() => '')); return false; }
    return true;
  } catch (mailErr) {
    console.error('alert mail failed', mailErr);
    return false;
  }
}

/** For tests. */
export function resetAlerts() { sentAt.clear(); }
