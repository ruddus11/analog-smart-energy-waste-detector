'use strict';
// POST /api/telegram-alert
// Reads TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID from Vercel environment variables only.
// Never echoes them in responses or logs.

const MAX_ON_MINUTES = 7 * 24 * 60;
const MESSAGE = '컴퓨터가 오랫동안 켜져 있어서 에너지를 낭비하고 있습니다.\nThe computer has been on for a long time and is wasting energy.';

// Validate the non-secret fields the dashboard sends; returns a message or null.
function buildMessage(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { sentAt, pc1, ldr, outsideClass, onMinutes } = body;
  if (!Number.isFinite(sentAt) || sentAt < 0 || sentAt > 8.64e15) return null;
  if (pc1 !== 'ON' || outsideClass !== true) return null;
  if (ldr !== null && !(Number.isFinite(ldr) && ldr >= 0 && ldr <= 100000)) return null;
  if (onMinutes !== undefined && onMinutes !== null) {
    if (!Number.isFinite(onMinutes) || onMinutes < 0 || onMinutes > MAX_ON_MINUTES) return null;
  }
  return MESSAGE;
}

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function handler(req, res, deps = {}) {
  try {
    const env = deps.env || process.env;
    const doFetch = deps.fetch || globalThis.fetch;
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return send(res, 405, { ok: false, reason: 'method_not_allowed' });
    }
    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch { body = null; }
    }
    const text = buildMessage(body);
    if (!text) return send(res, 400, { ok: false, reason: 'bad_request' });

    const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = String(env.TELEGRAM_CHAT_ID || '').trim();
    if (!token || !chatId) return send(res, 503, { ok: false, reason: 'not_configured' });

    let tgRes;
    try {
      tgRes = await doFetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
    } catch {
      return send(res, 502, { ok: false, reason: 'telegram_unreachable' });
    }
    if (!tgRes || !tgRes.ok) return send(res, 502, { ok: false, reason: 'telegram_error', status: tgRes ? tgRes.status : 0 });
    return send(res, 200, { ok: true });
  } catch {
    return send(res, 500, { ok: false, reason: 'internal_error' });
  }
}

module.exports = handler;
module.exports.buildMessage = buildMessage;
