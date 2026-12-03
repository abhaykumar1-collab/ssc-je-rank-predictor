/*
 * SSC JE Paper 2 Rank Predictor - shared engine (Node + browser).
 * Reads an SSC (digialm) response sheet HTML page, extracts every question,
 * matches the candidate's chosen option against the answer key marked on the
 * sheet (class "rightAns"), applies admin answer-key overrides and scores it.
 * No dependencies; pure string processing so the same code runs on the server
 * and inside the browser.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RankEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const EXAM = {
    name: 'SSC JE Paper 2',
    branches: ['Civil', 'Electrical', 'Mechanical'],
    branchSubjects: {
      Civil: 'General Engineering (Civil & Structural)',
      Electrical: 'General Engineering (Electrical)',
      Mechanical: 'General Engineering (Mechanical)'
    },
    categories: ['General', 'EWS', 'OBC', 'SC', 'ST'],
    categoryLabels: { General: 'UR (General)', EWS: 'EWS', OBC: 'OBC', SC: 'SC', ST: 'ST' },
    horizontals: ['None', 'OH', 'HH', 'VH', 'ExS'],
    horizontalLabels: { None: 'None', OH: 'OH (Orthopaedic)', HH: 'HH (Hearing)', VH: 'VH (Visual)', ExS: 'Ex-Servicemen' },
    // SSC minimum qualifying marks (2026 notice): UR 30%, OBC/EWS 25%, all other categories 20%
    minQualifyingPct: { General: 30, OBC: 25, EWS: 25, SC: 20, ST: 20, OH: 20, HH: 20, VH: 20, ExS: 20 },
    shifts: [1, 2, 3],
    totalQuestions: 100,
    marking: { correct: 3, wrong: 1 } // +3 for right, -1 for wrong (SSC JE Paper 2)
  };

  // ---------- text helpers ----------
  const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };
  function decode(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return isFinite(n) ? String.fromCodePoint(n) : m;
      }
      const k = e.toLowerCase();
      return k in ENT ? ENT[k] : m;
    });
  }
  function textOf(html) {
    return decode(String(html)
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ').trim();
  }
  function classRe(cls) {
    return new RegExp('<([a-z0-9]+)[^>]*\\bclass\\s*=\\s*["\'][^"\']*\\b' + cls + '\\b[^"\']*["\'][^>]*>', 'gi');
  }
  // Inner HTML of the element whose opening tag starts at `start` (handles nesting of same tag).
  function innerOf(html, start, tag) {
    const open = html.indexOf('>', start) + 1;
    const re = new RegExp('<(/?)' + tag + '\\b[^>]*>', 'gi');
    re.lastIndex = open;
    let depth = 1, m;
    while ((m = re.exec(html))) {
      depth += m[1] ? -1 : 1;
      if (depth === 0) return html.slice(open, m.index);
    }
    return html.slice(open);
  }

  function branchFromText(t) {
    if (!t) return null;
    if (/civil/i.test(t)) return 'Civil';
    if (/electrical/i.test(t)) return 'Electrical';
    if (/mechanical/i.test(t)) return 'Mechanical';
    return null;
  }

  // "02/11/2026", "2/11/2026", "02-11-2026", "02 Nov 2026" -> "2026-11-02"
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function normDate(s) {
    if (!s) return null;
    let m = s.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
    if (m) return m[3] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0');
    m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[0];
    m = s.match(/(\d{1,2})\s*([A-Za-z]{3})[a-z]*[\s,]*(\d{4})/);
    if (m && MON[m[2].toLowerCase()]) return m[3] + '-' + String(MON[m[2].toLowerCase()]).padStart(2, '0') + '-' + m[1].padStart(2, '0');
    return null;
  }
  // "1:00 PM - 3:00 PM" -> minutes since midnight of the start time
  function startMinutes(s) {
    if (!s) return null;
    const m = s.match(/(\d{1,2})[:.](\d{2})\s*([AaPp][Mm])?/);
    if (!m) return null;
    let h = +m[1];
    const ap = (m[3] || '').toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    return h * 60 + +m[2];
  }
  // Pick the configured shift whose start time is nearest to the sheet's exam time.
  function shiftFromTime(examTime, shiftStarts) {
    const t = startMinutes(examTime);
    if (t == null || !shiftStarts) return null;
    let best = null, bestD = Infinity;
    for (const [shift, hhmm] of Object.entries(shiftStarts)) {
      const s = startMinutes(hhmm);
      if (s == null) continue;
      const d = Math.abs(s - t);
      if (d < bestD) { bestD = d; best = +shift; }
    }
    return bestD <= 120 ? best : null;
  }

  // ---------- parser ----------
  const HEADER_KEYS = [
    ['roll', /^(roll\s*(number|no\.?)|participant\s*id)$/i],
    ['name', /^(candidate\s*name|participant\s*name|name)$/i],
    ['venue', /^(venue\s*name|centre\s*name|center\s*name|test\s*centre\s*name)$/i],
    ['examDate', /^(exam\s*date|test\s*date)$/i],
    ['examTime', /^(exam\s*time|test\s*time)$/i],
    ['subject', /^(subject|exam\s*name|post)$/i]
  ];

  function parseHeader(html) {
    const out = {};
    const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let r;
    while ((r = rowRe.exec(html))) {
      const cells = [];
      const cellRe = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let c;
      while ((c = cellRe.exec(r[1]))) cells.push(textOf(c[1]));
      if (cells.length < 2) continue;
      const label = cells[0].replace(/\s*:\s*$/, '').trim();
      for (const [key, re] of HEADER_KEYS) {
        if (!out[key] && re.test(label) && cells[1]) out[key] = cells[1].replace(/^:\s*/, '');
      }
    }
    return out;
  }

  function parseQuestionBlock(block) {
    const t = textOf(block);
    const q = {};
    let m;
    if ((m = t.match(/Q\.\s*(\d+)/))) q.no = +m[1];
    if ((m = t.match(/Question\s*ID\s*:?\s*(\d+)/i))) q.qid = m[1];
    if ((m = t.match(/Question\s*Type\s*:?\s*([A-Za-z]+)/i))) q.type = m[1].toUpperCase();
    q.optIds = [];
    const oRe = /Option\s*(\d)\s*ID\s*:?\s*(\d+)/gi;
    while ((m = oRe.exec(t))) q.optIds[+m[1] - 1] = m[2];
    if ((m = t.match(/Status\s*:?\s*(.+?)\s*Chosen\s*Option/i))) q.status = m[1].trim();
    if ((m = t.match(/Chosen\s*Option\s*:?\s*(\d+|--|-|NA)?/i))) q.chosen = m[1] && /^\d+$/.test(m[1]) ? +m[1] : null;
    else q.chosen = null;

    // Correct option(s): option cells carrying class "rightAns" (green tick on the sheet).
    q.correct = [];
    const ra = classRe('rightAns');
    let rm;
    while ((rm = ra.exec(block))) {
      const inner = textOf(innerOf(block, rm.index, rm[1]));
      const n = inner.match(/^\s*(\d)\s*[.)]/);
      if (n) q.correct.push(+n[1]);
      else {
        // number not printed in the cell: work out the position among option cells
        const before = block.slice(0, rm.index);
        const k = (before.match(/\b(rightAns|wrngAns)\b/g) || []).length + 1;
        q.correct.push(k);
      }
    }
    // Fallback: tick image next to an option ("1. <img src=...tick...>")
    if (!q.correct.length) {
      const tick = /(\d)\s*\.\s*(?:<[^>]*>\s*)*?[^<]*?<img[^>]*src=["'][^"']*(tick|right|correct)[^"']*["']/gi;
      let tm;
      while ((tm = tick.exec(block))) q.correct.push(+tm[1]);
    }
    return q;
  }

  /**
   * parseResponseSheet(html) -> { header, sections:[{label}], questions:[...], warnings:[] }
   */
  function parseResponseSheet(html) {
    html = String(html || '');
    const warnings = [];
    // Locate section labels and question panels in document order.
    const marks = [];
    const secRe = classRe('section-lbl');
    let m;
    while ((m = secRe.exec(html))) marks.push({ pos: m.index, kind: 'sec', label: textOf(innerOf(html, m.index, m[1])).replace(/^Section\s*:?\s*/i, '') });
    const qRe = classRe('question-pnl');
    const qPos = [];
    while ((m = qRe.exec(html))) qPos.push(m.index);
    if (!qPos.length) {
      // Fallback layout: one questionPnlTbl table per question
      const alt = classRe('questionPnlTbl');
      while ((m = alt.exec(html))) qPos.push(m.index);
    }
    const firstQ = qPos.length ? qPos[0] : html.length;
    const header = parseHeader(html.slice(0, firstQ));

    const sections = [];
    const secIndex = new Map();
    function sectionFor(pos) {
      let label = null;
      for (const s of marks) if (s.pos < pos) label = s.label;
      label = label || header.subject || 'General Engineering';
      if (!secIndex.has(label)) { secIndex.set(label, sections.length); sections.push({ label }); }
      return secIndex.get(label);
    }

    const questions = [];
    for (let i = 0; i < qPos.length; i++) {
      const end = i + 1 < qPos.length ? qPos[i + 1] : html.length;
      // cut the block at the next section label if one sits between panels
      let blockEnd = end;
      for (const s of marks) if (s.pos > qPos[i] && s.pos < blockEnd) blockEnd = s.pos;
      const q = parseQuestionBlock(html.slice(qPos[i], blockEnd));
      if (!q.qid && q.no == null) continue;
      q.section = sectionFor(qPos[i]);
      questions.push(q);
    }
    // Panels can nest (question-pnl > questionPnlTbl); drop duplicates by Question ID.
    const seen = new Set();
    const uniq = questions.filter(q => {
      const k = q.qid || ('n' + q.no + '-' + q.section);
      if (seen.has(k)) return false;
      seen.add(k); return true;
    });

    if (!uniq.length) warnings.push('NO_QUESTIONS');
    const noKey = uniq.filter(q => !q.correct.length).length;
    if (uniq.length && noKey === uniq.length) warnings.push('NO_ANSWER_KEY');
    else if (noKey) warnings.push('PARTIAL_ANSWER_KEY');
    header.branch = branchFromText(header.subject) || branchFromText(sections.map(s => s.label).join(' '));
    header.examDateISO = normDate(header.examDate);
    return { header, sections, questions: uniq, warnings };
  }

  // Compact form stored per submission so the sheet can be re-scored when the key changes.
  // [qid, sectionIndex, chosenOptionNo|null, chosenOptionId|null, correctOptionIds/Nos joined by '|']
  function compactResponses(parsed) {
    return parsed.questions.map(q => [
      q.qid || null,
      q.section,
      q.chosen,
      q.chosen && q.optIds[q.chosen - 1] ? q.optIds[q.chosen - 1] : null,
      q.correct.map(n => q.optIds[n - 1] || ('#' + n)).join('|')
    ]);
  }

  /**
   * score(compact, sections, overrides, marking)
   * overrides: { [qid]: { type:'key', optionIds:[..] } | { type:'bonus' } | { type:'drop' } }
   */
  function score(compact, sectionLabels, overrides, marking) {
    overrides = overrides || {};
    marking = marking || EXAM.marking;
    const secs = sectionLabels.map(label => ({ label, total: 0, attempted: 0, unattempted: 0, right: 0, wrong: 0, bonus: 0, dropped: 0, noKey: 0, marks: 0 }));
    for (const [qid, si, chosenNo, chosenId, keyStr] of compact) {
      const s = secs[si] || secs[0];
      s.total++;
      const attempted = chosenNo != null;
      if (attempted) s.attempted++; else s.unattempted++;
      const ov = qid ? overrides[qid] : null;
      if (ov && ov.type === 'drop') { s.dropped++; continue; }
      if (ov && ov.type === 'bonus') { s.bonus++; s.marks += marking.correct; continue; }
      if (!attempted) continue;
      let key = ov && ov.type === 'key' ? ov.optionIds.map(String) : (keyStr ? keyStr.split('|') : []);
      if (!key.length) { s.noKey++; continue; }
      const mine = chosenId != null ? String(chosenId) : '#' + chosenNo;
      const ok = key.includes(mine) || key.includes('#' + chosenNo);
      if (ok) { s.right++; s.marks += marking.correct; } else { s.wrong++; s.marks -= marking.wrong; }
    }
    const total = { label: 'Overall', total: 0, attempted: 0, unattempted: 0, right: 0, wrong: 0, bonus: 0, dropped: 0, noKey: 0, marks: 0 };
    for (const s of secs) for (const k of Object.keys(total)) if (k !== 'label') total[k] += s[k];
    const evaluated = total.right + total.wrong;
    total.accuracy = evaluated ? Math.round((total.right / evaluated) * 1000) / 10 : 0;
    for (const s of [...secs, total]) s.marks = Math.round(s.marks * 100) / 100;
    return { sections: secs, total };
  }

  function validateContact(raw) {
    const d = String(raw || '').replace(/[\s\-()]/g, '').replace(/^(\+?91|0)(?=\d{10}$)/, '');
    return /^[6-9]\d{9}$/.test(d) ? d : null;
  }

  function isResponseUrl(u) {
    try {
      const x = new URL(String(u).trim());
      return /^https?:$/.test(x.protocol) && /(^|\.)digialm\.com$/i.test(x.hostname);
    } catch (e) { return false; }
  }

  // Predicted merit rank among all candidates of the stream, projected from the
  // students who have checked (rank fraction +- 95% sampling interval).
  function projectRank(overall, total, minSample) {
    minSample = minSample || 20;
    if (!total || !overall || overall.of < minSample) return null;
    const n = overall.of, f = (overall.rank - 1) / n;
    const se = Math.sqrt(Math.max(f * (1 - f), 1 / n) / n);
    const clamp = x => Math.max(1, Math.min(total, Math.round(x)));
    return { total, low: clamp(total * Math.max(0, f - 1.96 * se) + 1), high: clamp(total * Math.min(1, f + 1.96 * se) + 1), point: clamp(total * f + 1), sample: n };
  }

  // Qualifying status against the expected cut-off (admin) and SSC's minimum qualifying marks.
  function qualifying(marks, maxMarks, category, horizontal, cutoffs) {
    const group = horizontal && horizontal !== 'None' ? horizontal : category;
    const pct = EXAM.minQualifyingPct[group] ?? 20;
    const minimum = Math.round(maxMarks * pct) / 100;
    const cut = cutoffs && cutoffs[group] != null && cutoffs[group] !== '' && isFinite(+cutoffs[group]) ? +cutoffs[group] : null;
    let status;
    if (marks < minimum) status = 'below_min';
    else if (cut == null) status = 'above_min';
    else if (marks >= cut + 10) status = 'likely';
    else if (marks >= cut - 10) status = 'borderline';
    else status = 'below_cutoff';
    return { group, minimum, minimumPct: pct, cutoff: cut, margin: cut == null ? null : Math.round((marks - cut) * 100) / 100, status };
  }

  return { EXAM, projectRank, qualifying, parseResponseSheet, compactResponses, score, validateContact, isResponseUrl, normDate, shiftFromTime, branchFromText, textOf };
});
