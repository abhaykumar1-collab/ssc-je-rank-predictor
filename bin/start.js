'use strict';
// Run as a normal Node server (local machine, VM or Docker):  node bin/start.js
const http = require('http');
const crypto = require('crypto');
const { createApp } = require('../lib/app');

(async () => {
  if (!process.env.ADMIN_PASSWORD) {
    process.env.ADMIN_PASSWORD = crypto.randomBytes(9).toString('base64url');
    console.log('\n  ADMIN_PASSWORD not set. Temporary admin password for this run: ' + process.env.ADMIN_PASSWORD + '\n');
  }
  const app = await createApp({ serveStatic: true });
  const port = +process.env.PORT || 8080;
  http.createServer(app.handle).listen(port, () =>
    console.log('SSC JE Paper 2 Rank Predictor on http://localhost:' + port + '  (admin: /admin, database: ' + app.store.kind + ')'));
})().catch(e => { console.error(e); process.exit(1); });
