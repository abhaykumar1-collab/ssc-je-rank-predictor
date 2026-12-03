/* SSC JE Paper 2 Rank Predictor - student page */
{
  const DEMO = window.RP_MODE === 'demo';
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmt = n => n == null ? '–' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const fmtDate = (iso, withDay) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); if (!m) return iso || 'Not on sheet';
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return (withDay ? DAYS[d.getDay()] + ', ' : '') + (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1];
  };
  const to12 = hhmm => { const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || ''); if (!m) return ''; let h = +m[1]; const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + m[2] + ' ' + ap; };

  async function call(url, opt) {
    let r;
    try { r = await fetch(url, opt); } catch (e) { throw new Error('Could not reach the server. Check your internet connection and try again.'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const err = new Error(j.message || 'The server returned an error (' + r.status + '). Please try again.'); err.code = j.error; err.status = r.status; throw err; }
    return j;
  }
  const API = window.RP_API || {
    config: () => call('api/config'),
    predict: body => call('api/predict', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    result: token => call('api/result/' + encodeURIComponent(token)),
    visit: () => call('api/visit', { method: 'POST' })
  };

  let cfg = null, fileHtml = null, useFile = false;
  const brLabel = b => (cfg && cfg.branchLabels && cfg.branchLabels[b]) || (RankEngine.EXAM.branchLabels || {})[b] || b;
  const catLabel = c => (cfg && cfg.categoryLabels && cfg.categoryLabels[c]) || c;
  const horLabel = h => (cfg && cfg.horizontalLabels && cfg.horizontalLabels[h]) || h;

  function store(k, v) { try { if (v === undefined) return localStorage.getItem('rp_' + k); localStorage.setItem('rp_' + k, v); } catch (e) { return null; } }
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2400); }
  function opt(sel, v, label) { const o = document.createElement('option'); o.value = v; o.textContent = label; sel.append(o); }

  function setupForm() {
    $('examTag').textContent = cfg.examTitle || 'SSC JE Paper 2';
    $('liveTag').textContent = (cfg.examTitle || 'SSC JE Paper 2');
    for (const c of cfg.categories) opt($('category'), c, catLabel(c));
    for (const b of cfg.branches) opt($('branch'), b, brLabel(b));
    for (const h of cfg.horizontals) opt($('horizontal'), h, horLabel(h));
    const keep = { category: cfg.categories, branch: cfg.branches, horizontal: cfg.horizontals };
    for (const k of Object.keys(keep)) { const v = store(k); if (v && keep[k].includes(v)) $(k).value = v; }

    if (DEMO) { $('paste').classList.add('hide'); $('url').style.borderRadius = '10px'; }
    // Backup: upload the saved response sheet page (shown only when the admin switches it on)
    if (cfg.acceptUploads && !DEMO) {
      $('fileBox').classList.remove('hide');
      $('showFile').addEventListener('click', () => {
        useFile = $('fileWrap').classList.toggle('hide') === false;
        $('showFile').textContent = useFile ? 'Use the answer key URL instead' : 'Link not opening? Upload the saved response sheet page instead';
      });
      $('file').addEventListener('change', () => {
        const f = $('file').files[0]; fileHtml = null; $('drop').classList.remove('has');
        if (!f) return;
        if (f.size > 4 * 1024 * 1024) { showErr('That file is too large. Save the page as "Webpage, HTML only" and try again.'); return; }
        const rd = new FileReader();
        rd.onload = () => { fileHtml = String(rd.result); $('drop').classList.add('has'); $('fileHint').textContent = 'Selected: ' + f.name; $('file').removeAttribute('aria-invalid'); };
        rd.onerror = () => showErr('Could not read that file. Please choose it again.');
        rd.readAsText(f);
      });
    }
    $('paste').addEventListener('click', async () => {
      try { const t = await navigator.clipboard.readText(); if (t) { $('url').value = t.trim(); $('url').removeAttribute('aria-invalid'); } }
      catch (e) { $('url').focus(); toast('Press Ctrl+V (or long-press → Paste) to paste your link'); }
    });
    $('f').addEventListener('submit', onSubmit);
    for (const el of document.querySelectorAll('#f input, #f select')) el.addEventListener('input', () => { el.removeAttribute('aria-invalid'); el.closest('.consent')?.removeAttribute('aria-invalid'); });
  }

  function showErr(msg) { const e = $('err'); e.textContent = msg; e.classList.remove('hide'); }
  function clearErr() { $('err').classList.add('hide'); }

  let stepTimer;
  function busy(on) {
    $('go').disabled = on; $('go').textContent = on ? 'Calculating…' : 'Calculate my rank';
    const st = $('steps'); st.classList.toggle('hide', !on);
    const spans = [...st.children]; clearInterval(stepTimer);
    spans.forEach(s => s.className = '');
    if (on) { let i = 0; spans[0].className = 'on'; stepTimer = setInterval(() => { if (i < spans.length - 1) { spans[i].className = 'done'; spans[++i].className = 'on'; } }, 1300); }
  }

  async function onSubmit(ev) {
    ev.preventDefault(); clearErr();
    const body = {
      url: $('url').value.trim(), contact: $('contact').value.trim(), category: $('category').value,
      branch: $('branch').value, horizontal: $('horizontal').value || 'None', consent: $('consent').checked
    };
    const bad = [];
    if (useFile) { if (!fileHtml) bad.push($('file')); }
    else if (!RankEngine.isResponseUrl(body.url)) bad.push($('url'));
    if (!RankEngine.validateContact(body.contact)) bad.push($('contact'));
    if (!body.category) bad.push($('category'));
    if (!body.consent) bad.push($('consent'));
    bad.forEach(el => { el.setAttribute('aria-invalid', 'true'); if (el.id === 'consent') el.closest('.consent').setAttribute('aria-invalid', 'true'); });
    if (bad.length) {
      bad[0].focus();
      const first = bad[0].id;
      showErr(first === 'url' ? 'Please paste your answer key URL (it starts with https://sscexams.cbexams.com).' :
        first === 'file' ? 'Please choose your saved response sheet file.' :
        first === 'contact' ? 'Please enter a valid 10-digit phone number.' :
        first === 'category' ? 'Please select your category.' : 'Please tick the consent box to continue.');
      return;
    }
    if (useFile) body.html = fileHtml;
    store('category', body.category); store('branch', body.branch); store('horizontal', body.horizontal);
    busy(true);
    try {
      const res = await API.predict(body);
      if (!DEMO && res.token) history.replaceState(null, '', '?r=' + encodeURIComponent(res.token) + '#predictor');
      render(res);
    } catch (e) {
      showErr(e.message);
      if (e.code === 'NO_STREAM') $('branch').setAttribute('aria-invalid', 'true');
    } finally { busy(false); }
  }

  // ---------- result ----------
  const STATUS = {
    likely: '✓ Likely qualifying', borderline: '≈ Borderline', below_cutoff: '✕ Below expected cut-off',
    above_min: '✓ Above minimum qualifying marks', below_min: '✕ Below minimum qualifying marks'
  };
  function rankCard(title, r, main) {
    if (!r) return '';
    const pct = Math.max(0, Math.min(100, r.betterThanPct || 0));
    return `<div class="rk${main ? ' main' : ''}"><span class="t">${esc(title)}</span>
      <span class="v">${fmt(r.rank)} <small>/ ${fmt(r.of)}</small></span>
      <span class="p">Better than ${fmt(pct)}% of students who checked</span>
      <div class="meter" aria-hidden="true"><i style="width:${pct}%"></i></div></div>`;
  }
  const DSTATUS = { likely: 'Likely', borderline: 'Borderline', unlikely: 'Unlikely', no_data: 'No past data', no_vacancy: 'No vacancy for your category' };
  const DCLASS = { likely: 'likely', borderline: 'borderline', unlikely: 'below_cutoff', no_data: '', no_vacancy: '' };
  const VSTATUS = { within: 'within the vacancies', borderline: 'around the last vacancies', outside: 'beyond the vacancies' };
  function departmentsHtml(e, dp) {
    if (!dp || !dp.rows || !dp.rows.length) return '';
    const sm = dp.summary, catName = catLabel(e.category);
    const ownCat = sm.category === 'UR' ? 'UR' : sm.category;
    const lines = [`Vacancies open to ${esc(brLabel(e.branch))} in 2026: <b>${fmt(sm.vacTotal)}</b> (${esc(ownCat)}: ${fmt(sm.vacCategory)}${sm.category !== 'UR' ? ', UR: ' + fmt(sm.vacUR) : ''}).`];
    if (sm.categoryRange) lines.push(`Your projected ${esc(catName)} rank, ~${fmt(sm.categoryRange.low)}–${fmt(sm.categoryRange.high)}, is <b>${esc(VSTATUS[sm.categoryStatus])}</b> for ${esc(catName)} (${fmt(sm.vacCategory)}).`);
    if (sm.overallRange) lines.push(`Your projected overall rank, ~${fmt(sm.overallRange.low)}–${fmt(sm.overallRange.high)}, is <b>${esc(VSTATUS[sm.urStatus])}</b> for UR seats (${fmt(sm.vacUR)}).`);
    if (!sm.overallRange) lines.push('A comparison of your projected rank with these vacancies appears once enough students have checked.');
    const likely = dp.rows.filter(r => r.status === 'likely').map(r => r.dept.replace(/^.*\((\w+)\)$/, '$1') + ' ' + r.post.replace(/^JE \((.*)\)$/, '$1'));
    const rows = dp.rows.map(r => `<tr><td><b>${esc(r.dept)}</b>${r.maleOnly ? '<br><small class="fine">Male candidates only</small>' : ''}</td><td>${esc(r.post)}</td>
      <td class="num">${fmt(r.vacCat)}${ownCat !== 'UR' ? ' <small>/ ' + fmt(r.vacUR) + ' UR</small>' : ''}</td>
      <td class="num">${r.cutoff == null ? '–' : fmt(r.cutoff) + ' <small>' + (r.cutoffSource === '2025' ? '(2025)' : '(expected)') + '</small>'}</td>
      <td><span class="status small ${DCLASS[r.status]}">${esc(DSTATUS[r.status])}</span></td></tr>`).join('');
    return `<div class="sec"><h2>Expected department <em>${esc(brLabel(e.branch))} · ${esc(catName)}</em></h2>
      ${likely.length ? `<p class="dep-top">Most likely: <b>${esc(likely.slice(0, 3).join(', '))}</b></p>` : ''}
      <div class="note" style="margin:0 0 12px">${lines.join('<br>')}</div>
      <div class="scroll"><table class="stack">
        <thead><tr><th>Department</th><th>Post</th><th class="num">Vacancies (${esc(ownCat)})</th><th class="num">Cut-off (${esc(e.horizontal && e.horizontal !== 'None' ? e.horizontal : ownCat)})</th><th>Chance</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
      <p class="fine">Chance compares your marks with each department's cut-off for your category (a reserved-category candidate can also get an unreserved seat, so the easier of the two is used): Likely = 10+ marks above, Borderline = within 10. "(2025)" cut-offs are the Paper II marks of the last candidate selected in 2025, when selection used Paper I + Paper II, so treat them as a guide. Your final department also depends on the preference order you submit to SSC. Vacancies: SSC JE 2026 revised tentative vacancies.</p>
    </div>`;
  }
  function avgCell(label, r, mine) {
    if (!r || r.average == null) return '';
    const d = Math.round((mine - r.average) * 100) / 100;
    return `<div><span>${esc(label)}</span><b>${fmt(r.average)}</b><em class="${d >= 0 ? 'good' : 'bad'}">${d >= 0 ? '▲ ' + fmt(d) + ' more' : '▼ ' + fmt(-d) + ' less'} than average</em></div>`;
  }

  function render(r) {
    const e = r.exam, p = r.performance, t = p.total, k = r.ranks, q = r.qualifying, pr = r.projection;
    for (const key of ['bonus', 'dropped', 'noKey']) t[key] = p.sections.reduce((a, s) => a + (s[key] || 0), 0);
    const extra = [];
    if (t.bonus) extra.push(t.bonus + ' bonus question' + (t.bonus > 1 ? 's' : '') + ' (marks given to all)');
    if (t.dropped) extra.push(t.dropped + ' dropped question' + (t.dropped > 1 ? 's' : '') + ' (not counted)');
    if (t.noKey) extra.push(t.noKey + ' attempted question' + (t.noKey > 1 ? 's' : '') + ' without an answer key yet (not counted)');
    const shiftLabel = e.shift ? 'Shift ' + e.shift + (e.examTime ? ' · ' + e.examTime : (cfg.shiftStarts[e.shift] ? ' · ' + to12(cfg.shiftStarts[e.shift]) : '')) : 'Not on sheet';
    const hasH = e.horizontal && e.horizontal !== 'None';
    const secRows = p.sections.map(s => `<tr><td>${esc(s.label)}</td><td class="num">${s.total}</td><td class="num">${s.attempted}</td><td class="num">${s.unattempted}</td><td class="num good">${s.right}</td><td class="num bad">${s.wrong}</td><td class="num"><b>${fmt(s.marks)}</b></td></tr>`).join('');
    const meritValue = pr ? `${fmt(pr.low)} – ${fmt(pr.high)} <small>of ~${fmt(pr.total)}</small>` : `${fmt(k.overall.rank)} <small>/ ${fmt(k.overall.of)}</small>`;
    const meritNote = pr ? `Projected from ${fmt(pr.sample)} ${esc(brLabel(e.branch))} students who have checked so far.` : `Rank among ${fmt(k.overall.of)} ${esc(brLabel(e.branch))} student${k.overall.of === 1 ? '' : 's'} who have checked so far. A rank range among all candidates appears once enough students have checked.`;
    const cutGroup = hasH ? horLabel(e.horizontal) : catLabel(e.category);
    const nRanks = 2 + (k.shift ? 1 : 0) + (k.horizontal ? 1 : 0);

    $('resultView').innerHTML = `
      <div class="res-head"><div><h2>${r.sample ? 'Sample Result' : 'Your Result'}</h2><p>${r.sample ? 'Demo preview: not your real marks' : 'Live scorecard based on the official response sheet'}${e.candidate ? ' · ' + esc(e.candidate) : ''}${e.roll ? ' · Roll no. ' + esc(e.roll) : ''}</p></div>
        <button class="btn ghost small" id="again" type="button">↺ Run another</button></div>
      <div class="slip" style="border-top:1px solid var(--rule);border-radius:14px">
        ${(r.notices || []).map(n => `<div class="note">${esc(n)}</div>`).join('')}
        <div class="score">
          <div class="big"><span class="l" style="margin:0 0 6px">Your total marks</span><span class="n">${fmt(t.marks)} <small>/ ${fmt(p.maxMarks)}</small></span><span class="l">Paper II · +${p.marking.correct} / −${p.marking.wrong} · ${t.total} Qs</span></div>
          <div class="tiles">
            <div class="tile"><b class="good">${t.right}</b><span>Correct</span></div>
            <div class="tile"><b class="bad">${t.wrong}</b><span>Wrong</span></div>
            <div class="tile"><b>${t.unattempted}</b><span>Skipped</span></div>
            <div class="tile"><b>${fmt(t.accuracy)}%</b><span>Accuracy</span></div>
          </div>
        </div>
        <dl class="info">
          <div><dt>Category</dt><dd>${esc(catLabel(e.category))}</dd></div>
          <div><dt>Stream</dt><dd>${esc(brLabel(e.branch))}</dd></div>
          <div><dt>Horizontal Reservation</dt><dd>${esc(horLabel(e.horizontal || 'None'))}</dd></div>
        </dl>

        <div class="merit">
          <div><span class="t">Predicted merit rank (${esc(brLabel(e.branch))})</span><div class="v">${meritValue}</div><div class="n">${meritNote}</div></div>
          <span class="status ${esc(q.status)}">${esc(STATUS[q.status] || '')}</span>
        </div>

        <div class="sec"><h2>Cut-off status <em>${esc(brLabel(e.branch))} · ${esc(cutGroup)}</em></h2>
          <div class="cut">
            <div><span>Your marks</span><b>${fmt(t.marks)}</b></div>
            <div><span>Expected cut-off (${esc(cutGroup)})</span><b>${q.cutoff == null ? '–' : fmt(q.cutoff)}</b>${q.cutoff == null ? '<em>Not announced yet</em>' : `<em class="${q.margin >= 0 ? 'good' : 'bad'}">${q.margin >= 0 ? fmt(q.margin) + ' above' : fmt(-q.margin) + ' below'}</em>`}</div>
            <div><span>SSC minimum qualifying marks</span><b>${fmt(q.minimum)}</b><em>${q.minimumPct}% of ${fmt(p.maxMarks)}</em></div>
          </div>
        </div>

        ${departmentsHtml(e, r.departments)}

        <div class="sec"><h2>Rank among students who checked <em>updates live</em></h2>
          <div class="ranks${nRanks === 4 ? ' four' : ''}">
            ${rankCard('Overall rank (' + brLabel(e.branch) + ')', k.overall, true)}
            ${rankCard('Category rank (' + catLabel(e.category) + ')', k.category)}
            ${k.shift ? rankCard('Shift rank (' + fmtDate(e.examDate) + ', Shift ' + e.shift + ')', k.shift) : ''}
            ${k.horizontal ? rankCard(horLabel(e.horizontal) + ' rank', k.horizontal) : ''}
          </div>
          <div class="avg">
            ${avgCell('All ' + brLabel(e.branch) + ' students', k.overall, t.marks)}
            ${avgCell(catLabel(e.category) + ' students', k.category, t.marks)}
            ${avgCell('Your shift', k.shift, t.marks)}
          </div>
          <p class="fine">${DEMO ? '' : 'Open your result link again later to see your updated rank.'}</p>
        </div>

        <div class="sec"><h2>SSC Exam Response Sheet</h2>
          <div class="scroll"><table class="stack">
            <thead><tr><th>Section</th><th class="num">Total</th><th class="num">Attempted</th><th class="num">NA</th><th class="num">Right</th><th class="num">Wrong</th><th class="num">Marks</th></tr></thead>
            <tbody>${secRows}<tr class="tot"><td>Total</td><td class="num">${t.total}</td><td class="num">${t.attempted}</td><td class="num">${t.unattempted}</td><td class="num">${t.right}</td><td class="num">${t.wrong}</td><td class="num">${fmt(t.marks)}</td></tr></tbody>
          </table></div>
          <p class="fine">Marking scheme: +${p.marking.correct} for correct, −${p.marking.wrong} for wrong, 0 for skipped.${extra.length ? ' Includes ' + esc(extra.join('; ')) + '.' : ''}</p>
        </div>

        <div class="sec"><h2>Examination details</h2>
          <dl class="facts">
            <div><dt>Examination</dt><dd>SSC JE Paper 2</dd></div>
            <div><dt>Stream</dt><dd>${esc(brLabel(e.branch))}</dd></div>
            <div><dt>Category</dt><dd>${esc(catLabel(e.category))}</dd></div>
            <div><dt>Exam date</dt><dd>${esc(fmtDate(e.examDate, true))}</dd></div>
            <div><dt>Exam shift</dt><dd>${esc(shiftLabel)}</dd></div>
            <div><dt>${e.venue ? 'Exam centre' : 'Subject'}</dt><dd>${esc(e.venue || e.subject || RankEngine.EXAM.branchSubjects[e.branch] || '')}</dd></div>
          </dl>
        </div>

        <div class="actions">
          ${DEMO ? '' : '<button class="btn" id="copyLink" type="button">Copy my result link</button>'}
          <button class="btn ghost" id="again2" type="button">↺ Run another</button>
        </div>
      </div>`;
    $('formView').classList.add('hide');
    $('resultView').classList.remove('hide');
    $('predictor').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    const again = () => {
      $('resultView').classList.add('hide'); $('formView').classList.remove('hide');
      if (!DEMO) history.replaceState(null, '', location.pathname + '#predictor');
      $('url').value = ''; fileHtml = null; if ($('file')) $('file').value = ''; if ($('drop')) $('drop').classList.remove('has');
      $('predictor').scrollIntoView({ block: 'start' });
    };
    $('again').addEventListener('click', again);
    $('again2').addEventListener('click', again);
    const cl = $('copyLink');
    if (cl) cl.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(location.href.replace(/#.*$/, '')); toast('Result link copied'); } catch (err) { toast(location.href); }
    });
  }

  // Built-in settings so the form always works, even if the server's settings can't be loaded
  const FALLBACK = () => {
    const X = RankEngine.EXAM;
    return { examTitle: 'SSC JE 2026 Paper 2', branches: X.branches, categories: X.categories, categoryLabels: X.categoryLabels,
      horizontals: X.horizontals, horizontalLabels: X.horizontalLabels, branchLabels: X.branchLabels, shifts: X.shifts, acceptUploads: false,
      shiftStarts: { 1: '09:00', 2: '12:30', 3: '16:00' }, marking: X.marking };
  };

  (async () => {
    let loadErr = null;
    try { cfg = await API.config(); } catch (e) { loadErr = e; cfg = FALLBACK(); }
    setupForm();
    if (loadErr) showErr(loadErr.code ? loadErr.message : 'Could not reach the server (' + (loadErr.status || 'network error') + '). You can still fill the form; if calculating fails, try again in a minute.');
    if (API.visit) API.visit().catch(() => {});
    const tok = !DEMO && new URLSearchParams(location.search).get('r');
    if (tok) {
      try { render(await API.result(tok)); } catch (e) { history.replaceState(null, '', location.pathname); }
    }
  })();
}
