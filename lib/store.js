'use strict';
/*
 * Storage with two drivers behind one async interface:
 *  - Postgres when DATABASE_URL / POSTGRES_URL is set (Vercel + Neon, Supabase, any Postgres)
 *  - SQLite file (Node's built-in node:sqlite) otherwise, for local runs or a single VM
 * SQL is written once with "?" placeholders and kept portable between both.
 */
const path = require('path');
const fs = require('fs');

const DEFAULT_SETTINGS = {
  examTitle: 'SSC JE 2026 Paper 2',
  totals: { Civil: null, Electrical: null, Mechanical: null, ECE: null, 'CS/IT': null }, // candidates appearing in Paper 2, per stream (projected rank)
  cutoffs: { Civil: {}, Electrical: {}, Mechanical: {}, ECE: {}, 'CS/IT': {} },          // expected cut-off per stream: { General: 180, OBC: 172, ..., OH: 120 }
  shiftStarts: { 1: '09:00', 2: '12:30', 3: '16:00' },
  marking: { correct: 3, wrong: 1 },
  deptOverrides: {},     // admin changes to department vacancies / expected cut-offs: { [deptId]: { vac:{SC..UR}, cut:{SC..UR,OH,HH,VH,ExS} } }
  acceptUploads: false   // backup: let students upload the saved response sheet page if links cannot be opened
};

function schema(kind) {
  const pk = kind === 'pg' ? 'BIGSERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY';
  const big = kind === 'pg' ? 'BIGINT' : 'INTEGER';
  const real = kind === 'pg' ? 'DOUBLE PRECISION' : 'REAL';
  return [
    `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS visits (id ${pk}, vid TEXT NOT NULL, day TEXT NOT NULL, ts ${big} NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS visits_vid ON visits(vid)`,
    `CREATE INDEX IF NOT EXISTS visits_day ON visits(day)`,
    `CREATE TABLE IF NOT EXISTS uploads (id ${pk}, ts ${big} NOT NULL, day TEXT, ok INTEGER NOT NULL, error TEXT, source TEXT, branch TEXT, ip TEXT)`,
    `CREATE TABLE IF NOT EXISTS submissions (
      id ${pk},
      token TEXT UNIQUE NOT NULL,
      roll TEXT UNIQUE,
      name TEXT, contact TEXT NOT NULL,
      category TEXT NOT NULL, horizontal TEXT NOT NULL DEFAULT 'None', branch TEXT NOT NULL,
      exam_date TEXT NOT NULL, shift INTEGER NOT NULL,
      exam_time TEXT, venue TEXT, subject TEXT,
      url TEXT, source TEXT,
      marks ${real} NOT NULL, right_n INTEGER NOT NULL, wrong_n INTEGER NOT NULL,
      attempted INTEGER NOT NULL, unattempted INTEGER NOT NULL, total_q INTEGER NOT NULL,
      accuracy ${real} NOT NULL,
      sections TEXT NOT NULL, responses TEXT NOT NULL, section_labels TEXT NOT NULL,
      consent_at ${big},
      created_at ${big} NOT NULL, updated_at ${big} NOT NULL, ip TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS sub_branch_marks ON submissions(branch, marks)`,
    `CREATE INDEX IF NOT EXISTS sub_cat ON submissions(branch, category, marks)`,
    `CREATE INDEX IF NOT EXISTS sub_shift ON submissions(branch, exam_date, shift, marks)`,
    `CREATE INDEX IF NOT EXISTS sub_horiz ON submissions(branch, horizontal, marks)`,
    `CREATE TABLE IF NOT EXISTS overrides (qid TEXT PRIMARY KEY, type TEXT NOT NULL, option_ids TEXT, note TEXT, updated_at ${big} NOT NULL)`
  ];
}

// ---------- SQLite driver ----------
function sqliteDriver(file) {
  const { DatabaseSync } = require('node:sqlite');
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  const q = {
    kind: 'sqlite',
    async all(sql, args = []) { return db.prepare(sql).all(...args); },
    async get(sql, args = []) { return db.prepare(sql).get(...args); },
    async run(sql, args = []) { db.prepare(sql).run(...args); },
    async tx(fn) { db.exec('BEGIN'); try { const r = await fn(q); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    async migrate() {
      const stmts = schema('sqlite');
      for (const st of stmts.filter(x => x.startsWith('CREATE TABLE'))) db.exec(st);
      // columns added after the first release
      const cols = t => db.prepare('PRAGMA table_info(' + t + ')').all().map(c => c.name);
      const sub = cols('submissions'), up = cols('uploads');
      if (!sub.includes('horizontal')) db.exec("ALTER TABLE submissions ADD COLUMN horizontal TEXT NOT NULL DEFAULT 'None'");
      if (!sub.includes('consent_at')) db.exec('ALTER TABLE submissions ADD COLUMN consent_at INTEGER');
      if (!up.includes('day')) db.exec('ALTER TABLE uploads ADD COLUMN day TEXT');
      for (const st of stmts.filter(x => x.startsWith('CREATE INDEX'))) db.exec(st);
    },
    async close() { db.close(); }
  };
  return q;
}

// ---------- Postgres driver ----------
function toPg(sql) { let i = 0; return sql.replace(/\?/g, () => '$' + (++i)); }
function pgDriver(url, opts = {}) {
  let pool = opts.pool;
  if (!pool) {
    const pg = require('pg');
    pg.types.setTypeParser(20, v => parseInt(v, 10));  // COUNT / SUM / BIGINT -> number
    pg.types.setTypeParser(1700, v => parseFloat(v));  // NUMERIC (AVG) -> number
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
    pool = new pg.Pool({
      connectionString: url,
      max: +process.env.PG_POOL_MAX || 3,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
      ssl: local || /sslmode=disable/.test(url) ? false : { rejectUnauthorized: false }
    });
  }
  const mk = runner => ({
    kind: 'pg',
    async all(sql, args = []) { return (await runner.query(toPg(sql), args)).rows; },
    async get(sql, args = []) { return (await runner.query(toPg(sql), args)).rows[0]; },
    async run(sql, args = []) { await runner.query(toPg(sql), args); }
  });
  const q = mk(pool);
  q.tx = async fn => {
    const client = await pool.connect();
    const cq = mk(client);
    try { await client.query('BEGIN'); const r = await fn(cq); await client.query('COMMIT'); return r; }
    catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
    finally { client.release(); }
  };
  q.migrate = async () => {
    // advisory lock: several serverless instances may start at once
    await q.tx(async t => {
      await t.run('SELECT pg_advisory_xact_lock(424242)');
      const stmts = schema('pg');
      for (const s of stmts.filter(x => x.startsWith('CREATE TABLE'))) await t.run(s);
      await t.run("ALTER TABLE submissions ADD COLUMN IF NOT EXISTS horizontal TEXT NOT NULL DEFAULT 'None'");
      await t.run('ALTER TABLE submissions ADD COLUMN IF NOT EXISTS consent_at BIGINT');
      await t.run('ALTER TABLE uploads ADD COLUMN IF NOT EXISTS day TEXT');
      for (const s of stmts.filter(x => x.startsWith('CREATE INDEX'))) await t.run(s);
    });
  };
  q.close = async () => { if (pool.end) await pool.end(); };
  return q;
}

async function open(opts = {}) {
  const url = opts.databaseUrl ?? (process.env.DATABASE_URL || process.env.POSTGRES_URL || '');
  let q;
  if (opts.pool || url) q = pgDriver(url, opts);
  else {
    if (process.env.VERCEL) throw Object.assign(new Error('NO_DATABASE'), { code: 'NO_DATABASE' });
    q = sqliteDriver(opts.dbFile || process.env.DB_FILE || path.join(__dirname, '..', 'data', 'rank-predictor.db'));
  }
  await q.migrate();
  return q;
}

async function getSettings(q) {
  const out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  for (const r of await q.all('SELECT key, value FROM settings')) {
    try { out[r.key] = JSON.parse(r.value); } catch (e) { /* ignore bad row */ }
  }
  return out;
}
async function setSetting(q, key, value) {
  await q.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, JSON.stringify(value)]);
}
async function getOverrides(q) {
  const o = {};
  for (const r of await q.all('SELECT * FROM overrides')) {
    o[r.qid] = { type: r.type, optionIds: r.option_ids ? r.option_ids.split('|') : [], note: r.note || '', updatedAt: +r.updated_at };
  }
  return o;
}

module.exports = { open, getSettings, setSetting, getOverrides, DEFAULT_SETTINGS };
