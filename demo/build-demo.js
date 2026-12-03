'use strict';
// Builds demo/dist/index.html: the student page + admin view in one self-contained file
// for hosting as a claude.ai artifact (uses demo/adapter.js instead of the server).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');

const index = rd('public/index.html'), admin = rd('public/admin.html');
const bodyOf = html => html.slice(html.indexOf('<body>') + 6, html.indexOf('<div class="toast"'));
const adminStyle = admin.match(/<style>([\s\S]*?)<\/style>/)[1];
const labeler = index.match(/<script>(new MutationObserver[\s\S]*?)<\/script>/)[1];

const must = (str, a, b) => { if (!str.includes(a)) throw new Error('build: missing ' + a.slice(0, 60)); return str.replace(a, b); };
let student = bodyOf(index);
student = must(student, '<a href="#faq">FAQ</a></nav>', '<a href="#faq">FAQ</a><a id="adminLink" class="hide" href="#admin">Admin</a></nav>');
student = must(student, 'No sign-up needed.</p>', 'No sign-up needed.</p>\n        <p style="font-size:14px;opacity:.8">Demo version: shows a sample scorecard. The full version reads your answer key URL and calculates your real marks and rank.</p>');
let adminBody = bodyOf(admin);
adminBody = must(adminBody, '<a class="mark" href="./">', '<a class="mark" href="#">');
adminBody = must(adminBody, '<button class="btn small ghost hide" id="logout"', '<a href="#" style="color:#fff;font-weight:600;margin-left:12px">Student page</a><button class="btn small ghost hide" id="logout"');

const scripts = ['public/engine.js', 'demo/adapter.js', 'public/app.js', 'public/admin.js'].map(rd);
for (const s of scripts) if (/<\/script/i.test(s)) throw new Error('script contains </script');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SSC JE Paper 2 Rank Predictor</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Libre+Caslon+Text&display=swap">
<style>
${rd('public/styles.css')}
${adminStyle}
#logout,#login{display:none!important}
</style>
<script>${labeler}</script>
</head>
<body>
<div id="studentApp">
${student}
</div>
<div id="adminApp" class="hide">
${adminBody}
</div>
<div class="toast" id="toast" role="status"></div>
${scripts.map(s => '<script>\n' + s + '\n</script>').join('\n')}
</body>
</html>
`;
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist', 'index.html'), html);
console.log('built demo/dist/index.html', (html.length / 1024).toFixed(1) + ' KB');
