'use strict';
// End-to-end test: real HTTP server, in-memory database, synthetic response sheets.
const assert = require('assert');
const http = require('http');
const { createApp, defaultFetchSheet } = require('../lib/app');
const { createPool } = require('./pgwire');
const E = require('../lib/engine');
const { makeSheet } = require('./make-fixture');

async function suite(label, storeOpts) {
  console.log('\n# ' + label);
  const sheets = new Map(); // url -> html
  const app = await createApp({ ...storeOpts, serveStatic: true, adminPassword: 'test-pass-123', rateLimit: 100000, fetchSheet: async url => {
    if (!sheets.has(url)) throw new Error('404'); return sheets.get(url);
  } });
  const server = http.createServer(app.handle);
  await new Promise(r => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const j = async (path, opt = {}) => {
    const r = await fetch(base + path, opt);
    const text = await r.text();
    let body; try { body = JSON.parse(text); } catch (e) { body = text; }
    return { status: r.status, body, headers: r.headers };
  };
  const post = (path, body, cookie) => j(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
  let n = 0; const ok = name => { n++; console.log('ok -', name); };

  // visits (the page calls POST /api/visit on load)
  const page = await j('/');
  assert.equal(page.status, 200); assert.ok(String(page.body).includes('Rank Predictor'));
  const v1 = await post('/api/visit', {});
  const vc = v1.headers.get('set-cookie').split(';')[0];
  await post('/api/visit', {}, vc); await post('/api/visit', {}, vc); await post('/api/visit', {});
  // Vercel rewrite form: /api/index?__p=config
  const viaRewrite = await j('/api/index?__p=config');
  assert.equal(viaRewrite.status, 200); assert.ok(viaRewrite.body.branches);
  const health = await j('/api/health'); assert.equal(health.body.db, storeOpts.pool ? 'pg' : 'sqlite');
  ok('landing page served, visits counted, Vercel rewrite path understood');

  const cfg = (await j('/api/config')).body;
  assert.deepEqual(cfg.branches, ['Civil', 'Electrical', 'Mechanical', 'ECE', 'CS/IT']);
  assert.deepEqual(cfg.categories, ['General', 'EWS', 'OBC', 'SC', 'ST']);
  ok('config');

  // validation errors
  const base0 = { category: 'General', branch: 'Civil', horizontal: 'None', contact: '9876543210', consent: true };
  let r = await post('/api/predict', { ...base0, url: 'https://example.com/x' });
  assert.equal(r.status, 400); assert.equal(r.body.error, 'BAD_URL');
  r = await post('/api/predict', { ...base0, url: 'https://ssc.digialm.com/a.html', contact: '12345' });
  assert.equal(r.body.error, 'BAD_CONTACT');
  r = await post('/api/predict', { ...base0, category: 'X', url: 'https://ssc.digialm.com/a.html' });
  assert.equal(r.body.error, 'BAD_FIELDS');
  r = await post('/api/predict', { ...base0, horizontal: 'XX', url: 'https://ssc.digialm.com/a.html' });
  assert.equal(r.body.error, 'BAD_FIELDS');
  r = await post('/api/predict', { ...base0, consent: false, url: 'https://ssc.digialm.com/a.html' });
  assert.equal(r.body.error, 'NO_CONSENT');
  r = await post('/api/predict', { ...base0, url: 'https://ssc.digialm.com/missing.html' });
  assert.equal(r.status, 502); assert.equal(r.body.error, 'FETCH_FAILED');
  sheets.set('https://ssc.digialm.com/notsheet.html', '<html><body>Hello</body></html>');
  r = await post('/api/predict', { ...base0, url: 'https://ssc.digialm.com/notsheet.html' });
  assert.equal(r.body.error, 'NO_QUESTIONS');
  sheets.set('https://ssc.digialm.com/elec.html', makeSheet({ seed: 99, branch: 'Electrical', roll: '2200000099' }).html);
  r = await post('/api/predict', { ...base0, url: 'https://ssc.digialm.com/elec.html' });
  assert.equal(r.body.error, 'BRANCH_MISMATCH'); assert.ok(r.body.message.includes('Electrical'));
  sheets.set('https://ssc.digialm.com/nokey.html', makeSheet({ seed: 98, withKey: false, roll: '2200000098' }).html);
  r = await post('/api/predict', { ...base0, url: 'https://ssc.digialm.com/nokey.html' });
  assert.equal(r.body.error, 'NO_ANSWER_KEY');
  sheets.set('https://ssc.digialm.com/nostream.html', makeSheet({ seed: 97, branch: 'Civil', roll: '2200000097' }).html.replace(/Civil/g, 'Paper').replace(/General Engineering \(Civil &amp; Structural\)/, 'Part A'));
  r = await post('/api/predict', { ...base0, branch: '', url: 'https://ssc.digialm.com/nostream.html' });
  assert.equal(r.body.error, 'NO_STREAM', JSON.stringify(r.body));
  ok('validation and friendly errors');

  // 450 students across branches, categories, dates, shifts
  const students = [];
  const dates = [['21/12/2026', '2026-12-21'], ['22/12/2026', '2026-12-22']];
  const times = ['9:00 AM - 11:00 AM', '12:30 PM - 2:30 PM', '4:00 PM - 6:00 PM'];
  for (let i = 0; i < 450; i++) {
    const branch = E.EXAM.branches[i % 3];
    const category = E.EXAM.categories[(i * 7) % 5];
    const horizontal = E.EXAM.horizontals[i % 8 < 4 ? 0 : (i % 8) - 3];
    const d = dates[i % 2], shift = 1 + (Math.floor(i / 2) % 3);
    const roll = String(2201000000 + i);
    const f = makeSheet({ seed: 1000 + i, branch, roll, name: 'STUDENT ' + i, date: d[0], time: times[shift - 1], pAttempt: 0.5 + (i % 5) / 10, pRight: 0.4 + (i % 6) / 10, qidOffset: (i % 2) * 1000 + shift * 100 });
    const url = 'https://ssc.digialm.com//per/g27/pub/' + i + '/touchstone/AssessmentQPHTMLMode1/r' + i + '.html';
    sheets.set(url, f.html);
    // a third leave the stream on auto-detect; date and shift always come from the sheet
    const res = await post('/api/predict', { category, horizontal, branch: i % 3 === 0 ? '' : branch, url, consent: true, contact: '9' + String(800000000 + i).padStart(9, '0') });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.performance.total.marks, f.expected.marks);
    assert.equal(res.body.exam.examDate, d[1]);
    assert.equal(res.body.exam.shift, shift);
    assert.equal(res.body.exam.branch, branch);
    students.push({ i, branch, category, horizontal, date: d[1], shift, marks: f.expected.marks, token: res.body.token, url, roll, contact: '9' + String(800000000 + i).padStart(9, '0') });
  }
  ok('450 submissions scored exactly; stream auto-detected; date and shift read from the sheet');

  // ranks for every student vs an independent calculation
  for (const s of students.filter((x, k) => k % 9 === 0)) {
    const res = (await j('/api/result/' + s.token)).body;
    const same = students.filter(x => x.branch === s.branch);
    const cat = same.filter(x => x.category === s.category);
    const sh = same.filter(x => x.date === s.date && x.shift === s.shift);
    assert.equal(res.ranks.overall.rank, same.filter(x => x.marks > s.marks).length + 1);
    assert.equal(res.ranks.overall.of, same.length);
    assert.equal(res.ranks.category.rank, cat.filter(x => x.marks > s.marks).length + 1);
    assert.equal(res.ranks.category.of, cat.length);
    assert.equal(res.ranks.shift.rank, sh.filter(x => x.marks > s.marks).length + 1);
    assert.equal(res.ranks.shift.of, sh.length);
    if (s.horizontal !== 'None') {
      const hz = same.filter(x => x.horizontal === s.horizontal);
      assert.equal(res.ranks.horizontal.rank, hz.filter(x => x.marks > s.marks).length + 1);
      assert.equal(res.ranks.horizontal.of, hz.length);
    } else assert.equal(res.ranks.horizontal, null);
    assert.equal(res.projection, null); // no totals set yet
    assert.ok(['above_min', 'below_min'].includes(res.qualifying.status));
    const avg = same.reduce((a, x) => a + x.marks, 0) / same.length;
    assert.ok(Math.abs(res.ranks.overall.average - avg) < 0.01);
    assert.ok(/^X+\d{4}$/.test(res.exam.roll));
  }
  ok('overall (stream), category, shift and horizontal ranks match independent calculation');

  // resubmission by the same roll number updates instead of duplicating
  const s0 = students[0];
  r = await post('/api/predict', { category: 'OBC', horizontal: 'None', branch: s0.branch, url: s0.url, contact: '9999999999', consent: true });
  assert.equal(r.body.token, s0.token); assert.equal(r.body.exam.category, 'OBC');
  s0.category = 'OBC';
  ok('same roll number re-submitted: record updated, not duplicated');

  // the saved-page upload is not accepted: the answer key URL is mandatory
  const fu = makeSheet({ seed: 5000, branch: 'Mechanical', roll: '2209990001' });
  r = await post('/api/predict', { category: 'SC', horizontal: 'None', branch: '', html: fu.html, contact: '9123456780', consent: true });
  assert.equal(r.status, 400); assert.equal(r.body.error, 'BAD_URL');
  ok('answer key URL is mandatory (no file upload)');

  // admin auth
  r = await j('/api/admin/stats'); assert.equal(r.status, 401);
  r = await post('/api/admin/login', { password: 'nope' }); assert.equal(r.status, 401);
  r = await post('/api/admin/login', { password: 'test-pass-123' }); assert.equal(r.status, 200);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const aj = (path, opt = {}) => j(path, { ...opt, headers: { ...(opt.headers || {}), Cookie: cookie } });
  ok('admin login required and works');

  const st = (await aj('/api/admin/stats')).body;
  assert.equal(st.visitors.views, 4); assert.equal(st.visitors.unique_visitors, 2);
  assert.equal(st.students.n, 450);
  assert.equal(st.uploads.ok, 451); // 450 + resubmission
  assert.equal(st.uploads.failed, 11);
  assert.equal(st.byHorizontal.reduce((a, b) => a + b.n, 0), 450);
  assert.equal(st.byBranch.find(b => b.branch === 'Civil').n, 150);
  assert.equal(st.byCategory.reduce((a, b) => a + b.n, 0), 450);
  assert.equal(st.byDateShift.reduce((a, b) => a + b.n, 0), 450);
  assert.equal(st.top.length, 25);
  assert.ok(st.top[0].marks >= st.top[24].marks && st.top[0].contact);
  const stC = (await aj('/api/admin/stats?branch=Civil')).body;
  assert.equal(stC.distribution.reduce((a, b) => a + b.n, 0), 150);
  const civil = students.filter(x => x.branch === 'Civil');
  const row100 = stC.rankAtMarks.find(x => x.marks === 100);
  assert.equal(row100.overall, civil.filter(x => x.marks > 100).length + 1);
  assert.equal(row100.OBC, civil.filter(x => x.category === 'OBC' && x.marks > 100).length + 1);
  ok('admin stats: visitors, uploads, branch/category/date-shift participation, rank distribution');

  const list = (await aj('/api/admin/submissions?branch=Electrical&limit=200')).body;
  assert.equal(list.total, 150); assert.equal(list.rows.length, 150);
  assert.equal(list.rows[0].overall_rank, 1);
  const found = (await aj('/api/admin/submissions?q=STUDENT%2042')).body;
  assert.ok(found.rows.some(x => x.name === 'STUDENT 42'));
  const csv = await aj('/api/admin/export.csv');
  assert.ok(String(csv.body).includes('Phone,') && !String(csv.body).includes('WhatsApp') && String(csv.body).includes('Horizontal Rank') && String(csv.body).split('\r\n').length === 451);
  ok('admin student list, search and CSV export with contact details');

  // answer-key override: change key of one Civil question → affected students re-scored
  const q = (await aj('/api/admin/questions?branch=Civil&date=2026-12-21&shift=1')).body.questions;
  assert.ok(q.length >= 100);
  const target = q[0];
  const before = (await j('/api/result/' + civil.find(x => x.date === '2026-12-21' && x.shift === 1).token)).body;
  r = await aj('/api/admin/overrides', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ qid: target.qid, type: 'bonus', note: 'test' }) });
  assert.equal(r.status, 200); assert.equal(r.body.rescored, 450);
  const after = (await j('/api/result/' + before.token)).body;
  assert.ok(after.performance.total.marks >= before.performance.total.marks);
  const sec = after.performance.sections[0];
  assert.equal(sec.bonus, 1);
  r = await aj('/api/admin/overrides/' + target.qid, { method: 'DELETE' });
  const restored = (await j('/api/result/' + before.token)).body;
  assert.equal(restored.performance.total.marks, before.performance.total.marks);
  ok('answer-key override re-scores everyone and can be undone');

  // settings: totals and expected cut-offs drive the projected rank range and qualifying status
  r = await aj('/api/admin/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ totals: { Civil: 11593, Electrical: '', Mechanical: 2100 }, cutoffs: { Civil: { General: 120, OBC: 110, OH: 80 }, Electrical: {}, Mechanical: {} } }) });
  assert.equal(r.body.settings.totals.Civil, 11593); assert.equal(r.body.settings.totals.Electrical, null);
  const cs = students.find(x => x.branch === 'Civil' && x.category === 'General' && x.horizontal === 'None');
  const cr = (await j('/api/result/' + cs.token)).body;
  assert.ok(cr.projection && cr.projection.total === 11593 && cr.projection.low <= cr.projection.point && cr.projection.point <= cr.projection.high);
  const civ = students.filter(x => x.branch === 'Civil');
  const frac = civ.filter(x => x.marks > cs.marks).length / civ.length;
  assert.equal(cr.projection.point, Math.max(1, Math.round(11593 * frac + 1)));
  assert.equal(cr.qualifying.cutoff, 120);
  const want = cs.marks < 90 ? 'below_min' : cs.marks >= 130 ? 'likely' : cs.marks >= 110 ? 'borderline' : 'below_cutoff';
  assert.equal(cr.qualifying.status, want);
  const ch = students.find(x => x.branch === 'Civil' && x.horizontal === 'OH');
  const chr = (await j('/api/result/' + ch.token)).body;
  assert.equal(chr.qualifying.group, 'OH'); assert.equal(chr.qualifying.cutoff, 80); assert.equal(chr.qualifying.minimum, 60);
  const er = (await j('/api/result/' + students.find(x => x.branch === 'Electrical').token)).body;
  assert.equal(er.projection, null);
  ok('admin totals and expected cut-offs: projected rank range and qualifying status');

  // expected department in the result, and admin changes to department vacancies / cut-offs
  assert.ok(cr.departments && cr.departments.rows.length === 9 && cr.departments.summary.vacTotal === 867);
  assert.ok(cr.departments.summary.overallRange); // totals set for Civil
  const cpwd = cr.departments.rows.find(x => x.id === 'CPWD-C');
  assert.equal(cpwd.cutoff, 246); assert.equal(cpwd.cutoffSource, '2025');
  r = await aj('/api/admin/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deptOverrides: { 'CPWD-C': { cut: { UR: 100 }, vac: { UR: 150, OBC: '' } }, 'NOPE': { cut: { UR: 1 } } } }) });
  assert.deepEqual(r.body.settings.deptOverrides, { 'CPWD-C': { vac: { UR: 150 }, cut: { UR: 100 } } });
  const cr2 = (await j('/api/result/' + cs.token)).body.departments.rows.find(x => x.id === 'CPWD-C');
  assert.equal(cr2.cutoff, 100); assert.equal(cr2.cutoffSource, 'expected'); assert.equal(cr2.vacCat, 150);
  ok('expected department shown in results; admin can change department vacancies and cut-offs');

  // ---------- SSC 2026 cbexams sheets ----------
  const { makeCbexams } = require('./make-cbexams');
  const cbUrl = n => 'https://sscexams.cbexams.com/JEPaper22026xyzchallengeDec21/ViewCandResponse.aspx?enckey=K' + n;
  const cbStudents = [];
  for (let i = 0; i < 40; i++) {
    const branch = ['ECE', 'CS/IT'][i % 2];
    const f = makeCbexams({ seed: 900 + i, branch, roll: String(426100000000 + i), name: 'CB STUDENT ' + i, date: '21 Dec 2026', time: ['09:00 AM (Shift-1)', '05:00 PM (Shift-3)'][i % 2 === 0 ? 0 : 1], variant: ['inlineNamed', 'cssClasses', 'bgcolorHex', 'externalCss', 'nestedRgb'][i % 5], pAttempt: 0.6 + (i % 4) / 10, pRight: 0.4 + (i % 5) / 10 });
    sheets.set(cbUrl(i), f.html);
    const res = await post('/api/predict', { category: E.EXAM.categories[i % 5], horizontal: 'None', branch: i % 4 === 0 ? branch : '', url: cbUrl(i), contact: '97' + String(10000000 + i), consent: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.exam.branch, branch); assert.equal(res.body.performance.total.marks, f.expected.marks);
    assert.equal(res.body.exam.examDate, '2026-12-21'); assert.equal(res.body.exam.shift, i % 2 === 0 ? 1 : 3);
    cbStudents.push({ branch, marks: f.expected.marks, token: res.body.token });
  }
  const ece = cbStudents.filter(x => x.branch === 'ECE');
  const r1 = (await j('/api/result/' + ece[3].token)).body;
  assert.equal(r1.ranks.overall.of, ece.length);
  assert.equal(r1.ranks.overall.rank, ece.filter(x => x.marks > ece[3].marks).length + 1);
  ok('SSC 2026 (cbexams) sheets: ECE and CS/IT scored exactly and ranked within their stream');

  sheets.set(cbUrl('p1'), makeCbexams({ paper1: true, branch: 'CS/IT', roll: '426199999990' }).html);
  r = await post('/api/predict', { ...base0, branch: '', url: cbUrl('p1') }); assert.equal(r.body.error, 'WRONG_PAPER');
  sheets.set(cbUrl('ph'), makeCbexams({ branch: 'Physics', roll: '426199999991' }).html);
  r = await post('/api/predict', { ...base0, branch: '', url: cbUrl('ph') }); assert.equal(r.body.error, 'UNSUPPORTED_STREAM'); assert.ok(r.body.message.includes('Physics'));
  sheets.set(cbUrl('nm'), makeCbexams({ variant: 'externalCss', roll: '426199999992' }).html.replace(/<div class="legend">[\s\S]*?<\/div>/, ''));
  r = await post('/api/predict', { ...base0, branch: '', url: cbUrl('nm') }); assert.equal(r.body.error, 'UNREADABLE');
  sheets.set(cbUrl('mm'), makeCbexams({ branch: 'CS/IT', roll: '426199999993' }).html);
  r = await post('/api/predict', { ...base0, branch: 'ECE', url: cbUrl('mm') }); assert.equal(r.body.error, 'BRANCH_MISMATCH'); assert.ok(r.body.message.includes('CS/IT'));
  ok('Paper 1 sheet, Physics stream, unreadable colours and wrong stream give clear messages');

  // backup upload: refused while off, accepted once the admin switches it on
  const up = makeCbexams({ seed: 4242, branch: 'CS/IT', roll: '426188888888' });
  r = await post('/api/predict', { ...base0, branch: '', html: up.html }); assert.equal(r.body.error, 'BAD_URL');
  assert.equal((await j('/api/config')).body.acceptUploads, false);
  await aj('/api/admin/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acceptUploads: true }) });
  assert.equal((await j('/api/config')).body.acceptUploads, true);
  r = await post('/api/predict', { ...base0, branch: '', html: up.html }); assert.equal(r.status, 200); assert.equal(r.body.performance.total.marks, up.expected.marks);
  await aj('/api/admin/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acceptUploads: false }) });
  ok('saved-page upload backup only works when the admin switches it on');

  // answer-key correction by option number for a cbexams question
  const qsCb = (await aj('/api/admin/questions?branch=CS%2FIT&date=2026-12-21&shift=3')).body.questions;
  assert.ok(qsCb.length === 100 && qsCb[0].qid.startsWith('cbx|CSIT|2026-12-21|3|') && qsCb[0].no === 1);
  const before2 = (await j('/api/result/' + cbStudents[1].token)).body.performance.total.marks;
  r = await aj('/api/admin/overrides', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ qid: qsCb[0].qid, type: 'bonus' }) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const after2 = (await j('/api/result/' + cbStudents[1].token)).body.performance.total.marks;
  assert.ok(after2 >= before2);
  r = await aj('/api/admin/overrides', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ qid: qsCb[1].qid, type: 'key', optionIds: '2' }) });
  assert.deepEqual(r.body.overrides[qsCb[1].qid].optionIds, ['#2']);
  r = await aj('/api/admin/overrides', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ qid: qsCb[1].qid, type: 'key', optionIds: '7' }) });
  assert.equal(r.status, 400);
  for (const qq of [qsCb[0].qid, qsCb[1].qid]) { r = await aj('/api/admin/overrides/' + encodeURIComponent(qq), { method: 'DELETE' }); assert.equal(r.status, 200); }
  assert.equal((await j('/api/result/' + cbStudents[1].token)).body.performance.total.marks, before2);
  ok('answer-key corrections by stream/date/shift/question number re-score cbexams sheets');

  // multi-part fetching with a session cookie (simulated SSC server)
  const realFetch = global.fetch;
  const p1sheet = makeCbexams({ paper1: true, branch: 'Civil' }).html;
  const cut = (h, from, to) => { const a = h.indexOf(from), b = to ? h.indexOf(to) : h.length; return h.slice(0, h.indexOf('<div class="card">')) + h.slice(a, b); };
  const pagesHtml = {
    'ViewCandResponse.aspx': cut(p1sheet, '<div class="part-head"><h3 style="text-align:center">PART-A', '<div class="part-head"><h3 style="text-align:center">PART-B'),
    'ViewCandResponse2.aspx': cut(p1sheet, '<div class="part-head"><h3 style="text-align:center">PART-B', '<div class="part-head"><h3 style="text-align:center">PART-C'),
    'ViewCandResponse3.aspx': cut(p1sheet, '<div class="part-head"><h3 style="text-align:center">PART-C', null)
  };
  const seenCookies = [];
  global.fetch = async (url, o) => {
    const u = new URL(url); const name = u.pathname.split('/').pop();
    seenCookies.push(o.headers.Cookie || '');
    const body = pagesHtml[name];
    return new Response(body || 'nf', { status: body ? 200 : 404, headers: { 'Content-Type': 'text/html', 'Set-Cookie': 'ASP.NET_SessionId=abc123; path=/; HttpOnly' } });
  };
  try {
    const whole = await defaultFetchSheet('https://sscexams.cbexams.com/JE1/ViewCandResponse2.aspx?EncKey=TESTKEY');
    const parsed = E.parseResponseSheet(whole);
    assert.equal(parsed.questions.length, 200); assert.equal(parsed.sections.length, 3);
    assert.ok(seenCookies.slice(1).every(c => c.includes('ASP.NET_SessionId=abc123')));
  } finally { global.fetch = realFetch; }
  ok('cbexams sheet split over part pages is fetched whole, keeping the session cookie');

  // SSRF guard
  await assert.rejects(defaultFetchSheet('http://127.0.0.1:1/x'));
  ok('server only fetches digialm hosts');

  server.close();
  await app.store.close();
  console.log(n + ' server tests passed (' + label + ')');
}

(async () => {
  await suite('SQLite', { dbFile: ':memory:', databaseUrl: '' });
  if (process.env.TEST_PG_PORT) {
    const pool = createPool({ host: '127.0.0.1', port: +process.env.TEST_PG_PORT, user: process.env.TEST_PG_USER || 'rp', database: process.env.TEST_PG_DB || 'rptest' });
    for (const t of ['submissions', 'uploads', 'visits', 'settings', 'overrides']) await pool.query('DROP TABLE IF EXISTS ' + t);
    await suite('PostgreSQL', { pool });
  } else console.log('\n(PostgreSQL suite skipped: set TEST_PG_PORT to run it)');
})().catch(e => { console.error(e); process.exit(1); });
