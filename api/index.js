'use strict';
// Vercel serverless entry: every /api/* request is rewritten here (see vercel.json).
const { createApp } = require('../lib/app');
const E = require('../lib/engine');

let appPromise = null;
function getApp() {
  if (!appPromise) appPromise = createApp().catch(e => { appPromise = null; throw e; });
  return appPromise;
}

function sendJson(res, code, body) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

// Original path of the request: /api/config, /api/predict, ...
function apiPath(req) {
  const u = new URL(req.url, 'http://x');
  return u.pathname === '/api/index' && u.searchParams.has('__p') ? '/api/' + u.searchParams.get('__p') : u.pathname;
}

module.exports = async (req, res) => {
  let app;
  try { app = await getApp(); }
  catch (e) {
    console.error('Startup failed:', e);
    const p = apiPath(req);
    const noDb = e && e.code === 'NO_DATABASE';
    // The form's settings do not need the database: answer them anyway so the page loads.
    if (req.method === 'GET' && p === '/api/config') {
      return sendJson(res, 200, {
        examTitle: 'SSC JE 2026 Paper 2', branches: E.EXAM.branches, categories: E.EXAM.categories, categoryLabels: E.EXAM.categoryLabels,
        horizontals: E.EXAM.horizontals, horizontalLabels: E.EXAM.horizontalLabels, shifts: E.EXAM.shifts,
        shiftStarts: { 1: '09:00', 2: '12:30', 3: '16:00' }, marking: E.EXAM.marking, degraded: true
      });
    }
    if (p === '/api/visit') return sendJson(res, 200, { ok: false });
    return sendJson(res, 503, {
      error: noDb ? 'NO_DATABASE' : 'STARTUP',
      message: noDb
        ? 'Database not connected. In Vercel, open Storage, create a Postgres (Neon) database, connect it to this project and redeploy.'
        : 'The server could not connect to the database: ' + (e && e.message ? e.message : 'unknown error') + '. Check DATABASE_URL / POSTGRES_URL in Vercel environment variables.',
      ...(p === '/api/health' ? { ok: false, db: null, adminPasswordSet: !!process.env.ADMIN_PASSWORD } : {})
    });
  }
  return app.handle(req, res);
};
