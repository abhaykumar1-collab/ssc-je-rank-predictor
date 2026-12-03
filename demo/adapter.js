/*
 * Demo adapter: runs the Rank Predictor inside a claude.ai artifact.
 * Replaces the server API with the artifact's shared database (db capability).
 * The artifact cannot open ssc.digialm.com links, so the demo checks the form
 * and shows a clearly labelled sample scorecard; the full version calculates real marks.
 * Nothing a student types is stored here; only page visits and submissions are counted.
 */
{
  window.RP_MODE = 'demo';
  window.RP_ADMIN_DEFER = true;
  const E = window.RankEngine;
  const DEFAULTS = { examTitle: 'SSC JE 2026 Paper 2', totals: { Civil: null, Electrical: null, Mechanical: null }, cutoffs: { Civil: {}, Electrical: {}, Mechanical: {} }, shiftStarts: { 1: '09:00', 2: '12:30', 3: '16:00' }, marking: { correct: 3, wrong: 1 } };
  const ERR = {
    NO_QUESTIONS: 'This file does not look like an SSC response sheet. Open your response sheet link, save the page (Ctrl+S) and choose that file.',
    NO_ANSWER_KEY: 'The answer key is not shown on this response sheet yet, so marks cannot be calculated.',
    BRANCH_MISMATCH: 'Your response sheet is for {sheet}, but you selected {chosen}. Choose {sheet} or leave Engineering Stream on auto-detect.',
    NO_STREAM: 'We could not detect your engineering stream from the response sheet. Please select it and try again.',
    NO_CONSENT: 'Please tick the consent box to continue.',
    BAD_FIELDS: 'Please fill in all the details.',
    BAD_CONTACT: 'Please enter a valid 10-digit phone number.',
    BAD_URL: 'Please paste your answer key URL (it starts with https://ssc.digialm.com).',
    NO_DB: 'Results could not be saved in this view, so your rank is only compared with your own result.'
  };
  const fail = (code, detail) => { let m = ERR[code]; if (detail) m = m.replace(/\{(\w+)\}/g, (x, k) => detail[k] ?? x); return Object.assign(new Error(m), { code }); };
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const r2 = n => Math.round(n * 100) / 100;

  let db = null, user = null, uid = null, isAdmin = false;
  const local = []; // results kept in memory when db is unavailable
  const ready = (async () => {
    try {
      const c = window.claude;
      if (c && c.use) {
        [db, user] = await Promise.all([c.use('db'), c.use('user')]);
        if (user) { uid = await user.id(); isAdmin = !!((await user.isOwner()) || (await user.canEdit())); }
      }
    } catch (e) { db = null; }
    if (isAdmin) document.getElementById('adminLink')?.classList.remove('hide');
    if (db && uid) countVisit().catch(() => {});
    route();
  })();

  async function hash(s) {
    try {
      const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
      return [...new Uint8Array(b)].slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join('');
    } catch (e) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); }
  }
  async function readDoc(path) { try { const s = await db.doc(path).get(); return s.exists ? s.data() : null; } catch (e) { return null; } }
  const clone = o => JSON.parse(JSON.stringify(o || {}));
  async function bump(fn) { // update this viewer's activity document
    if (!db || !uid) return;
    const ref = db.doc('visits/' + uid);
    const cur = clone(await readDoc('visits/' + uid));
    fn(cur);
    try { await ref.set(cur); } catch (e) { /* view-only viewers cannot write */ }
  }
  function countVisit() {
    return bump(v => { const d = today(); v.views = (v.views || 0) + 1; v.days = v.days || {}; v.days[d] = (v.days[d] || 0) + 1; v.first = v.first || Date.now(); v.last = Date.now(); });
  }
  function countUpload(ok, error) {
    return bump(v => {
      const d = today(); v.uploads = (v.uploads || 0) + 1; if (ok) v.ok = (v.ok || 0) + 1; else { v.failed = (v.failed || 0) + 1; v.errors = v.errors || {}; v.errors[error] = (v.errors[error] || 0) + 1; }
      v.uploadDays = v.uploadDays || {}; const u = v.uploadDays[d] = v.uploadDays[d] || { n: 0, ok: 0 }; u.n++; if (ok) u.ok++; v.lastUpload = Date.now();
    });
  }
  async function loadCfg() {
    if (!db) return { settings: clone(DEFAULTS), overrides: {} };
    const s = await readDoc('config/settings'), o = await readDoc('config/overrides');
    return { settings: { ...clone(DEFAULTS), ...(s || {}) }, overrides: (o && o.map) || {} };
  }
  async function allScores() {
    if (!db) return local.slice();
    const snap = await db.collection('scores').limit(1000).get();
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  }
  function group(list, marks) {
    const n = list.length, above = list.filter(x => x.marks > marks).length, below = list.filter(x => x.marks < marks).length;
    return { rank: above + 1, of: n, betterThanPct: n > 1 ? Math.round(below / (n - 1) * 1000) / 10 : 100, average: n ? r2(list.reduce((a, x) => a + x.marks, 0) / n) : null, top: n ? Math.max(...list.map(x => x.marks)) : null };
  }
  function ranksFor(all, me) {
    const br = all.filter(x => x.branch === me.branch);
    return {
      overall: group(br, me.marks),
      category: group(br.filter(x => x.category === me.category), me.marks),
      shift: me.examDate && me.shift ? group(br.filter(x => x.examDate === me.examDate && +x.shift === +me.shift), me.marks) : null,
      horizontal: me.horizontal && me.horizontal !== 'None' ? group(br.filter(x => (x.horizontal || 'None') === me.horizontal), me.marks) : null
    };
  }

  // Sample scorecard for the demo (invented figures, labelled as a sample on screen).
  function sampleReport(branch, category, horizontal, settings) {
    const marking = settings.marking, max = 100 * marking.correct;
    const right = 78, wrong = 16, skipped = 6, marks = right * marking.correct - wrong * marking.wrong;
    const sec = { label: E.EXAM.branchSubjects[branch], total: 100, attempted: right + wrong, unattempted: skipped, right, wrong, bonus: 0, dropped: 0, noKey: 0, marks };
    const g = (rank, of, avg) => ({ rank, of, betterThanPct: Math.round((of - rank) / (of - 1) * 1000) / 10, average: avg, top: 262 });
    const ranks = {
      overall: g(41, 820, 142.6), category: g(18, 310, 139.2), shift: g(9, 205, 145.1),
      horizontal: horizontal !== 'None' ? g(2, 24, 121.4) : null
    };
    const cut = { General: 180, EWS: 168, OBC: 175, SC: 155, ST: 145, OH: 130, HH: 95, VH: 100, ExS: 120 };
    return {
      sample: true,
      notices: ['Demo preview: this is a sample scorecard with made-up numbers. The full version reads your answer key URL and calculates your real marks and rank.'],
      exam: { examination: 'SSC JE Paper 2', title: settings.examTitle, branch, category, horizontal, examDate: '2026-12-21', shift: 1, examTime: '9:00 AM - 11:00 AM', venue: 'Sample exam centre', subject: E.EXAM.branchSubjects[branch], candidate: 'SAMPLE CANDIDATE', roll: 'XXXXXX0000' },
      performance: { sections: [sec], total: { total: 100, attempted: right + wrong, unattempted: skipped, right, wrong, marks, accuracy: Math.round(right / (right + wrong) * 1000) / 10 }, marking, maxMarks: max },
      ranks,
      projection: { total: 11593, low: 420, high: 680, point: 550, sample: 820 },
      qualifying: E.qualifying(marks, max, category, horizontal, cut),
      departments: E.expectDepartments({ branch, category, horizontal, marks, ranks, total: 11593, overrides: settings.deptOverrides }),
      updatedAt: Date.now()
    };
  }

  // ---------- student API ----------
  window.RP_API = {
    async config() {
      await ready;
      const { settings } = await loadCfg();
      return { examTitle: settings.examTitle, branches: E.EXAM.branches, categories: E.EXAM.categories, categoryLabels: E.EXAM.categoryLabels, horizontals: E.EXAM.horizontals, horizontalLabels: E.EXAM.horizontalLabels, shifts: E.EXAM.shifts, shiftStarts: settings.shiftStarts, marking: settings.marking };
    },
    async predict(b) {
      await ready;
      const { settings } = await loadCfg();
      try {
        const horizontal = b.horizontal || 'None';
        if (!E.EXAM.categories.includes(b.category) || (b.branch && !E.EXAM.branches.includes(b.branch)) || !E.EXAM.horizontals.includes(horizontal)) throw fail('BAD_FIELDS');
        if (!E.isResponseUrl(b.url)) throw fail('BAD_URL');
        if (!E.validateContact(b.contact)) throw fail('BAD_CONTACT');
        if (b.consent !== true) throw fail('NO_CONSENT');
        countUpload(true).catch(() => {});
        return sampleReport(b.branch || 'Civil', b.category, horizontal, settings);
      } catch (e) {
        countUpload(false, e.code || 'ERROR').catch(() => {});
        throw e;
      }
    },
    async result() { throw new Error('Not available in the demo.'); }
  };

  // ---------- admin API ----------
  async function loadEverything() {
    const [scores, cSnap, vSnap] = await Promise.all([
      allScores(),
      db.collection('contacts').limit(1000).get(),
      db.collection('visits').limit(1000).get()
    ]);
    const meta = {};
    for (const d of cSnap.docs) for (const [k, v] of Object.entries((d.data().entries) || {})) meta[k] = { ...v, owner: d.id };
    const visits = vSnap.docs.map(d => d.data());
    const rows = scores.map(s => ({ ...s, ...(meta[s.id] ? { name: meta[s.id].name, roll: meta[s.id].roll, contact: meta[s.id].contact, url: meta[s.id].url, examTime: meta[s.id].examTime, created: meta[s.id].created } : {}) }));
    // RANK() OVER partitions
    const rankBy = (keyFn, field) => {
      const groups = {};
      for (const r of rows) (groups[keyFn(r)] = groups[keyFn(r)] || []).push(r);
      for (const g of Object.values(groups)) for (const r of g) r[field] = g.filter(x => x.marks > r.marks).length + 1;
    };
    rankBy(r => r.branch, 'overall_rank');
    rankBy(r => r.branch + '|' + r.category, 'category_rank');
    rankBy(r => r.branch + '|' + r.examDate + '|' + r.shift, 'shift_rank');
    rankBy(r => r.branch + '|' + (r.horizontal || 'None'), 'horizontal_rank');
    return { rows, meta, visits };
  }
  const asRow = r => ({ id: r.id, name: r.name || '', roll: r.roll || '', contact: r.contact || '', branch: r.branch, category: r.category, horizontal: r.horizontal || 'None', horizontal_rank: r.horizontal_rank, exam_date: r.examDate, shift: r.shift, exam_time: r.examTime || '', marks: r.marks, right_n: r.right, wrong_n: r.wrong, attempted: r.attempted, unattempted: r.unattempted, accuracy: r.accuracy, overall_rank: r.overall_rank, category_rank: r.category_rank, shift_rank: r.shift_rank, url: r.url || '', updated_at: r.ts, created_at: r.created || r.ts });
  function filterRows(rows, q) {
    let out = rows.filter(r => (!q.branch || r.branch === q.branch) && (!q.category || r.category === q.category) && (!q.horizontal || (r.horizontal || 'None') === q.horizontal) && (!q.date || r.examDate === q.date) && (!q.shift || +r.shift === +q.shift));
    if (q.q) { const s = q.q.toLowerCase(); out = out.filter(r => [r.name, r.roll, r.contact].some(v => String(v || '').toLowerCase().includes(s))); }
    out.sort(q.sort === 'recent' ? (a, b) => b.ts - a.ts : (a, b) => a.branch.localeCompare(b.branch) || a.overall_rank - b.overall_rank);
    return out;
  }
  async function rescoreAll(settings, overrides) {
    const { rows, meta } = await loadEverything();
    let n = 0;
    for (const r of rows) {
      const m = meta[r.id]; if (!m || !m.responses) continue;
      const sc = E.score(m.responses, m.labels, overrides, settings.marking), t = sc.total;
      n++;
      if (t.marks === r.marks && t.right === r.right && t.wrong === r.wrong && JSON.stringify(sc.sections) === JSON.stringify(r.sections)) continue;
      const { id, name, roll, contact, url, examTime, created, overall_rank, category_rank, shift_rank, ...doc } = r;
      await db.doc('scores/' + id).set({ ...doc, marks: t.marks, right: t.right, wrong: t.wrong, attempted: t.attempted, unattempted: t.unattempted, total: t.total, accuracy: t.accuracy, sections: sc.sections });
    }
    return n;
  }
  function needAdmin() { if (!db || !isAdmin) throw new Error('Only the owner or editors of this artifact can open the admin view.'); }

  window.RP_ADMIN_API = {
    login: async () => { await ready; needAdmin(); return { ok: true }; },
    logout: async () => { location.hash = ''; return { ok: true }; },
    async settings() { await ready; needAdmin(); return loadCfg(); },
    async saveSettings(b) {
      needAdmin();
      const { settings, overrides } = await loadCfg();
      const totals = {}, cutoffs = {};
      for (const br of E.EXAM.branches) {
        const v = parseInt((b.totals || {})[br], 10); totals[br] = v > 0 ? v : null;
        cutoffs[br] = {};
        for (const [g, x] of Object.entries((b.cutoffs || {})[br] || {})) if (x !== '' && x != null && isFinite(+x)) cutoffs[br][g] = +x;
      }
      const next = { ...settings, deptOverrides: b.deptOverrides || settings.deptOverrides || {}, examTitle: b.examTitle, totals, cutoffs, shiftStarts: b.shiftStarts, marking: { correct: +b.marking.correct, wrong: Math.abs(+b.marking.wrong) } };
      await db.doc('config/settings').set(next);
      const changed = next.marking.correct !== settings.marking.correct || next.marking.wrong !== settings.marking.wrong;
      return { ok: true, rescored: changed ? await rescoreAll(next, overrides) : 0, settings: next };
    },
    async saveOverride(b) {
      needAdmin();
      const qid = String(b.qid || '').trim();
      if (!/^\d{3,20}$/.test(qid) || !['key', 'bonus', 'drop'].includes(b.type)) throw new Error('Give a numeric Question ID and an action.');
      const ids = String(b.optionIds || '').split(/[\s,|]+/).filter(x => /^\d{3,20}$/.test(x));
      if (b.type === 'key' && !ids.length) throw new Error('Give the correct Option ID(s).');
      const { settings, overrides } = await loadCfg();
      overrides[qid] = { type: b.type, optionIds: b.type === 'key' ? ids : [], note: String(b.note || '').slice(0, 200), updatedAt: Date.now() };
      await db.doc('config/overrides').set({ map: overrides });
      return { ok: true, rescored: await rescoreAll(settings, overrides), overrides };
    },
    async deleteOverride(qid) {
      needAdmin();
      const { settings, overrides } = await loadCfg();
      delete overrides[qid];
      await db.doc('config/overrides').set({ map: overrides });
      return { ok: true, rescored: await rescoreAll(settings, overrides), overrides };
    },
    async stats(branch) {
      needAdmin();
      const { rows, visits } = await loadEverything();
      const t = today(), dayAgo = Date.now() - 86400000;
      const sel = branch ? rows.filter(r => r.branch === branch) : rows;
      const agg = (list, keyFn, mk) => { const g = {}; for (const r of list) (g[keyFn(r)] = g[keyFn(r)] || []).push(r); return Object.entries(g).map(([k, l]) => ({ ...mk(k, l[0]), n: l.length, avg: r2(l.reduce((a, x) => a + x.marks, 0) / l.length), top: Math.max(...l.map(x => x.marks)) })); };
      const days = {}, upDays = {}, errs = {};
      let views = 0, ok = 0, failed = 0, uploads = 0, up24 = 0, uniqToday = 0;
      for (const v of visits) {
        views += v.views || 0; uploads += v.uploads || 0; ok += v.ok || 0; failed += v.failed || 0;
        if ((v.days || {})[t]) uniqToday++;
        if ((v.lastUpload || 0) > dayAgo) up24++;
        for (const [d, n] of Object.entries(v.days || {})) { days[d] = days[d] || { day: d, views: 0, uniq: 0 }; days[d].views += n; days[d].uniq++; }
        for (const [d, u] of Object.entries(v.uploadDays || {})) { upDays[d] = upDays[d] || { day: d, n: 0, ok: 0 }; upDays[d].n += u.n; upDays[d].ok += u.ok; }
        for (const [e, n] of Object.entries(v.errors || {})) errs[e] = (errs[e] || 0) + n;
      }
      const bands = [];
      for (let lo = 285; lo >= -100; lo -= 15) bands.push({ lo, hi: lo + 15, n: 0, byCat: {} });
      for (const r of sel) { const b = bands.find(x => r.marks >= x.lo && (r.marks < x.hi || (x.lo === 285 && r.marks <= 300))); if (b) { b.n++; b.byCat[r.category] = (b.byCat[r.category] || 0) + 1; } }
      const fi = bands.findIndex(b => b.n), li = bands.length - 1 - [...bands].reverse().findIndex(b => b.n);
      const levels = [];
      for (let mk = 280; mk >= 0; mk -= 20) { const row = { marks: mk, overall: sel.filter(r => r.marks > mk).length + 1 }; for (const c of E.EXAM.categories) row[c] = sel.filter(r => r.category === c && r.marks > mk).length + 1; levels.push(row); }
      return {
        visitors: { views, unique_visitors: visits.length, views_today: Object.values(visits).reduce((a, v) => a + ((v.days || {})[t] || 0), 0) },
        visitorsToday: uniqToday,
        uploads: { total: uploads, ok, failed, last24h: up24 },
        uploadErrors: Object.entries(errs).map(([error, n]) => ({ error, n })).sort((a, b) => b.n - a.n),
        students: { n: rows.length, last24h: rows.filter(r => r.ts > dayAgo).length },
        byBranch: agg(rows, r => r.branch, k => ({ branch: k })).sort((a, b) => a.branch.localeCompare(b.branch)),
        byCategory: agg(sel, r => r.category, k => ({ category: k })),
        byHorizontal: agg(sel, r => r.horizontal || 'None', k => ({ horizontal: k })),
        byDateShift: agg(sel, r => r.examDate + '|' + r.shift, (k, r) => ({ exam_date: r.examDate, shift: r.shift })).sort((a, b) => a.exam_date.localeCompare(b.exam_date) || a.shift - b.shift),
        daily: Object.values(days).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 30),
        dailyUploads: Object.values(upDays).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 30),
        distribution: fi < 0 ? [] : bands.slice(fi, li + 1),
        rankAtMarks: levels, branch: branch || null,
        top: [...sel].sort((a, b) => b.marks - a.marks).slice(0, 25).map(asRow)
      };
    },
    async submissions(q) {
      needAdmin();
      const { rows } = await loadEverything();
      const list = filterRows(rows, q);
      const off = +q.offset || 0, lim = +q.limit || 50;
      return { total: list.length, rows: list.slice(off, off + lim).map(asRow) };
    },
    async exportCsv(q) {
      needAdmin();
      const { rows } = await loadEverything();
      const head = ['Name', 'Roll Number', 'Phone', 'Stream', 'Category', 'Horizontal Reservation', 'Exam Date', 'Shift', 'Exam Time', 'Marks', 'Right', 'Wrong', 'Attempted', 'Unattempted', 'Accuracy %', 'Overall Rank (Stream)', 'Category Rank', 'Shift Rank', 'Horizontal Rank', 'Response URL'];
      const esc = v => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s) && isNaN(+s)) s = "'" + s; return /[",\n\t]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      return [head.join(',')].concat(filterRows(rows, q).map(asRow).map(r => [r.name, r.roll, r.contact, r.branch, E.EXAM.categoryLabels[r.category] || r.category, E.EXAM.horizontalLabels[r.horizontal] || r.horizontal, r.exam_date, r.shift || '', r.exam_time, r.marks, r.right_n, r.wrong_n, r.attempted, r.unattempted, r.accuracy, r.overall_rank, r.category_rank, r.exam_date && r.shift ? r.shift_rank : '', r.horizontal !== 'None' ? r.horizontal_rank : '', r.url].map(esc).join(','))).join('\n');
    },
    async deleteSubmission(id) {
      needAdmin();
      const { meta } = await loadEverything();
      await db.doc('scores/' + id).delete();
      const m = meta[id];
      if (m) { const c = clone(await readDoc('contacts/' + m.owner)); if (c.entries) { delete c.entries[id]; await db.doc('contacts/' + m.owner).set(c); } }
      return { ok: true };
    },
    async questions(q) {
      needAdmin();
      const { rows, meta } = await loadEverything();
      const { overrides } = await loadCfg();
      const branch = E.EXAM.branches.includes(q.branch) ? q.branch : E.EXAM.branches[0];
      const map = new Map();
      for (const r of rows) {
        if (r.branch !== branch || (q.date && r.examDate !== q.date) || (q.shift && +r.shift !== +q.shift)) continue;
        const m = meta[r.id]; if (!m || !m.responses) continue;
        m.responses.forEach(([qid, , chosenNo, chosenId, key], i) => {
          if (!qid) return;
          let s = map.get(qid);
          if (!s) { s = { qid, no: i + 1, date: r.examDate, shift: r.shift, sheets: 0, attempts: 0, right: 0, keys: {}, picks: {} }; map.set(qid, s); }
          s.sheets++; if (key) s.keys[key] = (s.keys[key] || 0) + 1;
          if (chosenNo != null) {
            s.attempts++; const pick = chosenId || '#' + chosenNo; s.picks[pick] = (s.picks[pick] || 0) + 1;
            const k = overrides[qid] && overrides[qid].type === 'key' ? overrides[qid].optionIds : (key ? key.split('|') : []);
            if (k.includes(String(pick))) s.right++;
          }
        });
      }
      return { branch, questions: [...map.values()].map(s => {
        const sk = Object.entries(s.keys).sort((a, b) => b[1] - a[1])[0], tp = Object.entries(s.picks).sort((a, b) => b[1] - a[1])[0];
        return { qid: s.qid, no: s.no, date: s.date, shift: s.shift, sheets: s.sheets, attempts: s.attempts, rightPct: s.attempts ? Math.round(s.right / s.attempts * 1000) / 10 : null, sheetKey: sk ? sk[0] : '', mostChosen: tp ? tp[0] : '', mostChosenPct: tp && s.attempts ? Math.round(tp[1] / s.attempts * 1000) / 10 : null, picks: s.picks, override: overrides[s.qid] || null };
      }).sort((a, b) => a.date.localeCompare(b.date) || a.shift - b.shift || a.no - b.no) };
    }
  };

  // ---------- views: student page, or #admin for the owner/editors ----------
  let adminStarted = false;
  function route() {
    const wantAdmin = location.hash === '#admin';
    const show = wantAdmin && isAdmin;
    document.getElementById('studentApp').classList.toggle('hide', show);
    document.getElementById('adminApp').classList.toggle('hide', !show);
    if (wantAdmin && !isAdmin) { history.replaceState(null, '', location.pathname + location.search); }
    if (show && !adminStarted && window.RP_ADMIN_START) { adminStarted = true; window.RP_ADMIN_START(); }
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', () => ready.then(route));
}
