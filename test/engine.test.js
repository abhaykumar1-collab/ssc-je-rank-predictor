'use strict';
const assert = require('assert');
const E = require('../lib/engine');
const { makeSheet } = require('./make-fixture');

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok -', name); }

t('parses header, sections and all 100 questions', () => {
  const { html } = makeSheet({ seed: 3, branch: 'Electrical', roll: '2209999999', name: 'A B', date: '22/12/2026', time: '1:00 PM - 3:00 PM' });
  const p = E.parseResponseSheet(html);
  assert.equal(p.questions.length, 100);
  assert.equal(p.header.roll, '2209999999');
  assert.equal(p.header.name, 'A B');
  assert.equal(p.header.examDateISO, '2026-12-22');
  assert.equal(p.header.branch, 'Electrical');
  assert.equal(p.sections.length, 1);
  assert.equal(p.sections[0].label, 'General Engineering (Electrical)');
  assert.deepEqual(p.warnings, []);
  assert.ok(p.questions.every(q => q.correct.length === 1 && q.optIds.length === 4));
});

t('scores +3/-1 exactly as expected across many sheets', () => {
  for (let seed = 1; seed < 60; seed++) {
    const branch = E.EXAM.branches[seed % 3];
    const f = makeSheet({ seed, branch, pAttempt: (seed % 10) / 10 + 0.05, pRight: (seed % 7) / 7 });
    const p = E.parseResponseSheet(f.html);
    const s = E.score(E.compactResponses(p), p.sections.map(x => x.label), {}, E.EXAM.marking);
    assert.equal(s.total.attempted, f.expected.attempted, 'attempted seed ' + seed);
    assert.equal(s.total.right, f.expected.right, 'right seed ' + seed);
    assert.equal(s.total.wrong, f.expected.wrong, 'wrong seed ' + seed);
    assert.equal(s.total.marks, f.expected.marks, 'marks seed ' + seed);
    assert.equal(s.total.total, 100);
    assert.equal(s.total.unattempted, 100 - f.expected.attempted);
  }
});

t('answer-key overrides: drop, bonus, changed key', () => {
  const f = makeSheet({ seed: 11, pAttempt: 1, pRight: 1 });
  const p = E.parseResponseSheet(f.html);
  const c = E.compactResponses(p);
  const labels = p.sections.map(x => x.label);
  const base = E.score(c, labels, {}).total;
  assert.equal(base.marks, 300);
  const q1 = p.questions[0], q2 = p.questions[1], q3 = p.questions[2];
  const wrongOpt = q3.optIds[(q3.correct[0]) % 4];
  const s = E.score(c, labels, {
    [q1.qid]: { type: 'drop' },
    [q2.qid]: { type: 'bonus' },
    [q3.qid]: { type: 'key', optionIds: [wrongOpt] }
  }).total;
  // q1 dropped (-3), q2 bonus (unchanged +3), q3 now wrong (-3 -1)
  assert.equal(s.marks, 300 - 3 - 4);
  assert.equal(s.dropped, 1); assert.equal(s.bonus, 1); assert.equal(s.wrong, 1);
});

t('sheet without key is flagged, not scored as wrong', () => {
  const f = makeSheet({ seed: 5, withKey: false });
  const p = E.parseResponseSheet(f.html);
  assert.ok(p.warnings.includes('NO_ANSWER_KEY'));
  const s = E.score(E.compactResponses(p), p.sections.map(x => x.label), {}).total;
  assert.equal(s.marks, 0);
  assert.equal(s.noKey, f.expected.attempted);
});

t('marked-for-review answers count as attempted', () => {
  const f = makeSheet({ seed: 8, pAttempt: 1, mfr: true });
  assert.ok(f.html.includes('Answered and Marked For Review'));
  const p = E.parseResponseSheet(f.html);
  assert.equal(p.questions.filter(q => q.chosen != null).length, 100);
});

t('helpers: contact, url, dates, shift', () => {
  assert.equal(E.validateContact('+91 98765-43210'), '9876543210');
  assert.equal(E.validateContact('09876543210'), '9876543210');
  assert.equal(E.validateContact('1234567890'), null);
  assert.ok(E.isResponseUrl('https://ssc.digialm.com//per/g27/pub/32874/touchstone/AssessmentQPHTMLMode1/x.html'));
  assert.ok(E.isResponseUrl('https://cdn3.digialm.com/per/g28/pub/2083/x.html'));
  assert.ok(!E.isResponseUrl('https://evil.com/digialm.com'));
  assert.ok(!E.isResponseUrl('https://digialm.com.evil.com/x'));
  assert.equal(E.normDate('04 Nov 2026'), '2026-11-04');
  const starts = { 1: '09:00', 2: '12:30', 3: '16:00' };
  assert.equal(E.shiftFromTime('9:00 AM - 11:00 AM', starts), 1);
  assert.equal(E.shiftFromTime('01:00 PM - 03:00 PM', starts), 2);
  assert.equal(E.shiftFromTime('4:00 PM - 6:00 PM', starts), 3);
});

const { makeCbexams, VARIANTS } = require('./make-cbexams');

t('cbexams (SSC 2026) sheets: 5 markup variants x 5 streams x 4 answer patterns score exactly', () => {
  for (const v of Object.keys(VARIANTS)) for (const br of E.EXAM.branches) for (const seed of [1, 2, 3, 4]) {
    const f = makeCbexams({ seed: seed * 31 + br.length * 7 + v.length, variant: v, branch: br, pAttempt: 0.3 + seed * 0.15, pRight: 0.4 + seed * 0.1, date: '22 Dec 2026', time: '12:30 PM (Shift-2)' });
    const p = E.parseResponseSheet(f.html);
    assert.equal(p.format, 'cbexams'); assert.deepEqual(p.warnings, [], v + ' ' + br);
    assert.equal(p.header.branch, br); assert.equal(p.header.examDateISO, '2026-12-22'); assert.equal(E.shiftFromTime(p.header.examTime), 2);
    assert.equal(p.header.roll, '426145009999'); assert.equal(p.header.name, 'TEST CANDIDATE');
    p.questions.forEach((q, i) => { assert.equal(q.chosen || null, f.answers[i].chosen); assert.deepEqual(q.correct, [f.answers[i].correct]); });
    const s = E.score(E.compactResponses(p), p.sections.map(x => x.label), {}).total;
    assert.equal(s.marks, f.expected.marks); assert.equal(s.attempted, f.expected.attempted); assert.equal(s.total, 100);
  }
});

t('cbexams: Paper 1 sheet, unsupported stream and unreadable colours are flagged', () => {
  const p1 = E.parseResponseSheet(makeCbexams({ paper1: true, branch: 'CS/IT' }).html);
  assert.ok(p1.warnings.includes('PAPER1')); assert.equal(p1.questions.length, 200);
  assert.equal(E.parseResponseSheet(makeCbexams({ branch: 'Physics' }).html).header.branch, 'Physics');
  const plain = makeCbexams({ variant: 'externalCss' }).html.replace(/<div class="legend">[\s\S]*?<\/div>/, '');
  assert.ok(E.parseResponseSheet(plain).warnings.includes('NO_MARKS'));
});

t('cbexams: part pages, first page and question keys', () => {
  const html = makeCbexams({ paper1: true }).html;
  assert.deepEqual(E.cbexamsPages('https://sscexams.cbexams.com/JE/ViewCandResponse.aspx?enckey=TESTKEY', html), [
    'https://sscexams.cbexams.com/JE/ViewCandResponse2.aspx?EncKey=TESTKEY', 'https://sscexams.cbexams.com/JE/ViewCandResponse3.aspx?EncKey=TESTKEY']);
  assert.deepEqual(E.cbexamsPages('https://sscexams.cbexams.com/JE/ViewCandResponse.aspx?enckey=K', makeCbexams({}).html), []);
  assert.equal(E.cbexamsFirstPage('https://sscexams.cbexams.com/JE/ViewCandResponse3.aspx?EncKey=AbC'), 'https://sscexams.cbexams.com/JE/ViewCandResponse.aspx?enckey=AbC');
  assert.ok(E.isResponseUrl('https://sscexams.cbexams.com/JEPaper12026x/ViewCandResponse.aspx?enckey=QiviBrDegaweutg'));
  const q = E.parseResponseSheet(makeCbexams({ branch: 'CS/IT', date: '21 Dec 2026', time: '05:00 PM (Shift-3)' }).html).questions[44];
  assert.equal(q.qid, 'cbx|CSIT|2026-12-21|3|45');
  // answer-key correction by option number
  const f = makeCbexams({ seed: 3, pAttempt: 1, pRight: 1 });
  const p = E.parseResponseSheet(f.html); const c = E.compactResponses(p); const labels = p.sections.map(x => x.label);
  const q1 = p.questions[0];
  const other = '#' + (q1.correct[0] % 4 + 1);
  assert.equal(E.score(c, labels, { [q1.qid]: { type: 'key', optionIds: [other] } }).total.marks, 300 - 4);
  assert.equal(E.score(c, labels, { [q1.qid]: { type: 'drop' } }).total.marks, 297);
});

t('streams: ECE and CS/IT detected, Physics and Telecom recognised as not covered', () => {
  assert.equal(E.branchFromText('General Engineering (Electronics and Telecommunication Engineering)'), 'ECE');
  assert.equal(E.branchFromText('General Engineering (Computer Science and Information Technology)'), 'CS/IT');
  assert.equal(E.branchFromText('Part-G: Telecommunication'), 'Telecom');
  assert.equal(E.branchFromText('Physics'), 'Physics');
  assert.equal(E.branchFromText('General Engineering (Electrical)'), 'Electrical');
});

t('expected department: vacancies, cut-offs (own category or UR), statuses and overrides', () => {
  const sum = E.EXAM.departments.reduce((a, d) => a + Object.values(d.vac).reduce((x, y) => x + y, 0), 0);
  assert.equal(sum, 1699 - 69); // 2026 total minus JE (Telecom), which needs the Telecommunication paper
  assert.equal(E.departmentsFor('Civil').reduce((a, d) => a + d.total, 0), 867);
  assert.equal(E.departmentsFor('ECE').map(d => d.id).join(), 'IMD-SA');
  const civ = E.expectDepartments({ branch: 'Civil', category: 'OBC', horizontal: 'None', marks: 236 });
  const by = id => civ.rows.find(r => r.id === id);
  assert.equal(by('CWC-C').status, 'likely');      // OBC 214 -> 236 is 22 above
  assert.equal(by('CPWD-C').status, 'borderline'); // OBC 244 -> 8 below
  assert.equal(by('FBP-C').status, 'borderline');  // no OBC seat; UR 229 counts
  assert.equal(by('BB-C').status, 'no_data');      // new department, no 2025 data
  assert.ok(by('BRO-C').maleOnly);
  assert.equal(civ.summary.vacCategory, 268); assert.equal(civ.summary.vacUR, 327);
  const low = E.expectDepartments({ branch: 'Civil', category: 'General', horizontal: 'None', marks: 150 });
  assert.ok(low.rows.every(r => ['unlikely', 'no_data', 'no_vacancy'].includes(r.status)));
  const ov = E.expectDepartments({ branch: 'Civil', category: 'OBC', horizontal: 'None', marks: 236, overrides: { 'CPWD-C': { cut: { OBC: 220 }, vac: { OBC: 100 } } } });
  const c = ov.rows.find(r => r.id === 'CPWD-C');
  assert.equal(c.status, 'likely'); assert.equal(c.cutoffSource, 'expected'); assert.equal(c.vacCat, 100);
  const pr = E.expectDepartments({ branch: 'Civil', category: 'OBC', horizontal: 'None', marks: 236, total: 11593, ranks: { overall: { rank: 20, of: 2000 }, category: { rank: 8, of: 800 } } });
  assert.equal(pr.summary.categoryStatus, 'within'); assert.equal(pr.summary.urStatus, 'within');
});

console.log(n + ' engine tests passed');
