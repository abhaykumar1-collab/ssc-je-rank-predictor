'use strict';
/*
 * SSC JE Paper 2 Rank Predictor - application (request handler).
 * Runs as a Vercel serverless function (api/index.js) or as a normal Node server (bin/start.js).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const E = require('./engine');
const store = require('./store');
const { report } = require('./rank');

const MAX_BODY = 4 * 1024 * 1024; // saved-page uploads (backup) can be a few MB
const MAX_SHEET = 15 * 1024 * 1024;
const PUB = path.join(__dirname, '..', 'public');

const ERR = {
  BAD_URL: 'Please paste the answer key URL exactly as SSC gave it (it starts with https://sscexams.cbexams.com).',
  UNREADABLE: 'We could open your response sheet but could not read the answer marks on it. Please try again later; our team has been alerted.',
  WRONG_PAPER: 'This is a Paper 1 response sheet. This predictor is for SSC JE Paper 2: please paste your Paper 2 answer key URL.',
  UNSUPPORTED_STREAM: 'Your response sheet is for {sheet}. This predictor covers Civil, Electrical, Mechanical, ECE and CS/IT.',
  FETCH_FAILED: 'We could not open your answer key URL. Check that the link opens in your browser, then try again.',
  NO_QUESTIONS: 'This page does not look like an SSC response sheet. Open the link from the SSC answer key notice and copy it again.',
  NO_ANSWER_KEY: 'The answer key is not shown on this response sheet yet, so marks cannot be calculated. Please try again after SSC publishes the answer key.',
  BRANCH_MISMATCH: 'Your response sheet is for {sheet}, but you selected {chosen}. Choose {sheet} or leave Engineering Stream on auto-detect.',
  BAD_FIELDS: 'Please fill in all the details.',
  NO_STREAM: 'We could not detect your engineering stream from the response sheet. Please select it and try again.',
  NO_CONSENT: 'Please tick the consent box to continue.',
  BAD_CONTACT: 'Please enter a valid 10-digit phone number.',
  RATE: 'Too many attempts. Please wait a minute and try again.'
};

async function createApp(opts = {}) {
  const q = await store.open(opts);
  const adminPassword = opts.adminPassword || process.env.ADMIN_PASSWORD || null;
  // Stable across serverless instances: set SESSION_SECRET, otherwise derived from the admin password.
  const secret = process.env.SESSION_SECRET || crypto.createHash('sha256').update('rp-session:' + (adminPassword || '')).digest('hex');
  const fetchSheet = opts.fetchSheet || defaultFetchSheet;
  const trustProxy = opts.trustProxy ?? (process.env.TRUST_PROXY === '1' || !!process.env.VERCEL);
  const serveStatic = opts.serveStatic ?? !process.env.VERCEL;
  const hits = new Map(); // ip -> [timestamps] for rate limiting (per instance)
  const rateMax = opts.rateLimit ?? (+process.env.RATE_LIMIT_PER_MIN || 30);

  // ---------- helpers ----------
  function send(res, code, body, headers = {}) {
    const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
    res.writeHead(code, {
      'Content-Type': isObj ? 'application/json; charset=utf-8' : (headers['Content-Type'] || 'text/plain; charset=utf-8'),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      ...headers
    });
    res.end(isObj ? JSON.stringify(body) : body);
  }
  function ipOf(req) {
    if (trustProxy && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
    return (req.socket && req.socket.remoteAddress) || '';
  }
  function limited(ip, max = rateMax, windowMs = 60000) {
    const now = Date.now();
    const arr = (hits.get(ip) || []).filter(t => now - t < windowMs);
    arr.push(now); hits.set(ip, arr);
    if (hits.size > 50000) hits.clear();
    return arr.length > max;
  }
  async function readBody(req) {
    // Vercel's Node runtime may already have parsed the body
    if (req.body !== undefined && req.body !== null) {
      if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
      const txt = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
      try { return txt ? JSON.parse(txt) : {}; } catch (e) { throw new Error('BAD_JSON'); }
    }
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(new Error('TOO_BIG')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(new Error('BAD_JSON')); } });
      req.on('error', reject);
    });
  }
  function cookies(req) {
    const o = {};
    for (const p of String(req.headers.cookie || '').split(';')) {
      const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
    }
    return o;
  }
  const isHttps = req => req.headers['x-forwarded-proto'] === 'https' || !!(req.socket && req.socket.encrypted);
  function sign(v) { return crypto.createHmac('sha256', secret).update(v).digest('base64url'); }
  function isAdmin(req) {
    if (!adminPassword) return false;
    const c = cookies(req).rp_admin;
    if (!c) return false;
    const [exp, sig] = c.split('.');
    if (!exp || !sig || +exp < Date.now()) return false;
    const good = sign('admin:' + exp);
    return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
  }
  function today() { return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); } // IST calendar day
  const r2 = n => n == null ? null : Math.round(+n * 100) / 100;

  // ---------- core: evaluate one sheet ----------
  async function evaluate(html, input, settings) {
    const parsed = E.parseResponseSheet(html);
    if (parsed.warnings.includes('NO_QUESTIONS')) return { error: 'NO_QUESTIONS' };
    if (parsed.warnings.includes('PAPER1')) return { error: 'WRONG_PAPER' };
    if (parsed.warnings.includes('NO_MARKS')) return { error: 'UNREADABLE' };
    const overrides = await store.getOverrides(q);
    const compact = E.compactResponses(parsed);
    const keyless = parsed.warnings.includes('NO_ANSWER_KEY') && !compact.some(r => r[0] && overrides[r[0]]);
    if (keyless) return { error: 'NO_ANSWER_KEY' };
    const detected = parsed.header.branch;
    if (detected && !E.EXAM.branches.includes(detected)) return { error: 'UNSUPPORTED_STREAM', detail: { sheet: detected } };
    const label = b => E.EXAM.branchLabels[b] || b;
    if (input.branch && detected && detected !== input.branch) return { error: 'BRANCH_MISMATCH', detail: { sheet: label(detected), chosen: label(input.branch) } };
    const branch = input.branch || detected;
    if (!branch) return { error: 'NO_STREAM' };
    const notices = [];
    // Exam date and shift are read from the response sheet.
    const examDate = parsed.header.examDateISO || '';
    const shift = E.shiftFromTime(parsed.header.examTime, settings.shiftStarts) || 0;
    if (!examDate || !shift) notices.push('Exam date or shift could not be read from your response sheet, so shift rank is not shown.');
    const labels = parsed.sections.map(s => s.label);
    const scored = E.score(compact, labels, overrides, settings.marking);
    if (parsed.warnings.includes('PARTIAL_ANSWER_KEY')) notices.push('Some questions have no answer key on the sheet yet; they are not counted.');
    return { parsed, compact, labels, scored, branch, examDate, shift, notices };
  }

  async function upsert(ev, input, meta) {
    const now = Date.now();
    const h = ev.parsed.header;
    const t = ev.scored.total;
    const roll = h.roll ? String(h.roll).trim() : null;
    const existing = roll ? await q.get('SELECT id, token, created_at FROM submissions WHERE roll = ?', [roll]) : null;
    const token = existing ? existing.token : crypto.randomBytes(12).toString('base64url');
    const row = {
      token, roll, name: h.name || null, contact: input.contact, category: input.category, horizontal: input.horizontal, branch: ev.branch,
      exam_date: ev.examDate, shift: ev.shift, exam_time: h.examTime || null, venue: h.venue || null, subject: h.subject || null,
      url: input.url || null, source: meta.source, marks: t.marks, right_n: t.right, wrong_n: t.wrong,
      attempted: t.attempted, unattempted: t.unattempted, total_q: t.total, accuracy: t.accuracy,
      sections: JSON.stringify(ev.scored.sections), responses: JSON.stringify(ev.compact), section_labels: JSON.stringify(ev.labels),
      consent_at: now, created_at: existing ? +existing.created_at : now, updated_at: now, ip: meta.ip
    };
    const cols = Object.keys(row);
    if (existing) {
      await q.run('UPDATE submissions SET ' + cols.map(c => c + ' = ?').join(', ') + ' WHERE id = ?', [...cols.map(c => row[c]), existing.id]);
    } else {
      try {
        await q.run('INSERT INTO submissions (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')', cols.map(c => row[c]));
      } catch (e) {
        // same roll number submitted at the same moment by a second request: update that row instead
        if (!roll) throw e;
        const again = await q.get('SELECT id, token, created_at FROM submissions WHERE roll = ?', [roll]);
        if (!again) throw e;
        row.token = again.token; row.created_at = +again.created_at;
        await q.run('UPDATE submissions SET ' + cols.map(c => c + ' = ?').join(', ') + ' WHERE id = ?', [...cols.map(c => row[c]), again.id]);
      }
    }
    return q.get('SELECT * FROM submissions WHERE token = ?', [row.token]);
  }

  async function rescoreAll() {
    const settings = await store.getSettings(q);
    const overrides = await store.getOverrides(q);
    const rows = await q.all('SELECT id, responses, section_labels FROM submissions');
    await q.tx(async t => {
      for (const r of rows) {
        const s = E.score(JSON.parse(r.responses), JSON.parse(r.section_labels), overrides, settings.marking);
        const x = s.total;
        await t.run('UPDATE submissions SET marks=?, right_n=?, wrong_n=?, attempted=?, unattempted=?, total_q=?, accuracy=?, sections=? WHERE id=?',
          [x.marks, x.right, x.wrong, x.attempted, x.unattempted, x.total, x.accuracy, JSON.stringify(s.sections), r.id]);
      }
    });
    return rows.length;
  }

  // ---------- validation ----------
  function validate(b, settings) {
    const input = {
      category: String(b.category || ''), branch: String(b.branch || ''), horizontal: String(b.horizontal || 'None'),
      url: b.url ? String(b.url).trim() : '', contact: E.validateContact(b.contact)
    };
    if (!E.EXAM.categories.includes(input.category) || (input.branch && !E.EXAM.branches.includes(input.branch)) ||
        !E.EXAM.horizontals.includes(input.horizontal)) return { error: 'BAD_FIELDS' };
    if (!input.contact) return { error: 'BAD_CONTACT' };
    if (b.consent !== true) return { error: 'NO_CONSENT' };
    if (b.html) {
      // saved-page upload: only when the admin has switched the backup on
      if (!settings.acceptUploads) return { error: 'BAD_URL' };
      if (typeof b.html !== 'string' || b.html.length > MAX_SHEET) return { error: 'NO_QUESTIONS' };
      return { input, html: b.html };
    }
    if (!E.isResponseUrl(input.url)) return { error: 'BAD_URL' }; // the answer key URL is mandatory
    return { input };
  }
  function errBody(code, detail) {
    let msg = ERR[code] || 'Something went wrong. Please try again.';
    if (detail) msg = msg.replace(/\{(\w+)\}/g, (m, k) => detail[k] ?? m);
    return { error: code, message: msg };
  }

  // ---------- routes ----------
  async function handle(req, res) {
    const u = new URL(req.url, 'http://x');
    let p = u.pathname;
    // Vercel rewrite /api/(.*) -> /api/index?__p=$1 : recover the original path
    if (p === '/api/index' && u.searchParams.has('__p')) { p = '/api/' + u.searchParams.get('__p'); u.searchParams.delete('__p'); }
    const ip = ipOf(req);

    if (serveStatic && req.method === 'GET') {
      const file = p === '/' ? 'index.html' : p === '/admin' ? 'admin.html' : p.slice(1);
      if (/^[\w-]+\.(html|css|js|svg|png|ico)$/.test(file) && fs.existsSync(path.join(PUB, file))) {
        const type = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon' }[file.split('.').pop()];
        return send(res, 200, fs.readFileSync(path.join(PUB, file)), { 'Content-Type': type + (type.startsWith('text') ? '; charset=utf-8' : ''), 'Cache-Control': 'no-cache' });
      }
    }
    if (req.method === 'GET' && (p === '/healthz' || p === '/api/health')) {
      await q.get('SELECT 1 AS ok');
      return send(res, 200, { ok: true, db: q.kind, adminPasswordSet: !!adminPassword });
    }

    // Public API
    if (req.method === 'POST' && p === '/api/visit') {
      let vid = cookies(req).rp_vid;
      const headers = {};
      if (!vid || !/^[\w-]{10,40}$/.test(vid)) {
        vid = crypto.randomBytes(12).toString('base64url');
        headers['Set-Cookie'] = 'rp_vid=' + vid + '; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly' + (isHttps(req) ? '; Secure' : '');
      }
      await q.run('INSERT INTO visits (vid, day, ts) VALUES (?,?,?)', [vid, today(), Date.now()]);
      return send(res, 200, { ok: true }, headers);
    }
    if (req.method === 'GET' && p === '/api/config') {
      const s = await store.getSettings(q);
      return send(res, 200, {
        examTitle: s.examTitle, branches: E.EXAM.branches, categories: E.EXAM.categories, categoryLabels: E.EXAM.categoryLabels,
        horizontals: E.EXAM.horizontals, horizontalLabels: E.EXAM.horizontalLabels, branchLabels: E.EXAM.branchLabels,
        shifts: E.EXAM.shifts, shiftStarts: s.shiftStarts, marking: s.marking, acceptUploads: !!s.acceptUploads
      });
    }
    if (req.method === 'POST' && p === '/api/predict') {
      if (limited(ip)) return send(res, 429, errBody('RATE'));
      let b;
      try { b = await readBody(req); } catch (e) { return send(res, 400, errBody('BAD_FIELDS')); }
      const settings = await store.getSettings(q);
      const v = validate(b, settings);
      const source = b.html ? 'upload' : 'url';
      const logUpload = (ok, error) => q.run('INSERT INTO uploads (ts, day, ok, error, source, branch, ip) VALUES (?,?,?,?,?,?,?)',
        [Date.now(), today(), ok ? 1 : 0, error || null, source, b.branch ? String(b.branch).slice(0, 20) : null, ip]);
      if (v.error) { await logUpload(false, v.error); return send(res, 400, errBody(v.error)); }
      let html = v.html;
      if (!html) {
        try { html = await fetchSheet(v.input.url); } catch (e) {
          console.error('Fetch failed for', v.input.url.replace(/(enckey=)[^&]+/i, '$1***'), e.message);
          await logUpload(false, 'FETCH_FAILED');
          return send(res, 502, errBody('FETCH_FAILED'));
        }
      }
      const ev = await evaluate(html, v.input, settings);
      if (ev.error) { await logUpload(false, ev.error); return send(res, 422, errBody(ev.error, ev.detail)); }
      const sub = await upsert(ev, v.input, { source, ip });
      await logUpload(true, null);
      return send(res, 200, { ...(await report(q, sub, settings)), notices: ev.notices });
    }
    let m;
    if (req.method === 'GET' && (m = p.match(/^\/api\/result\/([\w-]{10,40})$/))) {
      const sub = await q.get('SELECT * FROM submissions WHERE token = ?', [m[1]]);
      if (!sub) return send(res, 404, { error: 'NOT_FOUND', message: 'Result not found.' });
      return send(res, 200, await report(q, sub, await store.getSettings(q)));
    }

    // Admin API
    if (req.method === 'POST' && p === '/api/admin/login') {
      if (!adminPassword) return send(res, 503, { error: 'NO_ADMIN_PASSWORD', message: 'ADMIN_PASSWORD is not set on the server. Add it in the hosting settings and redeploy.' });
      if (limited('login:' + ip, 8)) return send(res, 429, errBody('RATE'));
      let b; try { b = await readBody(req); } catch (e) { b = {}; }
      const given = Buffer.from(String(b.password || ''));
      const want = Buffer.from(adminPassword);
      if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return send(res, 401, { error: 'BAD_PASSWORD', message: 'Wrong password.' });
      const exp = Date.now() + 12 * 3600 * 1000;
      return send(res, 200, { ok: true }, { 'Set-Cookie': 'rp_admin=' + exp + '.' + sign('admin:' + exp) + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200' + (isHttps(req) ? '; Secure' : '') });
    }
    if (p.startsWith('/api/admin/')) {
      if (!isAdmin(req)) return send(res, 401, { error: 'LOGIN', message: 'Please log in.' });
      return adminRoute(req, res, u, p);
    }
    return send(res, 404, { error: 'NOT_FOUND' });
  }

  // ---------- admin ----------
  const rankedCTE = `WITH r AS (SELECT s.*,
      RANK() OVER (PARTITION BY branch ORDER BY marks DESC) overall_rank,
      RANK() OVER (PARTITION BY branch, category ORDER BY marks DESC) category_rank,
      RANK() OVER (PARTITION BY branch, exam_date, shift ORDER BY marks DESC) shift_rank,
      RANK() OVER (PARTITION BY branch, horizontal ORDER BY marks DESC) horizontal_rank
    FROM submissions s)`;
  function listRows(qs) {
    const where = [], args = [];
    if (qs.branch) { where.push('branch = ?'); args.push(qs.branch); }
    if (qs.category) { where.push('category = ?'); args.push(qs.category); }
    if (qs.horizontal) { where.push('horizontal = ?'); args.push(qs.horizontal); }
    if (qs.date) { where.push('exam_date = ?'); args.push(qs.date); }
    if (qs.shift) { where.push('shift = ?'); args.push(+qs.shift); }
    if (qs.q) { where.push("(LOWER(COALESCE(name,'')) LIKE ? OR LOWER(COALESCE(roll,'')) LIKE ? OR contact LIKE ?)"); const s = '%' + String(qs.q).toLowerCase() + '%'; args.push(s, s, s); }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const order = qs.sort === 'recent' ? 'updated_at DESC' : 'branch, overall_rank, id';
    return { w, args, order };
  }
  const groupStats = rows => rows.map(r => ({ ...r, n: +r.n, avg: r2(r.avg), top: r.top == null ? null : +r.top }));

  async function adminRoute(req, res, u, p) {
    const qs = Object.fromEntries(u.searchParams);
    if (req.method === 'POST' && p === '/api/admin/logout') {
      return send(res, 200, { ok: true }, { 'Set-Cookie': 'rp_admin=; Path=/; Max-Age=0' });
    }
    if (req.method === 'GET' && p === '/api/admin/stats') {
      const t = today(), dayAgo = Date.now() - 86400000;
      const branch = qs.branch && E.EXAM.branches.includes(qs.branch) ? qs.branch : null;
      const bw = branch ? 'WHERE branch = ?' : '';
      const ba = branch ? [branch] : [];
      const [visitors, visitorsToday, uploads, uploadErrors, students, byBranch, byCategory, byHorizontal, byDateShift, daily, dailyUploads, rows, top] = await Promise.all([
        q.get('SELECT COUNT(*) views, COUNT(DISTINCT vid) unique_visitors, SUM(CASE WHEN day = ? THEN 1 ELSE 0 END) views_today FROM visits', [t]),
        q.get('SELECT COUNT(DISTINCT vid) n FROM visits WHERE day = ?', [t]),
        q.get('SELECT COUNT(*) total, SUM(ok) ok, SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) failed, SUM(CASE WHEN ts > ? THEN 1 ELSE 0 END) last24h FROM uploads', [dayAgo]),
        q.all('SELECT error, COUNT(*) n FROM uploads WHERE ok = 0 GROUP BY error ORDER BY n DESC'),
        q.get('SELECT COUNT(*) n, SUM(CASE WHEN updated_at > ? THEN 1 ELSE 0 END) last24h FROM submissions', [dayAgo]),
        q.all('SELECT branch, COUNT(*) n, AVG(marks) avg, MAX(marks) top FROM submissions GROUP BY branch ORDER BY branch'),
        q.all(`SELECT category, COUNT(*) n, AVG(marks) avg, MAX(marks) top FROM submissions ${bw} GROUP BY category`, ba),
        q.all(`SELECT horizontal, COUNT(*) n, AVG(marks) avg, MAX(marks) top FROM submissions ${bw} GROUP BY horizontal`, ba),
        q.all(`SELECT exam_date, shift, COUNT(*) n, AVG(marks) avg, MAX(marks) top FROM submissions ${bw} GROUP BY exam_date, shift ORDER BY exam_date, shift`, ba),
        q.all('SELECT day, COUNT(*) views, COUNT(DISTINCT vid) uniq FROM visits GROUP BY day ORDER BY day DESC LIMIT 30'),
        q.all('SELECT day, COUNT(*) n, SUM(ok) ok FROM uploads WHERE day IS NOT NULL GROUP BY day ORDER BY day DESC LIMIT 30'),
        q.all(`SELECT marks, category FROM submissions ${bw}`, ba),
        q.all(`${rankedCTE} SELECT name, roll, contact, branch, category, horizontal, exam_date, shift, marks, overall_rank, category_rank FROM r ${bw} ORDER BY marks DESC, id LIMIT 25`, ba)
      ]);
      const num = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, v == null ? 0 : +v]));
      const stats = {
        visitors: num(visitors), visitorsToday: +visitorsToday.n || 0, uploads: num(uploads),
        uploadErrors: uploadErrors.map(r => ({ error: r.error, n: +r.n })), students: num(students),
        byBranch: groupStats(byBranch), byCategory: groupStats(byCategory), byHorizontal: groupStats(byHorizontal),
        byDateShift: groupStats(byDateShift).map(r => ({ ...r, shift: +r.shift })),
        daily: daily.map(d => ({ day: d.day, views: +d.views, uniq: +d.uniq })),
        dailyUploads: dailyUploads.map(d => ({ day: d.day, n: +d.n, ok: +d.ok })),
        branch,
        top: top.map(r => ({ ...r, marks: +r.marks, shift: +r.shift, overall_rank: +r.overall_rank, category_rank: +r.category_rank }))
      };
      // Marks distribution (rank distribution), 15-mark bands split by category
      const bands = [];
      for (let lo = 285; lo >= -100; lo -= 15) bands.push({ lo, hi: lo + 15, n: 0, byCat: {} });
      for (const r of rows) {
        const mk = +r.marks;
        const b = bands.find(x => mk >= x.lo && (mk < x.hi || (x.lo === 285 && mk <= 300)));
        if (b) { b.n++; b.byCat[r.category] = (b.byCat[r.category] || 0) + 1; }
      }
      const firstI = bands.findIndex(b => b.n), lastI = bands.length - 1 - [...bands].reverse().findIndex(b => b.n);
      stats.distribution = firstI < 0 ? [] : bands.slice(firstI, lastI + 1);
      const levels = [];
      for (let mk = 280; mk >= 0; mk -= 20) {
        const row = { marks: mk, overall: rows.filter(r => +r.marks > mk).length + 1 };
        for (const c of E.EXAM.categories) row[c] = rows.filter(r => r.category === c && +r.marks > mk).length + 1;
        levels.push(row);
      }
      stats.rankAtMarks = levels;
      return send(res, 200, stats);
    }
    if (req.method === 'GET' && (p === '/api/admin/submissions' || p === '/api/admin/export.csv')) {
      const { w, args, order } = listRows(qs);
      const csv = p.endsWith('.csv');
      const limit = csv ? 1000000 : Math.min(200, +qs.limit || 50);
      const offset = csv ? 0 : Math.max(0, +qs.offset || 0);
      const cols = 'id, name, roll, contact, branch, category, horizontal, exam_date, shift, exam_time, marks, right_n, wrong_n, attempted, unattempted, accuracy, overall_rank, category_rank, shift_rank, horizontal_rank, source, url, created_at, updated_at';
      const [raw, cnt] = await Promise.all([
        q.all(`${rankedCTE} SELECT ${cols} FROM r ${w} ORDER BY ${order} LIMIT ? OFFSET ?`, [...args, limit, offset]),
        q.get(`SELECT COUNT(*) n FROM submissions ${w}`, args)
      ]);
      const rows = raw.map(r => ({ ...r, id: +r.id, marks: +r.marks, shift: +r.shift, overall_rank: +r.overall_rank, category_rank: +r.category_rank, shift_rank: +r.shift_rank, horizontal_rank: +r.horizontal_rank, created_at: +r.created_at, updated_at: +r.updated_at }));
      if (!csv) return send(res, 200, { total: +cnt.n, rows });
      const head = ['Name', 'Roll Number', 'Phone', 'Stream', 'Category', 'Horizontal Reservation', 'Exam Date', 'Shift', 'Exam Time', 'Marks', 'Right', 'Wrong', 'Attempted', 'Unattempted', 'Accuracy %', 'Overall Rank (Stream)', 'Category Rank', 'Shift Rank', 'Horizontal Rank', 'Source', 'Response URL', 'First Submitted (IST)', 'Last Updated (IST)'];
      const ist = ms => new Date(ms + 19800000).toISOString().replace('T', ' ').slice(0, 19);
      const esc = v => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s) && isNaN(+s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      const lines = [head.join(',')].concat(rows.map(r => [r.name, r.roll, r.contact, r.branch, E.EXAM.categoryLabels[r.category] || r.category, E.EXAM.horizontalLabels[r.horizontal] || r.horizontal, r.exam_date, r.shift || '', r.exam_time, r.marks, r.right_n, r.wrong_n, r.attempted, r.unattempted, r.accuracy, r.overall_rank, r.category_rank, r.exam_date && r.shift ? r.shift_rank : '', r.horizontal !== 'None' ? r.horizontal_rank : '', r.source, r.url, ist(r.created_at), ist(r.updated_at)].map(esc).join(',')));
      return send(res, 200, '﻿' + lines.join('\r\n'), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="ssc-je-paper2-rank-predictor.csv"' });
    }
    if (req.method === 'GET' && p === '/api/admin/settings') {
      return send(res, 200, { settings: await store.getSettings(q), overrides: await store.getOverrides(q) });
    }
    if (req.method === 'PUT' && p === '/api/admin/settings') {
      let b; try { b = await readBody(req); } catch (e) { return send(res, 400, { error: 'BAD_JSON' }); }
      const cur = await store.getSettings(q);
      let rescore = false;
      if (typeof b.examTitle === 'string') await store.setSetting(q, 'examTitle', b.examTitle.slice(0, 80));
      if (b.totals && typeof b.totals === 'object') {
        const t = {};
        for (const br of E.EXAM.branches) { const v = parseInt(b.totals[br], 10); t[br] = v > 0 ? v : null; }
        await store.setSetting(q, 'totals', t);
      }
      if (b.cutoffs && typeof b.cutoffs === 'object') {
        const c = {};
        for (const br of E.EXAM.branches) {
          c[br] = {};
          for (const g of [...E.EXAM.categories, ...E.EXAM.horizontals.filter(h => h !== 'None')]) {
            const v = b.cutoffs[br] && b.cutoffs[br][g];
            if (v !== '' && v != null && isFinite(+v)) c[br][g] = +v;
          }
        }
        await store.setSetting(q, 'cutoffs', c);
      }
      if (b.shiftStarts && typeof b.shiftStarts === 'object') {
        const ss = {};
        for (const s of E.EXAM.shifts) if (/^\d{1,2}:\d{2}$/.test(b.shiftStarts[s] || '')) ss[s] = b.shiftStarts[s];
        await store.setSetting(q, 'shiftStarts', ss);
      }
      if (b.marking && isFinite(+b.marking.correct) && isFinite(+b.marking.wrong)) {
        const mk = { correct: +b.marking.correct, wrong: Math.abs(+b.marking.wrong) };
        if (mk.correct !== cur.marking.correct || mk.wrong !== cur.marking.wrong) rescore = true;
        await store.setSetting(q, 'marking', mk);
      }
      if (typeof b.acceptUploads === 'boolean') await store.setSetting(q, 'acceptUploads', b.acceptUploads);
      if (b.deptOverrides && typeof b.deptOverrides === 'object') {
        const out = {};
        for (const d of E.EXAM.departments) {
          const o = b.deptOverrides[d.id]; if (!o) continue;
          const pick = (src, keys) => { const r = {}; for (const k of keys) { const v = src && src[k]; if (v !== '' && v != null && isFinite(+v) && +v >= 0) r[k] = +v; } return r; };
          const vac = pick(o.vac, ['SC', 'ST', 'OBC', 'EWS', 'UR']), cut = pick(o.cut, ['SC', 'ST', 'OBC', 'EWS', 'UR', 'OH', 'HH', 'VH', 'ExS']);
          if (Object.keys(vac).length || Object.keys(cut).length) out[d.id] = { vac, cut };
        }
        await store.setSetting(q, 'deptOverrides', out);
      }
      const n = rescore ? await rescoreAll() : 0;
      return send(res, 200, { ok: true, rescored: n, settings: await store.getSettings(q) });
    }
    if (req.method === 'PUT' && p === '/api/admin/overrides') {
      let b; try { b = await readBody(req); } catch (e) { return send(res, 400, { error: 'BAD_JSON' }); }
      const qid = String(b.qid || '').trim();
      const cbx = /^cbx\|/.test(qid);
      if (!(cbx ? /^cbx\|[A-Z]{2,5}\|[\dNA-]+\|\d\|\d{1,3}$/.test(qid) : /^\d{3,20}$/.test(qid)) || !['key', 'bonus', 'drop'].includes(b.type)) {
        return send(res, 400, { error: 'BAD_FIELDS', message: 'Choose a question from the list (or give a numeric Question ID) and an action.' });
      }
      // cbexams questions have no option IDs: the correct option is given by its number (1-4)
      const raw = (Array.isArray(b.optionIds) ? b.optionIds : String(b.optionIds || '').split(/[\s,|]+/)).map(x => String(x).trim()).filter(Boolean);
      const ids = cbx ? raw.map(x => x.replace(/^#/, '')).filter(x => /^[1-4]$/.test(x)).map(x => '#' + x) : raw.filter(x => /^\d{3,20}$/.test(x));
      if (b.type === 'key' && !ids.length) return send(res, 400, { error: 'BAD_FIELDS', message: cbx ? 'Give the correct option number (1 to 4).' : 'Give the correct Option ID(s).' });
      await q.run('INSERT INTO overrides (qid, type, option_ids, note, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(qid) DO UPDATE SET type=excluded.type, option_ids=excluded.option_ids, note=excluded.note, updated_at=excluded.updated_at',
        [qid, b.type, b.type === 'key' ? ids.join('|') : null, String(b.note || '').slice(0, 200), Date.now()]);
      return send(res, 200, { ok: true, rescored: await rescoreAll(), overrides: await store.getOverrides(q) });
    }
    let m;
    if (req.method === 'DELETE' && (m = p.match(/^\/api\/admin\/overrides\/(.{3,80})$/))) {
      await q.run('DELETE FROM overrides WHERE qid = ?', [decodeURIComponent(m[1])]);
      return send(res, 200, { ok: true, rescored: await rescoreAll(), overrides: await store.getOverrides(q) });
    }
    if (req.method === 'POST' && p === '/api/admin/rescore') return send(res, 200, { ok: true, rescored: await rescoreAll() });
    if (req.method === 'GET' && p === '/api/admin/questions') {
      // Question-wise statistics from every stored sheet: helps spot answer-key errors.
      const branch = E.EXAM.branches.includes(qs.branch) ? qs.branch : E.EXAM.branches[0];
      const where = ['branch = ?'], args = [branch];
      if (qs.date) { where.push('exam_date = ?'); args.push(qs.date); }
      if (qs.shift) { where.push('shift = ?'); args.push(+qs.shift); }
      const overrides = await store.getOverrides(q);
      const map = new Map();
      for (const r of await q.all(`SELECT exam_date, shift, responses FROM submissions WHERE ${where.join(' AND ')}`, args)) {
        JSON.parse(r.responses).forEach(([qid, , chosenNo, chosenId, key], i) => {
          if (!qid) return;
          let s = map.get(qid);
          if (!s) { s = { qid, no: String(qid).startsWith('cbx|') ? +String(qid).split('|')[4] : i + 1, date: r.exam_date, shift: +r.shift, sheets: 0, attempts: 0, right: 0, keys: {}, picks: {} }; map.set(qid, s); }
          s.sheets++;
          if (key) s.keys[key] = (s.keys[key] || 0) + 1;
          if (chosenNo != null) {
            s.attempts++;
            const pick = chosenId || '#' + chosenNo;
            s.picks[pick] = (s.picks[pick] || 0) + 1;
            const k = overrides[qid] && overrides[qid].type === 'key' ? overrides[qid].optionIds : (key ? key.split('|') : []);
            if (k.includes(String(pick))) s.right++;
          }
        });
      }
      const list = [...map.values()].map(s => {
        const sheetKey = Object.entries(s.keys).sort((a, b) => b[1] - a[1])[0];
        const topPick = Object.entries(s.picks).sort((a, b) => b[1] - a[1])[0];
        return { qid: s.qid, no: s.no, date: s.date, shift: s.shift, sheets: s.sheets, attempts: s.attempts,
          rightPct: s.attempts ? Math.round((s.right / s.attempts) * 1000) / 10 : null,
          sheetKey: sheetKey ? sheetKey[0] : '', mostChosen: topPick ? topPick[0] : '', mostChosenPct: topPick && s.attempts ? Math.round(topPick[1] / s.attempts * 1000) / 10 : null,
          picks: s.picks, override: overrides[s.qid] || null };
      }).sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.shift - b.shift || a.no - b.no);
      return send(res, 200, { branch, questions: list });
    }
    if (req.method === 'DELETE' && (m = p.match(/^\/api\/admin\/submissions\/(\d+)$/))) {
      await q.run('DELETE FROM submissions WHERE id = ?', [+m[1]]);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'NOT_FOUND' });
  }

  async function safeHandle(req, res) {
    try { await handle(req, res); } catch (e) {
      console.error(e);
      if (!res.headersSent) send(res, 500, { error: 'SERVER', message: 'Something went wrong. Please try again.' });
    }
  }
  return { handle: safeHandle, store: q, rescoreAll, adminPassword };
}

// Fetch one page from SSC's response-sheet hosts only (prevents the server being used to reach other hosts).
async function fetchPage(url, jar) {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    if (!E.isResponseUrl(current)) throw new Error('BAD_HOST');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const host = new URL(current).host;
      const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', Accept: 'text/html,*/*', 'Accept-Language': 'en-IN,en;q=0.9' };
      if (jar[host]) headers.Cookie = Object.entries(jar[host]).map(([k, v]) => k + '=' + v).join('; ');
      const r = await fetch(current, { redirect: 'manual', signal: ctl.signal, headers });
      const setCookies = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [r.headers.get('set-cookie')].filter(Boolean);
      for (const c of setCookies) { const kv = c.split(';')[0]; const k = kv.indexOf('='); if (k > 0) (jar[host] = jar[host] || {})[kv.slice(0, k).trim()] = kv.slice(k + 1).trim(); }
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { current = new URL(r.headers.get('location'), current).toString(); continue; }
      if (!r.ok) throw new Error('HTTP_' + r.status);
      const reader = r.body.getReader();
      const chunks = []; let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_SHEET) { ctl.abort(); throw new Error('TOO_BIG'); }
        chunks.push(value);
      }
      return Buffer.concat(chunks).toString('utf8');
    } finally { clearTimeout(timer); }
  }
  throw new Error('TOO_MANY_REDIRECTS');
}

// Whole response sheet. cbexams sheets can be split into one page per part (ViewCandResponse2.aspx, ...):
// those pages are fetched too and joined in order.
async function defaultFetchSheet(url) {
  const jar = {};
  const first = E.cbexamsFirstPage(url);
  const html = await fetchPage(first, jar);
  const more = E.cbexamsPages(first, html).slice(0, 6);
  if (!more.length) return html;
  const parts = [html];
  for (const p of more) {
    try { parts.push(await fetchPage(p, jar)); } catch (e) { /* a missing part page is reported by the reader as fewer questions */ }
  }
  return parts.join('\n<!-- next part -->\n');
}

module.exports = { createApp, defaultFetchSheet };
