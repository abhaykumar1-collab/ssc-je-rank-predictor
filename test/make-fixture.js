// Generates a synthetic SSC (digialm-style) Paper 2 response sheet for tests.
// Marked as test data: names, roll numbers and questions are invented.
'use strict';

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
}

const SUBJECT = {
  Civil: 'General Engineering (Civil &amp; Structural)',
  Electrical: 'General Engineering (Electrical)',
  Mechanical: 'General Engineering (Mechanical)'
};

/**
 * opts: { seed, branch, roll, name, date:'21/12/2026', time:'9:00 AM - 11:00 AM',
 *         pAttempt, pRight, withKey=true, mfr=true }
 * returns { html, expected:{attempted,right,wrong,marks}, qids:[] }
 */
function makeSheet(opts) {
  const r = rng(opts.seed || 7);
  const branch = opts.branch || 'Civil';
  const pAttempt = opts.pAttempt ?? 0.8, pRight = opts.pRight ?? 0.65;
  const qidBase = { Civil: 64000, Electrical: 65000, Mechanical: 66000 }[branch] * 100000 + (opts.qidOffset || 0);
  let attempted = 0, right = 0, wrong = 0;
  const qs = [];
  const qids = [];
  for (let i = 1; i <= 100; i++) {
    const qid = String(qidBase + i);
    qids.push(qid);
    const correct = 1 + Math.floor(r() * 4);
    const optIds = [1, 2, 3, 4].map(k => qid + k);
    let chosen = null, status;
    const roll = r();
    if (roll < pAttempt) {
      chosen = r() < pRight ? correct : ((correct + Math.floor(r() * 3)) % 4) + 1;
      if (chosen === correct) right++; else wrong++;
      attempted++;
      status = opts.mfr !== false && r() < 0.08 ? 'Answered and Marked For Review' : 'Answered';
    } else {
      status = r() < 0.1 ? 'Not Attempted and Marked For Review' : 'Not Answered';
    }
    const opts4 = [1, 2, 3, 4].map(k => {
      const cls = opts.withKey === false ? 'wrngAns' : (k === correct ? 'rightAns' : 'wrngAns');
      const tick = cls === 'rightAns' ? ' <img src="https://ssc.digialm.com/tick.png" />' : '';
      return `<tr><td>${k === 1 ? '<span class="bold">Ans</span>' : ''}</td><td class="${cls}">${k}. Option text ${k} for question ${i} &amp; more${tick}</td></tr>`;
    }).join('\n');
    qs.push(`<div class="question-pnl"><table class="questionPnlTbl" align="center" cellpadding="1" cellspacing="1"><tbody><tr><td><table class="questionRowTbl"><tbody>
<tr><td class="bold" valign="top">Q.${i}</td><td class="bold" style="text-align: left;">Which of the following statements about engineering topic ${i} is correct?</td></tr>
${opts4}
</tbody></table></td><td valign="top"><table class="menu-tbl"><tbody>
<tr><td align="right">Question Type :</td><td class="bold">MCQ</td></tr>
<tr><td align="right">Question ID :</td><td class="bold">${qid}</td></tr>
${optIds.map((id, k) => `<tr><td align="right">Option ${k + 1} ID :</td><td class="bold">${id}</td></tr>`).join('\n')}
<tr><td align="right">Status :</td><td class="bold">${status}</td></tr>
<tr><td align="right">Chosen Option :</td><td class="bold">${chosen == null ? '--' : chosen}</td></tr>
</tbody></table></td></tr></tbody></table></div>`);
  }
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Response Sheet</title></head><body>
<div class="main-info-pnl"><strong>SSC Exam Response Sheet</strong><table border="1" cellpadding="4" cellspacing="0"><tbody>
<tr><td>Roll Number</td><td>${opts.roll || '2201000001'}</td></tr>
<tr><td>Candidate Name</td><td>${opts.name || 'TEST CANDIDATE'}</td></tr>
<tr><td>Venue Name</td><td>iON Digital Zone iDZ Test Centre</td></tr>
<tr><td>Exam Date</td><td>${opts.date || '21/12/2026'}</td></tr>
<tr><td>Exam Time</td><td>${opts.time || '9:00 AM - 11:00 AM'}</td></tr>
<tr><td>Subject</td><td>Junior Engineer ${branch} Paper II</td></tr>
</tbody></table></div>
<div class="grp-cntnr"><div class="section-cntnr"><div class="section-lbl"><span class="bold">${SUBJECT[branch]}</span></div>
${qs.join('\n')}
</div></div></body></html>`;
  return { html, qids, expected: { attempted, right, wrong, marks: right * 3 - wrong } };
}

module.exports = { makeSheet };

if (require.main === module) {
  const fs = require('fs');
  const out = process.argv[2] || 'sample-response-sheet.html';
  fs.writeFileSync(out, makeSheet({ seed: 42, branch: 'Civil', roll: '2201004217', name: 'SAMPLE STUDENT' }).html);
  console.log('wrote', out);
}
