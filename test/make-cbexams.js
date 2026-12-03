// Generates synthetic sscexams.cbexams.com-style response sheets for tests, modelled on a
// real SSC JE 2026 Paper 1 sheet (PDF): header table, legend, PART headings, one card per
// question ("Hindi version", "Click Here to Challenge", "Q.No: n", four option rows whose
// first cell is coloured green / red / yellow / grey). The real page's exact markup is not
// known, so several plausible markup variants are produced. Test data only.
'use strict';

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
}

const SUBJECT = {
  Civil: 'General Engineering (Civil &amp; Structural)',
  Electrical: 'General Engineering (Electrical)',
  Mechanical: 'General Engineering (Mechanical)',
  ECE: 'General Engineering (Electronics and Telecommunication Engineering)',
  'CS/IT': 'General Engineering (Computer Science and Information Technology)',
  Physics: 'Physics'
};

// How each mark is written in the page, per variant
const VARIANTS = {
  inlineNamed: { css: '', cell: m => ({ green: ' style="background-color:Green;width:60px"', red: ' style="background-color:Red;width:60px"', yellow: ' style="background-color:Yellow;width:60px"', grey: ' style="background-color:Gray;width:60px"' }[m] || ' style="width:60px"'), legend: m => ({ green: ' style="background-color:Green"', red: ' style="background-color:Red"', yellow: ' style="background-color:Yellow"', grey: ' style="background-color:Gray"' }[m]) },
  bgcolorHex: { css: '', cell: m => ({ green: ' bgcolor="#008000"', red: ' bgcolor="#FF0000"', yellow: ' bgcolor="#FFFF00"', grey: ' bgcolor="#808080"' }[m] || ''), legend: m => ({ green: ' bgcolor="#008000"', red: ' bgcolor="#FF0000"', yellow: ' bgcolor="#FFFF00"', grey: ' bgcolor="#808080"' }[m]) },
  cssClasses: { css: '<style>.optCorrectSel{background-color:#0a8a0a}.optWrongSel{background-color:#e50000}.optCorrect{background:#ffff00 none}.optNA{background-color:rgb(128,128,128)}.opt{width:60px}</style>', cell: m => ' class="opt ' + ({ green: 'optCorrectSel', red: 'optWrongSel', yellow: 'optCorrect', grey: 'optNA' }[m] || '') + '"', legend: m => ' class="' + ({ green: 'optCorrectSel', red: 'optWrongSel', yellow: 'optCorrect', grey: 'optNA' }[m]) + '"' },
  externalCss: { css: '<link rel="stylesheet" href="Styles/response.css">', cell: m => ' class="' + ({ green: 'cs', red: 'ws', yellow: 'co', grey: 'na' }[m] || 'blank') + '"', legend: m => ' class="' + ({ green: 'cs', red: 'ws', yellow: 'co', grey: 'na' }[m]) + '"' },
  nestedRgb: { css: '', cell: m => '', inner: m => ({ green: '<div style="background: rgb(0, 128, 0);height:40px"></div>', red: '<div style="background: rgb(255, 0, 0);height:40px"></div>', yellow: '<div style="background: rgb(255, 255, 0);height:40px"></div>', grey: '<div style="background: rgb(128, 128, 128);height:40px"></div>' }[m] || '<div style="height:40px"></div>'), legend: m => ({ green: ' style="background-color:rgb(0,128,0)"', red: ' style="background-color:rgb(255,0,0)"', yellow: ' style="background-color:rgb(255,255,0)"', grey: ' style="background-color:rgb(128,128,128)"' }[m]) }
};

/**
 * opts: { seed, branch, variant, roll, name, date:'21 Dec 2026', time:'09:00 AM (Shift-1)', pAttempt, pRight,
 *         questions:100, paper1:false, part: 'A' }
 * returns { html, expected:{attempted,right,wrong,marks}, answers:[{no, chosen, correct}] }
 */
function makeCbexams(opts = {}) {
  const r = rng(opts.seed || 11);
  const v = VARIANTS[opts.variant || 'inlineNamed'];
  const branch = opts.branch || 'Civil';
  const nq = opts.questions || 100;
  const pAttempt = opts.pAttempt ?? 0.8, pRight = opts.pRight ?? 0.65;
  let attempted = 0, right = 0, wrong = 0;
  const answers = [];
  const cards = [];
  const parts = opts.paper1
    ? [['A', 'General Intelligence and Reasoning', 50], ['B', 'General Awareness', 50], ['C', SUBJECT[branch], 100]]
    : [[opts.part || 'A', SUBJECT[branch], nq]];
  let qno = 0;
  for (const [letter, title, count] of parts) {
    cards.push(`<div class="part-head"><h3 style="text-align:center">PART-${letter} (${title})</h3></div>`);
    for (let i = 0; i < count; i++) {
      qno++;
      const correct = 1 + Math.floor(r() * 4);
      let chosen = null;
      if (r() < pAttempt) {
        chosen = r() < pRight ? correct : ((correct + Math.floor(r() * 3)) % 4) + 1;
        attempted++;
        if (chosen === correct) right++; else wrong++;
      }
      answers.push({ no: qno, chosen, correct });
      const markFor = k => {
        if (chosen === k && k === correct) return 'green';
        if (chosen === k) return 'red';
        if (k === correct) return chosen ? 'yellow' : 'grey';
        return null;
      };
      const challenge = qno % 37 === 0
        ? `<span class="btn btn-warning">Question No.: ${qno} already challenged.</span>`
        : `<a class="btn btn-primary" href="javascript:__doPostBack('ctl00$gvq$ctl${qno}$lnk','')">Click Here to Challenge Question No.: ${qno}</a>`;
      const optRows = [1, 2, 3, 4].map(k => {
        const mk = markFor(k);
        return `<tr><td${v.cell(mk)}>${v.inner ? v.inner(mk) : '&nbsp;'}</td><td><img src="QPImages/${branch.replace(/\W/g, '')}/q${qno}o${k}.png" alt=""></td></tr>`;
      }).join('\n');
      cards.push(`<div class="card"><table class="qtbl" width="100%" border="1" cellspacing="0">
<tr><td colspan="2" align="center"><input type="button" class="btn-hindi" value="Hindi version"></td></tr>
<tr><td colspan="2" align="right">${challenge}</td></tr>
<tr><td width="60">Q.No: ${qno}</td><td><img src="QPImages/${branch.replace(/\W/g, '')}/q${qno}.png" alt=""></td></tr>
${optRows}
</table></div>`);
    }
  }
  const legend = ['green', 'red', 'yellow', 'grey'].map(m => `<span${v.legend(m)}>${{ green: 'Correct Option selected', red: 'Wrong Option selected', yellow: 'Correct Option', grey: 'Not Answered' }[m]}</span>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>SSC</title>${v.css}</head><body><form method="post" action="./ViewCandResponse.aspx?enckey=TESTKEY">
<div class="hdr"><b>SSC ONLINE EXAMINATION</b><br>CANDIDATE RESPONSE SHEET/GRIEVANCE SYSTEM</div>
<div class="nav"><a href="ViewCandResponse.aspx?enckey=TESTKEY">View Your Responses</a> <a href="Grievance.aspx">Click Here to View Grievance Questions</a> Admin loggedin.[ <a href="Logout.aspx">Logout</a> ]</div>
<table class="cand">
<tr><td>Roll No.</td><td>:</td><td><b>${opts.roll || '426145009999'}</b></td></tr>
<tr><td>Candidate Name</td><td>:</td><td><b>${opts.name || 'TEST CANDIDATE'}</b></td></tr>
<tr><td>Exam Level</td><td>:</td><td><select name="ddlExamLevel"><option selected="selected" value="1">${SUBJECT[branch]}</option></select></td></tr>
<tr><td>Test Date</td><td>:</td><td><b>${opts.date || '21 Dec 2026'}</b></td></tr>
<tr><td>Test Time and Shift</td><td>:</td><td><b>${opts.time || '09:00 AM (Shift-1)'}</b></td></tr>
<tr><td>Centre Name</td><td>:</td><td><b>TEST CENTRE</b></td></tr>
</table>
<div class="legend">${legend}</div>
<input type="button" value="Save / Print">
<div><b>Undertaking by the candidate :</b> I acknowledge that this saved question paper is for my personal use and self-analysis only.</div>
<div><b>Note:</b> The candidates may note that in the challenge module the sequence of the questions and the options may be different.</div>
${opts.paper1 ? '<a class="btn" href="ViewCandResponse.aspx?enckey=TESTKEY">Click Here for PART-A</a><a class="btn" href="ViewCandResponse2.aspx?EncKey=TESTKEY">Click Here for PART-B</a><a class="btn" href="ViewCandResponse3.aspx?EncKey=TESTKEY">Click Here for PART-C</a>' : ''}
${cards.join('\n')}
</form></body></html>`;
  return { html, answers, expected: { attempted, right, wrong, marks: right * 3 - wrong } };
}

module.exports = { makeCbexams, VARIANTS };
