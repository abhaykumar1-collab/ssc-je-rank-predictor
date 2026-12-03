'use strict';
// Starts the app on PORT with a throwaway database filled with simulated students,
// for local UI checks. Not used in production.
const path = require('path');
const fs = require('fs');
const os = require('os');
const { createApp } = require('../server');
const E = require('../lib/engine');
const { makeSheet } = require('./make-fixture');

const sheets = new Map();
const dbFile = path.join(os.tmpdir(), 'rp-seed-' + Date.now() + '.db');
const app = createApp({ dbFile, adminPassword: 'demo-admin', rateLimit: 1e9, fetchSheet: async u => { if (!sheets.has(u)) throw new Error('404'); return sheets.get(u); } });
const port = +process.env.PORT || 8099;
app.server.listen(port, async () => {
  const base = 'http://127.0.0.1:' + port;
  const times = ['9:00 AM - 11:00 AM', '12:30 PM - 2:30 PM', '4:00 PM - 6:00 PM'];
  for (let i = 0; i < 900; i++) {
    const branch = E.EXAM.branches[i % 3], category = E.EXAM.categories[[0, 0, 0, 2, 2, 1, 3, 4][i % 8]];
    const shift = 1 + (Math.floor(i / 3) % 3), day = 21 + (i % 2);
    const url = 'https://ssc.digialm.com/per/g27/pub/' + i + '.html';
    sheets.set(url, makeSheet({ seed: 7000 + i, branch, roll: String(2201100000 + i), name: 'SIM STUDENT ' + i, date: day + '/12/2026', time: times[shift - 1], pAttempt: 0.55 + (i % 9) / 20, pRight: 0.35 + ((i * 13) % 11) / 20, qidOffset: day * 1000 + shift * 100 }).html);
    const horizontal = E.EXAM.horizontals[i % 10 < 6 ? 0 : (i % 10) - 5];
    await fetch(base + '/api/predict', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category, horizontal, branch, url, consent: true, contact: '9' + String(810000000 + i) }) });
  }
  for (let i = 0; i < 40; i++) await fetch(base + '/');
  const demo = 'https://ssc.digialm.com/per/g27/pub/demo-student.html';
  sheets.set(demo, makeSheet({ seed: 4242, branch: 'Civil', roll: '2201004217', name: 'SAMPLE STUDENT', date: '21/12/2026', time: '9:00 AM - 11:00 AM', pAttempt: 0.86, pRight: 0.8, qidOffset: 21100 }).html);
  fs.writeFileSync(path.join(os.tmpdir(), 'rp-demo-url.txt'), demo);
  const lr = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'demo-admin' }) });
  const ck = lr.headers.get('set-cookie').split(';')[0];
  await fetch(base + '/api/admin/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: ck }, body: JSON.stringify({ totals: { Civil: 11593, Electrical: 2400, Mechanical: 1600 }, cutoffs: { Civil: { General: 180, EWS: 165, OBC: 172, SC: 150, ST: 140, OH: 120, HH: 90, VH: 90, ExS: 110 } } }) });
  console.log('seeded; listening on ' + base);
});
