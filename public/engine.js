/*
 * SSC JE Paper 2 Rank Predictor - shared engine (Node + browser).
 * Reads an SSC response sheet page in either of SSC's formats:
 *   - sscexams.cbexams.com (2026): options marked by colour - green = correct option selected,
 *     red = wrong option selected, yellow = correct option, grey = not answered
 *   - ssc.digialm.com (earlier years): correct option has class "rightAns", "Chosen Option : n"
 * extracts every question, applies admin answer-key corrections and scores it.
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
    branches: ['Civil', 'Electrical', 'Mechanical', 'ECE', 'CS/IT'],
    branchLabels: { Civil: 'Civil', Electrical: 'Electrical', Mechanical: 'Mechanical', ECE: 'ECE (Electronics & Telecom)', 'CS/IT': 'CS/IT (Computer Science & IT)' },
    branchCodes: { Civil: 'CIV', Electrical: 'EE', Mechanical: 'ME', ECE: 'ECE', 'CS/IT': 'CSIT' },
    branchSubjects: {
      Civil: 'General Engineering (Civil & Structural)',
      Electrical: 'General Engineering (Electrical)',
      Mechanical: 'General Engineering (Mechanical)',
      ECE: 'General Engineering (Electronics and Telecommunication Engineering)',
      'CS/IT': 'General Engineering (Computer Science and Information Technology)'
    },
    categories: ['General', 'EWS', 'OBC', 'SC', 'ST'],
    categoryLabels: { General: 'UR (General)', EWS: 'EWS', OBC: 'OBC', SC: 'SC', ST: 'ST' },
    horizontals: ['None', 'OH', 'HH', 'VH', 'ExS'],
    horizontalLabels: { None: 'None', OH: 'OH (Orthopaedic)', HH: 'HH (Hearing)', VH: 'VH (Visual)', ExS: 'Ex-Servicemen' },
    // SSC minimum qualifying marks (2026 notice): UR 30%, OBC/EWS 25%, all other categories 20%
    minQualifyingPct: { General: 30, OBC: 25, EWS: 25, SC: 20, ST: 20, OH: 20, HH: 20, VH: 20, ExS: 20 },
    shifts: [1, 2, 3],
    totalQuestions: 100,
    /*
     * Departments and posts open to each stream.
     * vac:  SSC JE 2026 revised tentative vacancies (notice of 8 Oct 2026), category-wise - check against SSC's PDF.
     * ref:  SSC JE 2025 final result: Paper-II marks of the last selected candidate per department code and
     *       category (2025 selection used Paper I + Paper II, so these are a guide, not exact 2026 cut-offs).
     * Admin can override vacancies and expected cut-offs in Settings.
     */
    departments: [
      { id: 'BRO-C', dept: 'Border Roads Organisation (BRO)', post: 'JE (Civil)', streams: ['Civil'], maleOnly: true, code2025: 'A', vac: { SC: 39, ST: 20, OBC: 118, EWS: 9, UR: 85 }, ref: { SC: 210, ST: 209, OBC: 216, EWS: 222, UR: 216 } },
      { id: 'BRO-EM', dept: 'Border Roads Organisation (BRO)', post: 'JE (Electrical & Mechanical)', streams: ['Electrical', 'Mechanical'], maleOnly: true, code2025: 'B', vac: { SC: 1, ST: 1, OBC: 9, EWS: 1, UR: 10 }, ref: { SC: 204.52, ST: 184.36, OBC: 192.69, EWS: 197.79, UR: 190.39 } },
      { id: 'CPWD-C', dept: 'Central Public Works Department (CPWD)', post: 'JE (Civil)', streams: ['Civil'], code2025: 'F', vac: { SC: 51, ST: 25, OBC: 92, EWS: 34, UR: 141 }, ref: { SC: 229, ST: 234, OBC: 244, EWS: 237, UR: 246, OH: 200, HH: 151 } },
      { id: 'CPWD-E', dept: 'Central Public Works Department (CPWD)', post: 'JE (Electrical)', streams: ['Electrical'], code2025: 'E', vac: { SC: 15, ST: 7, OBC: 27, EWS: 10, UR: 44 }, ref: { SC: 212.65, ST: 205.64, OBC: 229.81, EWS: 212.65, UR: 216.54, OH: 187.18, HH: 152.38 } },
      { id: 'MES-C', dept: 'Military Engineer Services (MES)', post: 'JE (Civil)', streams: ['Civil'], code2025: 'N', vac: { SC: 19, ST: 32, OBC: 33, EWS: 9, UR: 61 }, ref: { SC: 227, ST: 228, OBC: 234, EWS: 237, UR: 233, OH: 206, HH: 117 } },
      { id: 'MES-EM', dept: 'Military Engineer Services (MES)', post: 'JE (Electrical & Mechanical)', streams: ['Electrical', 'Mechanical'], code2025: 'O', vac: { SC: 16, ST: 26, OBC: 38, EWS: 11, UR: 70 }, ref: { SC: 213.37, ST: 180.88, OBC: 211.26, EWS: 159.62, UR: 214.86, OH: 165.42, HH: 102.34 } },
      { id: 'CWC-C', dept: 'Central Water Commission (CWC)', post: 'JE (Civil)', streams: ['Civil'], code2025: 'D', vac: { SC: 4, ST: 4, OBC: 6, EWS: 3, UR: 12 }, ref: { SC: 208, ST: 211, OBC: 214, EWS: 239, UR: 231, OH: 196, HH: 157 } },
      { id: 'CWC-M', dept: 'Central Water Commission (CWC)', post: 'JE (Mechanical)', streams: ['Mechanical'], code2025: 'C', vac: { SC: 1, ST: 0, OBC: 1, EWS: 0, UR: 1 }, ref: { SC: 198.3, ST: 187.86, OBC: 224.86, EWS: 221.6, UR: 236.37 } },
      { id: 'BB-C', dept: 'Brahmaputra Board', post: 'JE (Civil)', streams: ['Civil'], vac: { SC: 8, ST: 5, OBC: 18, EWS: 4, UR: 21 }, ref: {} },
      { id: 'CWPRS-C', dept: 'Central Water and Power Research Station (CWPRS)', post: 'JE (Civil)', streams: ['Civil'], code2025: 'G', vac: { SC: 1, ST: 0, OBC: 0, EWS: 0, UR: 1 }, ref: { OBC: 240, EWS: 219, UR: 244 } },
      { id: 'CWPRS-E', dept: 'Central Water and Power Research Station (CWPRS)', post: 'JE (Electrical)', streams: ['Electrical'], code2025: 'H', vac: { SC: 1, ST: 0, OBC: 0, EWS: 0, UR: 0 }, ref: { ST: 199.97, UR: 225.45 } },
      { id: 'CWPRS-M', dept: 'Central Water and Power Research Station (CWPRS)', post: 'JE (Mechanical)', streams: ['Mechanical'], code2025: 'I', vac: { SC: 0, ST: 0, OBC: 0, EWS: 0, UR: 1 }, ref: { SC: 195.44, UR: 230.61 } },
      { id: 'DGQA-E', dept: 'DGQA-Naval, Ministry of Defence', post: 'JE (Electrical)', streams: ['Electrical'], code2025: 'J', vac: { SC: 0, ST: 1, OBC: 1, EWS: 0, UR: 0 }, ref: { ST: 189.17, OBC: 219.97, UR: 221.4 } },
      { id: 'DGQA-M', dept: 'DGQA-Naval, Ministry of Defence', post: 'JE (Mechanical)', streams: ['Mechanical'], code2025: 'K', vac: { SC: 1, ST: 1, OBC: 0, EWS: 1, UR: 3 }, ref: { SC: 193.61, ST: 183.5, EWS: 202.99, UR: 207.43 } },
      { id: 'FBP-C', dept: 'Farakka Barrage Project', post: 'JE (Civil)', streams: ['Civil'], code2025: 'L', vac: { SC: 0, ST: 0, OBC: 0, EWS: 0, UR: 2 }, ref: { SC: 230, ST: 218, OBC: 231, UR: 229 } },
      { id: 'DGLL-C', dept: 'Directorate General of Lighthouses and Lightships', post: 'JE (Civil)', streams: ['Civil'], vac: { SC: 1, ST: 1, OBC: 0, EWS: 1, UR: 4 }, ref: {} },
      { id: 'DGLL-E', dept: 'Directorate General of Lighthouses and Lightships', post: 'JE (Electrical)', streams: ['Electrical'], vac: { SC: 0, ST: 0, OBC: 1, EWS: 0, UR: 1 }, ref: {} },
      { id: 'CICEF-C', dept: 'Central Institute of Coastal Engineering for Fishery', post: 'JE (Civil)', streams: ['Civil'], vac: { SC: 1, ST: 1, OBC: 1, EWS: 0, UR: 0 }, ref: {} },
      { id: 'IMD-SA', dept: 'India Meteorological Department (IMD)', post: 'Scientific Assistant', streams: ['ECE', 'CS/IT'], vac: { SC: 76, ST: 11, OBC: 99, EWS: 45, UR: 231 }, ref: {} }
    ],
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

  // Stream from the sheet's subject / exam level text. 'Physics' and 'Telecom' are SSC streams
  // this predictor does not cover; they are returned so the caller can say so.
  function branchFromText(t) {
    if (!t) return null;
    if (/computer\s*science|information\s*technology|\bCS\s*\/\s*IT\b/i.test(t)) return 'CS/IT';
    if (/electronics/i.test(t)) return 'ECE';
    if (/civil/i.test(t)) return 'Civil';
    if (/electrical/i.test(t)) return 'Electrical';
    if (/mechanical/i.test(t)) return 'Mechanical';
    if (/telecommunication|telecom/i.test(t)) return 'Telecom';
    if (/physics/i.test(t)) return 'Physics';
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
  // Shift written on the sheet ("05:00 PM (Shift-3)"), else the configured shift whose start time is nearest.
  function shiftFromTime(examTime, shiftStarts) {
    const w = String(examTime || '').match(/shift\s*[-:]?\s*(\d)/i);
    if (w) return +w[1];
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
   * Format used by ssc.digialm.com (earlier years).
   */
  function parseDigialm(html) {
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
    return { format: 'digialm', header, sections, questions: uniq, warnings };
  }

  // ---------- sscexams.cbexams.com format (SSC 2026) ----------
  const NAMED = {
    green: [0, 128, 0], darkgreen: [0, 100, 0], lime: [0, 255, 0], limegreen: [50, 205, 50], forestgreen: [34, 139, 34],
    seagreen: [46, 139, 87], mediumseagreen: [60, 179, 113], lightgreen: [144, 238, 144], olivedrab: [107, 142, 35],
    red: [255, 0, 0], darkred: [139, 0, 0], crimson: [220, 20, 60], firebrick: [178, 34, 34], orangered: [255, 69, 0], tomato: [255, 99, 71],
    yellow: [255, 255, 0], gold: [255, 215, 0], khaki: [240, 230, 140], lightyellow: [255, 255, 224],
    gray: [128, 128, 128], grey: [128, 128, 128], darkgray: [169, 169, 169], darkgrey: [169, 169, 169], silver: [192, 192, 192],
    lightgray: [211, 211, 211], lightgrey: [211, 211, 211], dimgray: [105, 105, 105], dimgrey: [105, 105, 105]
  };
  function parseColor(v) {
    if (!v) return null;
    v = String(v).trim().toLowerCase().replace(/!important/, '').trim();
    let m;
    if ((m = v.match(/^#([0-9a-f]{3})\b/))) return m[1].split('').map(c => parseInt(c + c, 16));
    if ((m = v.match(/^#([0-9a-f]{6})\b/))) return [0, 2, 4].map(i => parseInt(m[1].substr(i, 2), 16));
    if ((m = v.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/))) return [+m[1], +m[2], +m[3]];
    m = v.match(/^[a-z]+/);
    return m && NAMED[m[0]] ? NAMED[m[0]] : null;
  }
  // Colour of an option's marker box -> 'green' | 'red' | 'yellow' | 'grey' | null
  function classifyColor(rgb) {
    if (!rgb) return null;
    const [r, g, b] = rgb, hi = Math.max(r, g, b), lo = Math.min(r, g, b);
    if (r >= 170 && g >= 170 && b <= 150 && Math.abs(r - g) <= 70) return 'yellow';
    if (g >= 90 && g >= r + 40 && g >= b + 30) return 'green';
    if (r >= 140 && r >= g + 70 && r >= b + 60) return 'red';
    if (hi - lo <= 25 && hi >= 80 && hi <= 215) return 'grey';
    return null;
  }
  function attr(tag, name) {
    const m = tag.match(new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
    return m ? (m[1] ?? m[2] ?? m[3]) : null;
  }
  function bgFromDecls(decls) {
    if (!decls) return null;
    const m = decls.match(/background(?:-color)?\s*:\s*([^;]+)/i);
    if (!m) return null;
    const tokens = m[1].trim().match(/#[0-9a-f]{3,6}\b|rgba?\([^)]*\)|[a-z]+/gi) || [];
    for (const t of tokens) { const c = parseColor(t); if (c) return c; }
    return null;
  }
  // Class name -> background colour, from the page's own <style> blocks
  function cssColorMap(html) {
    const map = {};
    const styleRe = /<style[^>]*>([\s\S]*?)<\/style>/gi;
    let s;
    while ((s = styleRe.exec(html))) {
      const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
      let r;
      while ((r = ruleRe.exec(s[1]))) {
        const c = bgFromDecls(r[2]);
        if (!c) continue;
        for (const sel of r[1].split(',')) {
          const cls = sel.trim().match(/\.([\w-]+)\s*$/);
          if (cls) map[cls[1].toLowerCase()] = c;
        }
      }
    }
    return map;
  }
  const LEGEND = [['green', /correct\s*option\s*selected/i], ['red', /wrong\s*option\s*selected/i], ['yellow', /^\s*correct\s*option\s*$/i], ['grey', /not\s*answered/i]];
  // The page's legend ("Correct Option selected", ...) is styled the same way as the option boxes:
  // learn which class means which mark from it.
  function learnLegend(html, cssMap) {
    const byClass = {};
    const elRe = /<([a-z0-9]+)\b([^>]*)>([^<]{3,40})</gi;
    let m;
    while ((m = elRe.exec(html))) {
      const text = m[3].replace(/&nbsp;/g, ' ');
      const hit = LEGEND.find(([, re]) => re.test(text));
      if (!hit) continue;
      for (const c of (attr(m[2], 'class') || '').split(/\s+/)) if (c) byClass[c.toLowerCase()] = hit[0];
    }
    return byClass;
  }
  // Mark on one option's box, looking at the box's own tag and anything inside it.
  function markOf(cellHtml, ctx) {
    const tagRe = /<([a-z0-9]+)\b([^>]*)>/gi;
    let m;
    while ((m = tagRe.exec(cellHtml))) {
      const attrs = m[2];
      for (const c of (attr(attrs, 'class') || '').split(/\s+/)) {
        const k = c.toLowerCase();
        if (k && ctx.legend[k]) return ctx.legend[k];
        if (k && ctx.css[k]) { const v = classifyColor(ctx.css[k]); if (v) return v; }
      }
      const v = classifyColor(bgFromDecls(attr(attrs, 'style'))) || classifyColor(parseColor(attr(attrs, 'bgcolor')));
      if (v) return v;
      const src = attr(attrs, 'src') || '';
      if (/wrong|cross|incorrect/i.test(src)) return 'red';
      if (/right|tick|correct/i.test(src)) return 'green';
    }
    return null;
  }
  // First table cell of a row (outer tag + inner html)
  function firstCell(rowHtml) {
    const m = rowHtml.match(/<t[dh]\b[^>]*>/i);
    if (!m) return null;
    const start = rowHtml.indexOf(m[0]);
    const end = rowHtml.search(/<\/t[dh]\s*>/i);
    return rowHtml.slice(start, end > start ? end : undefined);
  }
  function balancedLabel(text) {
    // "PART-C (General Engineering (Computer Science ...)) Hindi ..." -> "PART-C (General Engineering (...))"
    const open = text.indexOf('(');
    if (open < 0) return text.slice(0, 60).trim();
    let depth = 0;
    for (let i = open; i < text.length; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')' && --depth === 0) return text.slice(0, i + 1).trim();
    }
    return text.slice(0, 120).trim();
  }

  function parseCbexams(html) {
    const warnings = [];
    const ctx = { css: cssColorMap(html) };
    ctx.legend = learnLegend(html, ctx.css);
    const qPos = [];
    const qRe = /Q\.\s*No\.?\s*:?/gi;
    let m;
    while ((m = qRe.exec(html))) {
      const no = textOf(html.slice(m.index, m.index + 300)).match(/Q\.\s*No\.?\s*:?\s*(\d+)/i);
      if (no) qPos.push({ pos: m.index, no: +no[1] });
    }
    const headHtml = html.slice(0, qPos.length ? qPos[0].pos : html.length);
    const ht = textOf(headHtml);
    const header = {};
    const grab = re => { const x = ht.match(re); return x ? x[1].trim() : null; };
    header.roll = grab(/Roll\s*(?:No\.?|Number)\s*:?\s*([0-9A-Z]{6,})/i);
    header.name = grab(/Candidate\s*Name\s*:?\s*(.+?)\s*(?:Exam\s*Level|Test\s*Date)/i);
    header.examDate = grab(/Test\s*Date\s*:?\s*(.+?)\s*(?:Test\s*Time|Centre)/i);
    header.examTime = grab(/Test\s*Time(?:\s*and\s*Shift)?\s*:?\s*(.+?)\s*(?:Centre\s*Name|Correct\s*Option|Save|$)/i);
    header.venue = grab(/Centre\s*Name\s*:?\s*(.+?)\s*(?:Correct\s*Option|Wrong\s*Option|Save\s*\/|Undertaking|$)/i);
    // Exam level is a drop-down: take the selected option
    const sel = headHtml.match(/Exam\s*Level[\s\S]{0,600}?<select[\s\S]*?<\/select>/i);
    if (sel) {
      const opt = sel[0].match(/<option[^>]*selected[^>]*>([\s\S]*?)<\/option>/i) || sel[0].match(/<option[^>]*>([\s\S]*?)<\/option>/i);
      if (opt) header.subject = textOf(opt[1]);
    }
    if (!header.subject) header.subject = grab(/Exam\s*Level\s*:?\s*(.+?)\s*Test\s*Date/i);

    // Part headings, e.g. "PART-A (General Intelligence and Reasoning)"
    const parts = [];
    const pRe = /PART\s*-\s*([A-G])\s*\(/gi;
    while ((m = pRe.exec(html))) parts.push({ pos: m.index, label: balancedLabel(textOf(html.slice(m.index, m.index + 600))) });
    const sections = [], secIndex = new Map();
    const sectionFor = pos => {
      let label = null;
      for (const p of parts) if (p.pos < pos) label = p.label;
      label = label || header.subject || 'General Engineering';
      if (!secIndex.has(label)) { secIndex.set(label, sections.length); sections.push({ label }); }
      return secIndex.get(label);
    };
    header.branch = branchFromText(header.subject) || branchFromText(parts.map(p => p.label).join(' '));
    header.examDateISO = normDate(header.examDate);
    const shiftNo = shiftFromTime(header.examTime, null);
    const code = (header.branch && EXAM.branchCodes[header.branch]) || 'NA';

    const questions = [], seen = new Set();
    let marked = 0;
    for (let i = 0; i < qPos.length; i++) {
      const start = qPos[i].pos;
      let end = i + 1 < qPos.length ? qPos[i + 1].pos : html.length;
      const tail = html.slice(start + 10, end).search(/Hindi\s*version|Click\s*Here\s*to\s*Challenge|already\s*challenged|PART\s*-\s*[A-G]\s*\(/i);
      if (tail >= 0) end = start + 10 + tail;
      const block = html.slice(start, end);
      // option rows: every table row after the question's own row
      // complete rows only (the block ends where the next question's card begins)
      const rows = block.split(/<tr\b/i).slice(1)
        .filter(r => /<\/t[dh]\s*>/i.test(r) && !/Q\.\s*No/i.test(textOf(r.slice(0, 400))) && !/Hindi\s*version|Challenge/i.test(textOf(r)));
      let marks = rows.map(r => { const c = firstCell('<tr' + r); return c ? markOf(c, ctx) : null; });
      if (marks.length > 4) marks = marks.slice(-4);
      let chosen = null, correct = [];
      marks.forEach((mk, k) => {
        if (mk === 'green' || mk === 'red') chosen = k + 1;
        if (mk === 'green' || mk === 'yellow' || mk === 'grey') correct.push(k + 1);
      });
      // Layout without table rows: decide right / wrong from the marks alone
      if (!marks.length) {
        const all = [];
        const tRe = /<[a-z0-9]+\b[^>]*>/gi; let t;
        while ((t = tRe.exec(block))) { const mk = markOf(t[0], ctx); if (mk) all.push(mk); }
        if (all.includes('green')) { chosen = 9; correct = [9]; }
        else if (all.includes('red')) { chosen = 9; correct = all.some(x => x === 'yellow') ? [8] : []; }
        else if (all.some(x => x === 'yellow' || x === 'grey')) correct = [8];
        marks = all;
      }
      if (marks.some(Boolean)) marked++;
      const no = qPos[i].no;
      const sec = sectionFor(start);
      const key = no + '|' + sec;
      if (seen.has(key)) continue;
      seen.add(key);
      const qid = ['cbx', code, header.examDateISO || 'NA', shiftNo || 0, no].join('|');
      questions.push({ no, qid, optIds: [], chosen, correct, section: sec, status: chosen ? 'Answered' : 'Not Answered' });
    }
    if (!questions.length) warnings.push('NO_QUESTIONS');
    else if (!marked) warnings.push('NO_MARKS');
    else {
      const noKey = questions.filter(q => !q.correct.length).length;
      if (noKey === questions.length) warnings.push('NO_ANSWER_KEY');
      else if (noKey) warnings.push('PARTIAL_ANSWER_KEY');
    }
    return { format: 'cbexams', header, sections, questions, warnings };
  }

  function isCbexamsHtml(html) {
    return /Q\.\s*No\.?\s*:/i.test(html) && /(Correct\s*Option\s*selected|Click\s*Here\s*to\s*Challenge|CANDIDATE\s*RESPONSE\s*SHEET|cbexams)/i.test(html) &&
      !/class\s*=\s*["'][^"']*\b(question-pnl|questionPnlTbl)\b/i.test(html);
  }

  /**
   * parseResponseSheet(html) -> { format, header, sections:[{label}], questions:[...], warnings:[] }
   * warnings: NO_QUESTIONS, NO_MARKS (cbexams page but answer colours unreadable), NO_ANSWER_KEY,
   *           PARTIAL_ANSWER_KEY, PAPER1 (sheet is SSC JE Paper 1, not Paper 2)
   */
  function parseResponseSheet(html) {
    html = String(html || '');
    const out = isCbexamsHtml(html) ? parseCbexams(html) : parseDigialm(html);
    if (out.sections.some(s => /General\s*Intelligence|General\s*Awareness/i.test(s.label)) || out.questions.length > 150) out.warnings.push('PAPER1');
    return out;
  }

  // For cbexams links: the first page of a sheet and its other part pages (ViewCandResponse2.aspx, ...)
  function cbexamsPages(url, html) {
    let u;
    try { u = new URL(url); } catch (e) { return []; }
    if (!/(^|\.)cbexams\.com$/i.test(u.hostname)) return [];
    const key = u.searchParams.get('enckey') || u.searchParams.get('EncKey') || '';
    const dir = u.pathname.replace(/[^/]*$/, '');
    const pages = new Set();
    const linkRe = /ViewCandResponse(\d*)\.aspx(?:\?[^"'\s<>)]*)?/gi;
    let m;
    while ((m = linkRe.exec(String(html || '')))) {
      try { pages.add(new URL(m[0].replace(/&amp;/g, '&'), u.origin + dir).toString()); } catch (e) { /* ignore */ }
    }
    const nParts = (String(html || '').match(/Click\s*Here\s*for\s*PART\s*-\s*[A-G]/gi) || []).length;
    for (let n = 2; n <= nParts; n++) pages.add(u.origin + dir + 'ViewCandResponse' + n + '.aspx?EncKey=' + encodeURIComponent(key));
    const self = u.toString();
    return [...pages].filter(p => p !== self && !/ViewCandResponse(1)?\.aspx/i.test(new URL(p).pathname.split('/').pop()) && new URL(p).searchParams.toString());
  }
  // Normalise a pasted cbexams link (any part page) to its first page
  function cbexamsFirstPage(url) {
    try {
      const u = new URL(url);
      if (!/(^|\.)cbexams\.com$/i.test(u.hostname)) return url;
      const key = u.searchParams.get('enckey') || u.searchParams.get('EncKey');
      if (!key) return url;
      return u.origin + u.pathname.replace(/ViewCandResponse\d*\.aspx$/i, 'ViewCandResponse.aspx') + '?enckey=' + encodeURIComponent(key);
    } catch (e) { return url; }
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
      return /^https?:$/.test(x.protocol) && /(^|\.)(digialm|cbexams)\.com$/i.test(x.hostname);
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

  const CATKEY = { General: 'UR', EWS: 'EWS', OBC: 'OBC', SC: 'SC', ST: 'ST' };
  const num = v => (v === '' || v == null || !isFinite(+v)) ? null : +v;
  // Departments with admin overrides applied: { [id]: { vac:{..}, cut:{..} } }
  function departmentsFor(branch, overrides) {
    overrides = overrides || {};
    return EXAM.departments.filter(d => d.streams.includes(branch)).map(d => {
      const o = overrides[d.id] || {};
      const vac = {}, cut = {};
      for (const k of ['SC', 'ST', 'OBC', 'EWS', 'UR']) vac[k] = num(o.vac && o.vac[k]) ?? d.vac[k] ?? 0;
      for (const k of ['SC', 'ST', 'OBC', 'EWS', 'UR', 'OH', 'HH', 'VH', 'ExS']) {
        const v = num(o.cut && o.cut[k]);
        cut[k] = v != null ? { value: v, source: 'expected' } : (d.ref[k] != null ? { value: d.ref[k], source: '2025' } : null);
      }
      return { ...d, vac, cut, total: Object.values(vac).reduce((a, b) => a + b, 0) };
    });
  }
  /**
   * Expected department: per department, vacancies for the student's category and a status from the expected
   * cut-off (a reserved-category student can also take an unreserved seat, so the easier of the two counts);
   * plus the student's projected rank compared with all vacancies open to the stream.
   */
  function expectDepartments(o) {
    const cat = CATKEY[o.category] || 'UR';
    const hor = o.horizontal && o.horizontal !== 'None' ? o.horizontal : null;
    const rows = departmentsFor(o.branch, o.overrides).map(d => {
      const vacCat = d.vac[cat] || 0, vacUR = d.vac.UR || 0;
      const own = (hor && d.cut[hor]) || d.cut[cat];
      const options = [];
      if (own && (vacCat > 0 || (hor && d.cut[hor]))) options.push(own);
      if (cat !== 'UR' && d.cut.UR && vacUR > 0) options.push(d.cut.UR);
      const best = options.sort((a, b) => a.value - b.value)[0] || null;
      let status;
      if (!vacCat && !vacUR) status = 'no_vacancy';
      else if (!best) status = 'no_data';
      else if (o.marks >= best.value + 10) status = 'likely';
      else if (o.marks >= best.value - 10) status = 'borderline';
      else status = 'unlikely';
      return { id: d.id, dept: d.dept, post: d.post, maleOnly: !!d.maleOnly, vacCat, vacUR, vacTotal: d.total,
        cutoff: own ? own.value : null, cutoffSource: own ? own.source : null, urCutoff: d.cut.UR ? d.cut.UR.value : null, status,
        margin: best ? Math.round((o.marks - best.value) * 100) / 100 : null };
    });
    const order = { likely: 0, borderline: 1, no_data: 2, unlikely: 3, no_vacancy: 4 };
    rows.sort((a, b) => order[a.status] - order[b.status] || (b.margin ?? -1e9) - (a.margin ?? -1e9) || b.vacTotal - a.vacTotal);
    // Projected rank vs all vacancies open to the stream
    const sumCat = rows.reduce((a, r) => a + r.vacCat, 0), sumUR = rows.reduce((a, r) => a + r.vacUR, 0);
    const summary = { category: cat, vacCategory: sumCat, vacUR: sumUR, vacTotal: rows.reduce((a, r) => a + r.vacTotal, 0) };
    const total = o.total, k = o.ranks;
    const range = (r, pool) => {
      if (!r || !pool || r.of < 20) return null;
      const n = r.of, f = (r.rank - 1) / n, se = Math.sqrt(Math.max(f * (1 - f), 1 / n) / n);
      const c = x => Math.max(1, Math.round(x));
      return { low: c(pool * Math.max(0, f - 1.96 * se) + 1), high: c(pool * Math.min(1, f + 1.96 * se) + 1) };
    };
    const vsVac = (rg, vac) => !rg ? null : rg.high <= vac ? 'within' : rg.low <= vac ? 'borderline' : 'outside';
    if (total && k && k.overall) {
      summary.overallRange = range(k.overall, total);
      summary.urStatus = vsVac(summary.overallRange, sumUR);
      if (cat !== 'UR' && k.category) {
        summary.categoryRange = range(k.category, total * (k.category.of / Math.max(1, k.overall.of)));
        summary.categoryStatus = vsVac(summary.categoryRange, sumCat);
      }
    }
    return { rows, summary };
  }

  return { EXAM, departmentsFor, expectDepartments, cbexamsPages, cbexamsFirstPage, classifyColor, parseColor, projectRank, qualifying, parseResponseSheet, compactResponses, score, validateContact, isResponseUrl, normDate, shiftFromTime, branchFromText, textOf };
});
