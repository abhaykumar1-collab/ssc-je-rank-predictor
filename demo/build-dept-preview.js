'use strict';
// Builds demo/dist/dept-preview.html: a UI test page for the result page's "Expected department"
// section. It uses the real student page, styles and render code; the controls at the top set
// stream, category, reservation, marks and how many students have checked, instead of a real sheet.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');

const index = rd('public/index.html');
const bodyOf = html => html.slice(html.indexOf('<body>') + 6, html.indexOf('<div class="toast"'));
const labeler = index.match(/<script>(new MutationObserver[\s\S]*?)<\/script>/)[1];
const student = bodyOf(index);

const harness = String.raw`
(() => {
  const E = RankEngine, X = E.EXAM, $ = id => document.getElementById(id);
  const fill = (sel, items, label) => { for (const v of items) { const o = document.createElement('option'); o.value = v; o.textContent = label(v); sel.append(o); } };
  fill($('tBranch'), X.branches, b => (X.branchLabels || {})[b] || b);
  fill($('tCat'), X.categories, c => (X.categoryLabels || {})[c] || c);
  fill($('tHor'), X.horizontals, h => (X.horizontalLabels || {})[h] || h);

  // Simulated pool of students who have checked: marks ~ Normal(mean 140, sd 45)
  const phi = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; };
  const SHARE = { General: 0.38, EWS: 0.10, OBC: 0.30, SC: 0.15, ST: 0.07 };
  const grp = (marks, n) => { if (!n) return null; const above = Math.round((n - 1) * (1 - phi((marks - 140) / 45)));
    const rank = Math.min(n, above + 1); return { rank, of: n, betterThanPct: n > 1 ? Math.round((n - rank) / (n - 1) * 1000) / 10 : 100, average: 140, top: 268 }; };
  const split = m => { let best = null; for (let w = 0; w <= 100; w++) { if ((m + w) % 3) continue; const r = (m + w) / 3; if (r < 0 || r + w > 100) continue;
    if (!best || Math.abs(w - 12) < Math.abs(best.w - 12)) best = { r, w }; } return best || { r: 0, w: 0 }; };

  function report() {
    const branch = $('tBranch').value, category = $('tCat').value, horizontal = $('tHor').value;
    const marks = Math.max(-100, Math.min(300, Math.round(+$('tMarks').value || 0)));
    const n = +$('tN').value, total = +$('tTotal').value || null;
    const { r: right, w: wrong } = split(marks), skipped = 100 - right - wrong;
    const marking = X.marking, max = 100 * marking.correct;
    const ranks = { overall: grp(marks, n), category: grp(marks, Math.round(n * SHARE[category])), shift: null,
      horizontal: horizontal !== 'None' ? grp(marks, Math.max(1, Math.round(n * 0.03))) : null };
    if (!n) { ranks.overall = { rank: 1, of: 1, betterThanPct: 100, average: marks, top: marks }; ranks.category = { ...ranks.overall }; }
    const sec = { label: X.branchSubjects[branch], total: 100, attempted: right + wrong, unattempted: skipped, right, wrong, bonus: 0, dropped: 0, noKey: 0, marks };
    return {
      notices: ['UI test page: marks and ranks come from the test controls above, not from a response sheet.'],
      exam: { examination: 'SSC JE Paper 2', branch, category, horizontal, examDate: '2026-12-21', shift: 1, examTime: '9:00 AM - 11:00 AM', subject: X.branchSubjects[branch], candidate: 'TEST CANDIDATE', roll: 'XXXXXX0000' },
      performance: { sections: [sec], total: { total: 100, attempted: right + wrong, unattempted: skipped, right, wrong, marks, accuracy: right + wrong ? Math.round(right / (right + wrong) * 1000) / 10 : 0 }, marking, maxMarks: max },
      ranks, projection: E.projectRank(ranks.overall, total),
      qualifying: E.qualifying(marks, max, category, horizontal, {}),
      departments: E.expectDepartments({ branch, category, horizontal, marks, ranks, total, overrides: {} }),
      updatedAt: Date.now()
    };
  }

  window.RP_API = {
    config: async () => ({ examTitle: 'SSC JE 2026 Paper 2', branches: X.branches, branchLabels: X.branchLabels, categories: X.categories, categoryLabels: X.categoryLabels,
      horizontals: X.horizontals, horizontalLabels: X.horizontalLabels, shifts: X.shifts, shiftStarts: { 1: '09:00', 2: '12:30', 3: '16:00' }, marking: X.marking, acceptUploads: false }),
    predict: async () => {
      const r = report(), c = { likely: 0, borderline: 0, unlikely: 0, no_data: 0, no_vacancy: 0 };
      for (const d of r.departments.rows) c[d.status]++;
      $('tSum').innerHTML = '<b>' + r.departments.rows.length + (r.departments.rows.length === 1 ? ' department' : ' departments') + '</b> · <span class="s-l">Likely ' + c.likely + '</span> · <span class="s-b">Borderline ' + c.borderline +
        '</span> · <span class="s-u">Unlikely ' + c.unlikely + '</span> · No past data ' + c.no_data + ' · No vacancy ' + c.no_vacancy;
      return r;
    }
  };

  let timer = null;
  function run() {
    $('tMarksN').value = $('tMarks').value;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const f = $('f');
      if (!$('category').options.length || ![...$('category').options].some(o => o.value === $('tCat').value)) return setTimeout(run, 50);
      $('url').value = 'https://sscexams.cbexams.com/JEPaper22026/ViewCandResponse.aspx?enckey=TEST';
      $('contact').value = '9876543210'; $('consent').checked = true;
      $('category').value = $('tCat').value; $('branch').value = $('tBranch').value; $('horizontal').value = $('tHor').value;
      f.requestSubmit();
    }, 60);
  }
  for (const id of ['tBranch', 'tCat', 'tHor', 'tMarks', 'tN', 'tTotal']) $(id).addEventListener('input', run);
  $('tMarksN').addEventListener('input', () => { $('tMarks').value = $('tMarksN').value; run(); });
  for (const b of document.querySelectorAll('[data-m]')) b.addEventListener('click', () => { $('tMarks').value = b.dataset.m; run(); });
  $('predictor').scrollIntoView = () => {};
  setTimeout(run, 0);
})();
`;

const css = `
body > header.top, #how, #faq, body > footer, #again, #again2 { display: none !important; }
#formView { display: none !important; }
.tbar { position: sticky; top: 0; z-index: 50; background: var(--card); border-bottom: 1px solid var(--rule); box-shadow: 0 4px 18px rgba(11,87,208,.08); }
.tbar .in { max-width: 1120px; margin: 0 auto; padding: 14px 20px 12px; display: grid; gap: 10px; }
.tbar h1 { font: 600 16px/1.2 Inter, system-ui, sans-serif; margin: 0; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.tbar h1 span { font-weight: 500; font-size: 13px; color: var(--mute); }
.tgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; align-items: end; }
.tgrid label { display: grid; gap: 4px; font: 600 12px Inter, system-ui, sans-serif; color: var(--mute); }
.tgrid select, .tgrid input[type=number] { font: 500 14px Inter, system-ui, sans-serif; padding: 7px 8px; border: 1px solid var(--rule); border-radius: 8px; background: var(--bg); color: var(--ink); }
.tmarks { grid-column: span 2; }
.tmarks .row { display: flex; gap: 8px; align-items: center; }
.tmarks input[type=range] { flex: 1; accent-color: #0B57D0; }
.tmarks input[type=number] { width: 76px; }
.quick { display: flex; gap: 6px; flex-wrap: wrap; font: 500 12px Inter, system-ui, sans-serif; color: var(--mute); align-items: center; }
.quick button { font: 600 12px Inter, system-ui, sans-serif; border: 1px solid var(--rule); background: var(--soft); color: var(--ink); border-radius: 999px; padding: 4px 10px; cursor: pointer; }
.quick button:hover { border-color: #0B57D0; }
#tSum { font: 500 13px Inter, system-ui, sans-serif; color: var(--ink); }
#tSum .s-l { color: #166534; } #tSum .s-b { color: #92400e; } #tSum .s-u { color: #b91c1c; }
@media (prefers-color-scheme: dark) { #tSum .s-l { color: #86efac; } #tSum .s-b { color: #fcd34d; } #tSum .s-u { color: #fca5a5; } }
#predictor { padding-top: 24px; }
@media (max-width: 700px) { .tbar { position: static; } .tmarks { grid-column: 1 / -1; } }
`;

const controls = `
<div class="tbar"><div class="in">
  <h1>Expected department: UI test <span>Uses the real result page. Change any control and the result below updates.</span></h1>
  <div class="tgrid">
    <label>Engineering stream<select id="tBranch"></select></label>
    <label>Category<select id="tCat"></select></label>
    <label>Horizontal reservation<select id="tHor"></select></label>
    <label class="tmarks">Marks (out of 300)<span class="row"><input type="range" id="tMarks" min="0" max="300" step="1" value="218"><input type="number" id="tMarksN" min="-100" max="300" value="218"></span></label>
    <label>Students who have checked<select id="tN"><option value="0">0 (no projection yet)</option><option value="15">15 (below 20, no projection)</option><option value="120">120</option><option value="820" selected>820</option><option value="4000">4,000</option></select></label>
    <label>Total candidates in stream<input type="number" id="tTotal" min="0" step="100" value="11593"></label>
  </div>
  <div class="quick">Quick marks: <button type="button" data-m="270">270</button><button type="button" data-m="245">245</button><button type="button" data-m="230">230</button><button type="button" data-m="215">215</button><button type="button" data-m="195">195</button><button type="button" data-m="160">160</button><button type="button" data-m="90">90</button><button type="button" data-m="40">40</button></div>
  <div id="tSum"></div>
</div></div>`;

for (const s of [rd('public/engine.js'), rd('public/app.js')]) if (/<\/script/i.test(s)) throw new Error('script contains </script');
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Expected department: UI test</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Libre+Caslon+Text&display=swap">
<style>
${rd('public/styles.css')}
${css}
</style>
<script>${labeler}</script>
</head>
<body>
${controls}
${student}
<div class="toast" id="toast" role="status"></div>
<script>
${rd('public/engine.js')}
</script>
<script>
window.RP_MODE = 'demo';
${harness}
</script>
<script>
${rd('public/app.js')}
</script>
</body>
</html>
`;
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist', 'dept-preview.html'), html);
console.log('built demo/dist/dept-preview.html', (html.length / 1024).toFixed(1) + ' KB');
