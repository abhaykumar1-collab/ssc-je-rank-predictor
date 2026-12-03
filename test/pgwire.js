'use strict';
// Minimal PostgreSQL wire-protocol client used ONLY by the tests, standing in for the
// `pg` package (same Pool.query / connect / release shape). Trust auth, no TLS.
const net = require('net');

const NUM_INT = new Set([20, 21, 23]), NUM_FLOAT = new Set([700, 701, 1700]);

class Conn {
  constructor(opts) { this.opts = opts; this.queue = Promise.resolve(); }
  open() {
    return new Promise((resolve, reject) => {
      const sock = this.sock = net.connect(this.opts.port, this.opts.host);
      let buf = Buffer.alloc(0);
      this.handlers = null;
      sock.on('data', d => {
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 5) {
          const len = buf.readInt32BE(1);
          if (buf.length < len + 1) break;
          const type = String.fromCharCode(buf[0]), body = buf.subarray(5, len + 1);
          buf = buf.subarray(len + 1);
          this.onMsg(type, body);
        }
      });
      sock.on('error', reject);
      this.handlers = { ready: resolve, error: reject };
      const params = Buffer.from('user\0' + this.opts.user + '\0database\0' + this.opts.database + '\0\0');
      const head = Buffer.alloc(8); head.writeInt32BE(8 + params.length, 0); head.writeInt32BE(196608, 4);
      sock.write(Buffer.concat([head, params]));
    });
  }
  onMsg(type, b) {
    const h = this.handlers || {};
    if (type === 'R') { if (b.readInt32BE(0) !== 0) h.error && h.error(new Error('auth method not supported in test client')); }
    else if (type === 'T') {
      const n = b.readInt16BE(0); let o = 2; this.fields = [];
      for (let i = 0; i < n; i++) { const z = b.indexOf(0, o); const name = b.toString('utf8', o, z); o = z + 1; const oid = b.readInt32BE(o + 6); o += 18; this.fields.push({ name, oid }); }
    } else if (type === 'D') {
      const n = b.readInt16BE(0); let o = 2; const row = {};
      for (let i = 0; i < n; i++) {
        const len = b.readInt32BE(o); o += 4; const f = this.fields[i];
        if (len < 0) { row[f.name] = null; continue; }
        const s = b.toString('utf8', o, o + len); o += len;
        row[f.name] = NUM_INT.has(f.oid) ? parseInt(s, 10) : NUM_FLOAT.has(f.oid) ? parseFloat(s) : f.oid === 16 ? s === 't' : s;
      }
      this.rows.push(row);
    } else if (type === 'E') {
      const fields = {}; let o = 0;
      while (b[o]) { const code = String.fromCharCode(b[o]); const z = b.indexOf(0, o + 1); fields[code] = b.toString('utf8', o + 1, z); o = z + 1; }
      this.err = Object.assign(new Error(fields.M), { code: fields.C });
    } else if (type === 'Z') {
      const r = h.ready; this.handlers = null;
      if (this.err && h.error) { const e = this.err; this.err = null; h.error(e); } else if (r) r({ rows: this.rows || [] });
    }
  }
  run(text, values) {
    return new Promise((resolve, reject) => {
      this.rows = []; this.fields = []; this.err = null;
      this.handlers = { ready: resolve, error: reject };
      const cstr = s => Buffer.from(s + '\0');
      const msg = (t, body) => { const h = Buffer.alloc(5); h.write(t, 0); h.writeInt32BE(body.length + 4, 1); return Buffer.concat([h, body]); };
      const i16 = n => { const x = Buffer.alloc(2); x.writeInt16BE(n); return x; };
      const i32 = n => { const x = Buffer.alloc(4); x.writeInt32BE(n); return x; };
      const params = (values || []).map(v => v == null ? i32(-1) : (() => { const s = Buffer.from(String(v)); return Buffer.concat([i32(s.length), s]); })());
      this.sock.write(Buffer.concat([
        msg('P', Buffer.concat([cstr(''), cstr(text), i16(0)])),
        msg('B', Buffer.concat([cstr(''), cstr(''), i16(0), i16(params.length), ...params, i16(0)])),
        msg('D', Buffer.concat([Buffer.from('P'), cstr('')])),
        msg('E', Buffer.concat([cstr(''), i32(0)])),
        msg('S', Buffer.alloc(0))
      ]));
    });
  }
  query(text, values) { const p = this.queue.then(() => this.run(text, values)); this.queue = p.catch(() => {}); return p; }
}

// Pool-like wrapper: one shared connection is enough for the tests.
function createPool(opts) {
  const c = new Conn(opts);
  const ready = c.open();
  return {
    query: async (t, v) => { await ready; return c.query(t, v); },
    connect: async () => { await ready; return { query: (t, v) => c.query(t, v), release() {} }; },
    end: async () => { await ready; c.sock.end(); }
  };
}

module.exports = { createPool };
