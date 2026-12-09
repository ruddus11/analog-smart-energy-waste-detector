'use strict';
// GET /api/telegram-status
// Status only: reports whether TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set.
// Never calls Telegram and never echoes the values.

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function handler(req, res, deps = {}) {
  try {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return send(res, 405, { ok: false, reason: 'method_not_allowed' });
    }
    const env = deps.env || process.env;
    const configured = String(env.TELEGRAM_BOT_TOKEN || '').trim() !== '' && String(env.TELEGRAM_CHAT_ID || '').trim() !== '';
    return send(res, 200, { ok: true, configured });
  } catch {
    return send(res, 500, { ok: false, reason: 'internal_error' });
  }
}

module.exports = handler;
