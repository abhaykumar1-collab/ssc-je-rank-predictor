'use strict';
// Rank and comparison queries. Ranks are computed live from all stored submissions.
// Overall rank = within the same stream (Civil / Electrical / Mechanical papers differ).
// Category rank = same stream + category. Shift rank = same stream + exam date + shift.
// Horizontal rank = same stream + horizontal reservation (OH / HH / VH / Ex-Servicemen).
const E = require('./engine');

async function group(q, where, args, marks) {
  const r = await q.get(`SELECT COUNT(*) n, SUM(CASE WHEN marks > ? THEN 1 ELSE 0 END) above, SUM(CASE WHEN marks < ? THEN 1 ELSE 0 END) below,
    AVG(marks) avg, MAX(marks) top FROM submissions WHERE ${where}`, [marks, marks, ...args]);
  const n = +r.n || 0;
  return {
    rank: (+r.above || 0) + 1,
    of: n,
    betterThanPct: n > 1 ? Math.round(((+r.below || 0) / (n - 1)) * 1000) / 10 : 100,
    average: r.avg == null ? null : Math.round(+r.avg * 100) / 100,
    top: r.top == null ? null : +r.top
  };
}

async function ranksFor(q, sub) {
  const [overall, category, shift, horizontal] = await Promise.all([
    group(q, 'branch = ?', [sub.branch], sub.marks),
    group(q, 'branch = ? AND category = ?', [sub.branch, sub.category], sub.marks),
    sub.exam_date && sub.shift ? group(q, 'branch = ? AND exam_date = ? AND shift = ?', [sub.branch, sub.exam_date, sub.shift], sub.marks) : null,
    sub.horizontal && sub.horizontal !== 'None' ? group(q, 'branch = ? AND horizontal = ?', [sub.branch, sub.horizontal], sub.marks) : null
  ]);
  return { overall, category, shift, horizontal };
}

async function report(q, sub, settings) {
  const ranks = await ranksFor(q, sub);
  const maxMarks = sub.total_q * settings.marking.correct;
  return {
    token: sub.token,
    exam: {
      examination: 'SSC JE Paper 2',
      title: settings.examTitle,
      branch: sub.branch,
      category: sub.category,
      horizontal: sub.horizontal || 'None',
      examDate: sub.exam_date || null,
      shift: sub.shift || null,
      examTime: sub.exam_time || null,
      venue: sub.venue || null,
      subject: sub.subject || null,
      candidate: sub.name || null,
      roll: sub.roll ? maskRoll(sub.roll) : null
    },
    performance: {
      sections: JSON.parse(sub.sections),
      total: {
        total: sub.total_q, attempted: sub.attempted, unattempted: sub.unattempted,
        right: sub.right_n, wrong: sub.wrong_n, marks: sub.marks, accuracy: sub.accuracy
      },
      marking: settings.marking,
      maxMarks
    },
    ranks,
    projection: E.projectRank(ranks.overall, settings.totals && +settings.totals[sub.branch]),
    qualifying: E.qualifying(sub.marks, maxMarks, sub.category, sub.horizontal, (settings.cutoffs || {})[sub.branch]),
    departments: E.expectDepartments({ branch: sub.branch, category: sub.category, horizontal: sub.horizontal, marks: sub.marks, ranks,
      total: settings.totals && +settings.totals[sub.branch], overrides: settings.deptOverrides }),
    updatedAt: +sub.updated_at
  };
}

function maskRoll(r) {
  const s = String(r);
  return s.length > 4 ? 'X'.repeat(s.length - 4) + s.slice(-4) : s;
}

module.exports = { ranksFor, report, maskRoll };
