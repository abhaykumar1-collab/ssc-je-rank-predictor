/* SSC JE Paper 2 Rank Predictor - admin dashboard */
{
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmt = n => n == null ? '–' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const CAT_COL = { General: '#0b5d63', EWS: '#8a9a1f', OBC: '#c2410c', SC: '#6d4bc1', ST: '#b07d0a' };
  const BR_COL = { Civil: '#0b5d63', Electrical: '#c2410c', Mechanical: '#6d4bc1', ECE: '#b07d0a', 'CS/IT': '#2f6fb3' };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtDate = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1] : (iso || '–'); };
  const fmtTs = ms => { const d = new Date(ms); return d.getDate() + ' ' + MONTHS[d.getMonth()] + ', ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const E = window.RankEngine.EXAM;

  async function call(url, opt) {
    const r = await fetch(url, opt);
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && !url.endsWith('login')) { showLogin(); throw new Error('Please log in.'); }
    if (!r.ok) throw new Error(j.message || 'Request failed.');
    return j;
  }
  const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const API = window.RP_ADMIN_API || {
    login: pw => call('api/admin/login', json('POST', { password: pw })),
    logout: () => call('api/admin/logout', { method: 'POST' }),
    stats: branch => call('api/admin/stats' + (branch ? '?branch=' + encodeURIComponent(branch) : '')),
    submissions: q => call('api/admin/submissions?' + new URLSearchParams(q)),
    csvUrl: q => 'api/admin/export.csv?' + new URLSearchParams(q),
    deleteSubmission: id => call('api/admin/submissions/' + id, { method: 'DELETE' }),
    settings: () => call('api/admin/settings'),
    saveSettings: s => call('api/admin/settings', json('PUT', s)),
    saveOverride: o => call('api/admin/overrides', json('PUT', o)),
    deleteOverride: qid => call('api/admin/overrides/' + encodeURIComponent(qid), { method: 'DELETE' }),
    questions: q => call('api/admin/questions?' + new URLSearchParams(q))
  };

  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600); }
  function opt(sel, v, label) { const o = document.createElement('option'); o.value = v; o.textContent = label ?? v; sel.append(o); }
  const brL = b => (E.branchLabels && E.branchLabels[b]) || b;
  for (const b of E.branches) { opt($('ovBranch'), b, brL(b)); opt($('sBranch'), b, brL(b)); opt($('qBranch'), b, brL(b)); }
  for (const c of E.categories) opt($('sCat'), c, E.categoryLabels[c]);
  for (const h of E.horizontals) opt($('sHor'), h, E.horizontalLabels[h]);
  const HOR_COL = { None: '#9aa5a8', OH: '#0b5d63', HH: '#c2410c', VH: '#6d4bc1', ExS: '#b07d0a' };
  const catL = c => E.categoryLabels[c] || c, horL = h => E.horizontalLabels[h] || h;

  // ---------- auth & tabs ----------
  function showLogin() {
    $('login').classList.remove('hide'); $('tabs').classList.add('hide'); $('logout').classList.add('hide');
    for (const s of ['overview', 'students', 'key', 'settings']) $(s).classList.add('hide');
    $('pw').focus();
  }
  function showApp() {
    $('login').classList.add('hide'); $('tabs').classList.remove('hide'); $('logout').classList.remove('hide');
    tab('overview');
  }
  $('loginForm').addEventListener('submit', async e => {
    e.preventDefault(); $('loginErr').classList.add('hide');
    try { await API.login($('pw').value); $('pw').value = ''; showApp(); }
    catch (err) { $('loginErr').textContent = err.message; $('loginErr').classList.remove('hide'); }
  });
  $('logout').addEventListener('click', async () => { try { await API.logout(); } catch (e) { /* ignore */ } showLogin(); });
  function tab(name) {
    for (const b of $('tabs').children) b.setAttribute('aria-selected', String(b.dataset.t === name));
    for (const s of ['overview', 'students', 'key', 'settings']) $(s).classList.toggle('hide', s !== name);
    ({ overview: loadOverview, students: () => loadSubs(0), key: loadKey, settings: loadSettings })[name]();
  }
  for (const b of $('tabs').children) b.addEventListener('click', () => tab(b.dataset.t));

  // ---------- overview ----------
  function barRows(items, max, colorOf, label, right) {
    if (!items.length) return '<p class="fine">No data yet.</p>';
    return items.map(it => `<div class="br"><span>${esc(label(it))}</span><div class="track"><i style="width:${max ? (it.n / max * 100) : 0}%;background:${colorOf(it)}"></i></div><span class="num">${right(it)}</span></div>`).join('');
  }
  function table(el, head, rows, numCols) {
    numCols = numCols || [];
    $(el).innerHTML = '<thead><tr>' + head.map((h, i) => `<th${numCols.includes(i) ? ' class="num"' : ''}>${esc(h)}</th>`).join('') + '</tr></thead><tbody>' +
      (rows.length ? rows.map(r => '<tr>' + r.map((c, i) => `<td${numCols.includes(i) ? ' class="num"' : ''}>${c}</td>`).join('') + '</tr>').join('') :
        `<tr><td colspan="${head.length}" class="fine">No data yet.</td></tr>`) + '</tbody>';
  }
  async function loadOverview() {
    const branch = $('ovBranch').value;
    let s;
    try { s = await API.stats(branch); } catch (e) { toast(e.message); return; }
    const v = s.visitors || {}, u = s.uploads || {}, st = s.students || {};
    const okRate = u.total ? Math.round((u.ok || 0) / u.total * 1000) / 10 : 0;
    $('kpis').innerHTML = `
      <div class="kpi"><span class="t">Rank predictor visitors</span><b>${fmt(v.unique_visitors || 0)}</b><span>${fmt(v.views || 0)} page views · ${fmt(s.visitorsToday || 0)} today</span></div>
      <div class="kpi"><span class="t">Response URL uploads</span><b>${fmt(u.total || 0)}</b><span>${fmt(u.ok || 0)} successful · ${fmt(u.failed || 0)} failed</span></div>
      <div class="kpi"><span class="t">Students ranked</span><b>${fmt(st.n || 0)}</b><span>${fmt(st.last24h || 0)} in the last 24 hours</span></div>
      <div class="kpi"><span class="t">Upload success rate</span><b>${fmt(okRate)}%</b><span>${fmt(u.last24h || 0)} uploads in the last 24 hours</span></div>`;
    const bmax = Math.max(0, ...s.byBranch.map(x => x.n));
    $('byBranch').innerHTML = barRows(s.byBranch, bmax, x => BR_COL[x.branch] || 'var(--teal)', x => x.branch, x => fmt(x.n));
    $('byBranch').insertAdjacentHTML('beforeend', s.byBranch.length ? '<p class="fine">' + s.byBranch.map(x => `${esc(x.branch)}: average ${fmt(x.avg)}, top ${fmt(x.top)}`).join(' · ') + '</p>' : '');
    const cats = E.categories.map(c => s.byCategory.find(x => x.category === c) || { category: c, n: 0, avg: null, top: null });
    const cmax = Math.max(0, ...cats.map(x => x.n));
    $('byCategory').innerHTML = barRows(cats, cmax, x => CAT_COL[x.category], x => catL(x.category), x => fmt(x.n));
    const hors = E.horizontals.map(h => (s.byHorizontal || []).find(x => x.horizontal === h) || { horizontal: h, n: 0 });
    const hmax = Math.max(0, ...hors.map(x => x.n));
    $('byHorizontal').innerHTML = barRows(hors, hmax, x => HOR_COL[x.horizontal], x => horL(x.horizontal), x => fmt(x.n));
    table('byShift', ['Exam date', 'Shift', 'Students', 'Average marks', 'Top marks'],
      s.byDateShift.map(r => [r.exam_date ? esc(fmtDate(r.exam_date)) : 'Not on sheet', r.shift ? 'Shift ' + esc(r.shift) : '–', fmt(r.n), fmt(r.avg), fmt(r.top)]), [2, 3, 4]);
    $('distFor').textContent = branch ? branch : 'all branches (pick a branch for a meaningful rank view)';
    $('legend').innerHTML = E.categories.map(c => `<span><i style="background:${CAT_COL[c]}"></i>${catL(c)}</span>`).join('');
    const dmax = Math.max(0, ...s.distribution.map(b => b.n));
    let above = 0;
    $('dist').innerHTML = s.distribution.length ? s.distribution.map(b => {
      const segs = E.categories.map(c => b.byCat[c] ? `<i title="${c}: ${b.byCat[c]}" style="width:${b.byCat[c] / dmax * 100}%;background:${CAT_COL[c]}"></i>` : '').join('');
      const rank = above + 1; above += b.n;
      return `<div class="br"><span>${b.lo === 285 ? '285–300' : b.lo + ' – ' + (b.hi - 1)}</span><div class="track">${segs}</div><span class="num" title="Overall rank at the top of this band">${fmt(b.n)}${b.n ? ' · #' + fmt(rank) : ''}</span></div>`;
    }).join('') : '<p class="fine">No data yet.</p>';
    table('rankAt', ['Marks', 'Overall rank', ...E.categories.map(c => catL(c) + ' rank')],
      s.rankAtMarks.map(r => [fmt(r.marks), fmt(r.overall), ...E.categories.map(c => fmt(r[c]))]), [0, 1, 2, 3, 4, 5, 6]);
    table('top', ['Name', 'Roll no.', 'Phone', 'Stream', 'Category', 'Horizontal', 'Exam', 'Marks', 'Overall rank', 'Category rank'],
      s.top.map(r => [esc(r.name || '–'), esc(r.roll || '–'), esc(r.contact), esc(r.branch), esc(catL(r.category)), esc(r.horizontal === 'None' ? '–' : horL(r.horizontal)), examCell(r), '<b>' + fmt(r.marks) + '</b>', fmt(r.overall_rank), fmt(r.category_rank)]), [7, 8, 9]);
    const days = {};
    for (const d of s.daily) days[d.day] = { day: d.day, uniq: d.uniq, views: d.views, up: 0, ok: 0 };
    for (const d of s.dailyUploads) { days[d.day] = days[d.day] || { day: d.day, uniq: 0, views: 0 }; days[d.day].up = d.n; days[d.day].ok = d.ok; }
    table('daily', ['Day', 'Visitors', 'Page views', 'Uploads', 'Successful'],
      Object.values(days).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 30).map(d => [esc(fmtDate(d.day)), fmt(d.uniq), fmt(d.views), fmt(d.up || 0), fmt(d.ok || 0)]), [1, 2, 3, 4]);
    const reasons = { NO_CONSENT: 'Consent not given', NO_STREAM: 'Stream not detected', BAD_URL: 'Not an SSC response link', FETCH_FAILED: 'Link could not be opened', NO_QUESTIONS: 'Not a response sheet', NO_ANSWER_KEY: 'No answer key on sheet', BRANCH_MISMATCH: 'Wrong branch selected', BAD_FIELDS: 'Missing details', BAD_CONTACT: 'Invalid contact no.' };
    table('errors', ['Reason', 'Count'], s.uploadErrors.map(r => [esc(reasons[r.error] || r.error), fmt(r.n)]), [1]);
  }
  $('ovBranch').addEventListener('change', loadOverview);
  $('refresh').addEventListener('click', loadOverview);

  function examCell(r) { return r.exam_date ? esc(fmtDate(r.exam_date)) + (r.shift ? ' · S' + esc(r.shift) : '') : '–'; }

  // ---------- students ----------
  let offset = 0; const LIMIT = 50;
  function subQuery() {
    const q = { q: $('sq').value.trim(), branch: $('sBranch').value, category: $('sCat').value, horizontal: $('sHor').value, date: $('sDate').value, shift: $('sShift').value, sort: $('sSort').value };
    for (const k of Object.keys(q)) if (!q[k]) delete q[k];
    return q;
  }
  async function loadSubs(off) {
    offset = Math.max(0, off);
    const q = subQuery();
    if (API.csvUrl) $('csv').href = API.csvUrl(q);
    let d;
    try { d = await API.submissions({ ...q, offset, limit: LIMIT }); } catch (e) { toast(e.message); return; }
    table('subs', ['Name', 'Roll no.', 'Phone', 'Stream', 'Category', 'Horizontal', 'Exam', 'Marks', 'R / W / Skip', 'Overall rank', 'Category rank', 'Shift rank', 'Horizontal rank', 'Updated', ''],
      d.rows.map(r => [esc(r.name || '–'), esc(r.roll || '–'), esc(r.contact), esc(r.branch), esc(catL(r.category)), esc(r.horizontal && r.horizontal !== 'None' ? horL(r.horizontal) : '–'), examCell(r),
        '<b>' + fmt(r.marks) + '</b>', `${r.right_n} / ${r.wrong_n} / ${r.unattempted}`, fmt(r.overall_rank), fmt(r.category_rank), r.exam_date && r.shift ? fmt(r.shift_rank) : '–', r.horizontal && r.horizontal !== 'None' ? fmt(r.horizontal_rank) : '–',
        '<small>' + esc(fmtTs(r.updated_at)) + '</small>', `<div class="row-actions"><button type="button" data-del="${esc(r.id)}" data-name="${esc(r.name || r.roll || r.id)}">Delete</button></div>`]), [7, 9, 10, 11, 12]);
    $('pinfo').textContent = d.total ? `${offset + 1}–${Math.min(offset + LIMIT, d.total)} of ${fmt(d.total)}` : '0 students';
    $('prev').disabled = offset === 0; $('next').disabled = offset + LIMIT >= d.total;
  }
  let pendingDel = null;
  $('subs').addEventListener('click', async e => {
    const b = e.target.closest('button[data-del]'); if (!b) return;
    if (pendingDel !== b) { // two-step delete: first click arms, second confirms
      if (pendingDel) pendingDel.textContent = 'Delete';
      pendingDel = b; b.textContent = 'Click again to delete'; return;
    }
    try { await API.deleteSubmission(b.dataset.del); toast('Deleted ' + b.dataset.name); pendingDel = null; loadSubs(offset); } catch (err) { toast(err.message); }
  });
  let sqT;
  $('sq').addEventListener('input', () => { clearTimeout(sqT); sqT = setTimeout(() => loadSubs(0), 300); });
  for (const id of ['sBranch', 'sCat', 'sHor', 'sDate', 'sShift', 'sSort']) $(id).addEventListener('change', () => loadSubs(0));
  $('prev').addEventListener('click', () => loadSubs(offset - LIMIT));
  $('next').addEventListener('click', () => loadSubs(offset + LIMIT));
  if (API.exportCsv) $('csv').addEventListener('click', async e => {
    e.preventDefault();
    try { await navigator.clipboard.writeText(await API.exportCsv(subQuery())); toast('CSV copied - paste it into a spreadsheet'); } catch (err) { toast('Could not copy: ' + err.message); }
  });

  // ---------- answer key ----------
  const TYPE_LABEL = { key: 'Correct option changed', bonus: 'Bonus to all', drop: 'Dropped' };
  // New SSC sheets (cbexams) have no Question IDs: questions are keyed by stream | date | shift | Q.No
  const qName = qid => { const p = String(qid).split('|'); return p[0] === 'cbx' ? `${p[1]} · ${p[2] === 'NA' ? 'date ?' : fmtDate(p[2])} · Shift ${p[3]} · Q${p[4]}` : String(qid); };
  const optName = id => /^#\d+$/.test(id) ? 'Option ' + id.slice(1) : id;
  function renderOverrides(ov) {
    const rows = Object.entries(ov || {}).sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    table('ovList', ['Question ID', 'Action', 'Correct Option ID(s)', 'Note', 'Updated', ''],
      rows.map(([qid, o]) => [esc(qName(qid)), esc(TYPE_LABEL[o.type]), esc(o.optionIds.map(optName).join(', ') || '–'), esc(o.note || ''), '<small>' + esc(fmtTs(o.updatedAt)) + '</small>',
        `<div class="row-actions"><button type="button" data-unov="${esc(qid)}">Remove</button></div>`]));
    if (!rows.length) $('ovList').querySelector('td').textContent = 'No corrections yet. Marks follow the key on each response sheet.';
  }
  async function loadKey() {
    try { const d = await API.settings(); renderOverrides(d.overrides); } catch (e) { toast(e.message); }
    loadQuestions();
  }
  let qData = [];
  async function loadQuestions() {
    const q = { branch: $('qBranch').value, date: $('qDate').value, shift: $('qShift').value };
    for (const k of Object.keys(q)) if (!q[k]) delete q[k];
    try { qData = (await API.questions(q)).questions; } catch (e) { toast(e.message); return; }
    renderQuestions();
  }
  function renderQuestions() {
    const list = [...qData];
    if ($('qSort').value === 'low') list.sort((a, b) => (a.rightPct ?? 101) - (b.rightPct ?? 101));
    table('qs', ['Exam', 'Q. no.', 'Question', 'Attempts', 'Right %', 'Key on sheet', 'Most chosen', 'Status', ''],
      list.map(x => {
        const low = x.rightPct != null && x.rightPct < 25 && x.attempts >= 5;
        const status = x.override ? `<span class="pill ok">${esc(TYPE_LABEL[x.override.type])}</span>` : (low ? '<span class="pill warn">Check key</span>' : '');
        const cbx = String(x.qid).startsWith('cbx|');
        return [esc(fmtDate(x.date)) + ' · S' + esc(x.shift), esc(x.no), cbx ? '<small>' + esc(qName(x.qid)) + '</small>' : esc(x.qid), fmt(x.attempts), x.rightPct == null ? '–' : fmt(x.rightPct) + '%', esc(x.sheetKey.split('|').map(optName).join(', ') || '–'),
          x.mostChosen ? esc(optName(x.mostChosen)) + ' <small>(' + fmt(x.mostChosenPct) + '%)</small>' : '–', status,
          `<div class="row-actions">${x.mostChosen && (cbx ? /^#[1-9]$/.test(x.mostChosen) : !x.mostChosen.startsWith('#')) ? `<button type="button" data-fill="${esc(x.qid)}" data-ids="${esc(cbx ? x.mostChosen.slice(1) : x.mostChosen)}">Use most chosen</button>` : ''}<button type="button" data-fill="${esc(x.qid)}" data-type="bonus">Bonus</button><button type="button" data-fill="${esc(x.qid)}" data-type="drop">Drop</button></div>`];
      }), [1, 3, 4]);
  }
  $('qs').addEventListener('click', e => {
    const b = e.target.closest('button[data-fill]'); if (!b) return;
    $('oQid').value = b.dataset.fill; $('oType').value = b.dataset.type || 'key'; $('oIds').value = b.dataset.ids || '';
    $('ovForm').scrollIntoView({ block: 'center' }); $('oNote').focus();
    toast('Check the details, then click Save & re-score');
  });
  $('ovList').addEventListener('click', async e => {
    const b = e.target.closest('button[data-unov]'); if (!b) return;
    try { const r = await API.deleteOverride(b.dataset.unov); renderOverrides(r.overrides); toast('Removed. Re-scored ' + fmt(r.rescored) + ' results.'); loadQuestions(); } catch (err) { toast(err.message); }
  });
  $('oType').addEventListener('change', () => { $('oIds').disabled = $('oType').value !== 'key'; });
  $('ovForm').addEventListener('submit', async e => {
    e.preventDefault(); $('ovErr').classList.add('hide');
    try {
      const r = await API.saveOverride({ qid: $('oQid').value.trim(), type: $('oType').value, optionIds: $('oIds').value, note: $('oNote').value });
      renderOverrides(r.overrides); toast('Saved. Re-scored ' + fmt(r.rescored) + ' results.');
      $('oQid').value = ''; $('oIds').value = ''; $('oNote').value = '';
      loadQuestions();
    } catch (err) { $('ovErr').textContent = err.message; $('ovErr').classList.remove('hide'); }
  });
  $('qLoad').addEventListener('click', loadQuestions);
  for (const id of ['qBranch', 'qDate', 'qShift']) $(id).addEventListener('change', loadQuestions);
  $('qSort').addEventListener('change', renderQuestions);

  // ---------- settings ----------
  const CUT_GROUPS = [...E.categories, ...E.horizontals.filter(h => h !== 'None')];
  const VK = ['SC', 'ST', 'OBC', 'EWS', 'UR'], CK = ['SC', 'ST', 'OBC', 'EWS', 'UR', 'OH', 'HH'];
  function renderDepts(st) {
    const ov = st.deptOverrides || {};
    const inp = (id, kind, k, def) => { const v = ov[id] && ov[id][kind] && ov[id][kind][k]; return `<td><input type="number" step="0.01" min="0" data-d="${esc(id)}" data-kind="${kind}" data-k="${k}" value="${v == null ? '' : esc(v)}" placeholder="${def == null ? '' : esc(def)}" aria-label="${esc(id)} ${kind} ${k}" style="min-width:78px;min-height:38px;padding:6px"></td>`; };
    $('depts').innerHTML = '<thead><tr><th>Department / post</th><th>Streams</th>' + VK.map(k => `<th class="num">Vac ${k}</th>`).join('') + CK.map(k => `<th class="num">Cut-off ${k}</th>`).join('') + '</tr></thead><tbody>' +
      E.departments.map(d => `<tr><td><b>${esc(d.dept)}</b><br><small>${esc(d.post)}${d.maleOnly ? ' · male only' : ''}${d.code2025 ? ' · 2025 code ' + esc(d.code2025) : ' · new in 2026'}</small></td><td><small>${esc(d.streams.join(', '))}</small></td>` +
        VK.map(k => inp(d.id, 'vac', k, d.vac[k])).join('') + CK.map(k => inp(d.id, 'cut', k, d.ref[k])).join('') + '</tr>').join('') + '</tbody>';
  }
  function readDepts() {
    const out = {};
    for (const i of document.querySelectorAll('#depts input[data-d]')) {
      if (i.value === '') continue;
      const d = out[i.dataset.d] = out[i.dataset.d] || { vac: {}, cut: {} };
      d[i.dataset.kind][i.dataset.k] = +i.value;
    }
    return out;
  }
  function renderProjection(st) {
    $('totals').innerHTML = E.branches.map(b => `<div class="f"><label for="tot-${b}">${b}: candidates in Paper II</label><input type="number" min="0" step="1" id="tot-${b}" value="${st.totals && st.totals[b] ? esc(st.totals[b]) : ''}"></div>`).join('');
    $('cutoffs').innerHTML = '<thead><tr><th>Stream</th>' + CUT_GROUPS.map(g => `<th class="num">${esc(g === 'General' ? 'UR' : g)}</th>`).join('') + '</tr></thead><tbody>' +
      E.branches.map(b => '<tr><td>' + b + '</td>' + CUT_GROUPS.map(g => { const v = st.cutoffs && st.cutoffs[b] && st.cutoffs[b][g]; return `<td><input type="number" step="0.01" min="0" max="300" aria-label="${b} ${g} cut-off" data-b="${b}" data-g="${g}" value="${v == null ? '' : esc(v)}" style="min-width:76px;min-height:40px;padding:6px 8px"></td>`; }).join('') + '</tr>').join('') + '</tbody>';
  }
  async function loadSettings() {
    let d; try { d = await API.settings(); } catch (e) { toast(e.message); return; }
    const s = d.settings;
    $('stTitle').value = s.examTitle; $('stCorrect').value = s.marking.correct; $('stWrong').value = s.marking.wrong; $('stUploads').checked = !!s.acceptUploads;
    for (const k of E.shifts) $('ss' + k).value = (s.shiftStarts[k] || '').padStart(5, '0');
    renderProjection(s);
    renderDepts(s);
    $('adminTitle').textContent = s.examTitle;
  }
  $('setForm').addEventListener('submit', async e => {
    e.preventDefault();
    const body = {
      examTitle: $('stTitle').value.trim() || 'SSC JE Paper 2',
      marking: { correct: +$('stCorrect').value, wrong: +$('stWrong').value },
      acceptUploads: $('stUploads').checked,
      deptOverrides: readDepts(),
      totals: Object.fromEntries(E.branches.map(b => [b, $('tot-' + b).value])),
      cutoffs: Object.fromEntries(E.branches.map(b => [b, Object.fromEntries([...document.querySelectorAll('#cutoffs input[data-b="' + b + '"]')].filter(i => i.value !== '').map(i => [i.dataset.g, +i.value]))])),
      shiftStarts: Object.fromEntries(E.shifts.map(k => [k, $('ss' + k).value]).filter(x => x[1]))
    };
    if (!(body.marking.correct > 0) || !(body.marking.wrong >= 0)) { $('setMsg').textContent = 'Marking scheme needs a positive mark for correct answers.'; return; }
    try { const r = await API.saveSettings(body); $('setMsg').textContent = 'Saved' + (r.rescored ? ' and re-scored ' + fmt(r.rescored) + ' results.' : '.'); loadSettings(); }
    catch (err) { $('setMsg').textContent = err.message; }
  });

  // start: try the dashboard, fall back to login
  const start = async () => { try { await API.settings(); showApp(); } catch (e) { showLogin(); } };
  if (window.RP_ADMIN_DEFER) window.RP_ADMIN_START = start; else start();
}
