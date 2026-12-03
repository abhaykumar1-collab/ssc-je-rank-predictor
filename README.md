# SSC JE Paper 2 Rank Predictor

Students paste their official SSC response sheet URL (mandatory) and give their phone, category, engineering stream (optional, auto-detected) and horizontal reservation, and tick a consent box. The tool reads the response sheet, checks every answer against the answer key shown on it, applies the Paper 2 marking scheme (+3 / −1) and shows marks, a predicted merit rank range, cut-off status ("Likely qualifying") and live overall, category, shift and horizontal ranks. Exam date and shift are read from the sheet. No login for students. Admins get a password-protected dashboard. The landing page follows the reference rank predictor's structure: hero with a sample scorecard, form, How it works and FAQ.

Built against the BRD "SSC JE Paper 2 – Rank Predictor" with these agreed decisions:

| Decision | What was built |
|---|---|
| Streams | Civil, Electrical, Mechanical only (SSC JE Paper 2 has no ECE or CS/IT paper); auto-detected from the sheet |
| Inputs | Answer Key URL (mandatory: marks are calculated only from it, no file upload), Phone, Category (UR / EWS / OBC / SC / ST), Engineering Stream (optional), Horizontal Reservation (None / OH / HH / VH / Ex-Servicemen), consent checkbox |
| Exam date & shift | Read from the response sheet, not asked (BRD listed them as inputs; changed to match the reference tool) |
| Overall rank | Ranked **within the same stream** (each stream sits a different paper) |
| Other ranks | Category rank, shift rank, horizontal reservation rank, "you vs average" |
| Predicted merit rank | Student's position among those who checked, projected to the total Paper II candidates of the stream (95% range); shown once 20+ students of the stream have checked and the admin has entered the total |
| Cut-off status | Against the admin's expected cut-off per stream and category; until set, against SSC's minimum qualifying marks (UR 30%, OBC/EWS 25%, others 20%) |
| Paper I marks | Not collected: for SSC JE 2026, final merit uses Paper II only |
| Left out (by choice) | Download score card; question-by-question review |

## Deploy on Vercel

The app is split the way Vercel expects: `public/` is served as static files and `api/index.js` is one serverless function for every `/api/*` route (see `vercel.json`). Vercel functions have no permanent disk, so results are stored in **Postgres**.

1. Push this folder to a Git repository and import it in Vercel (Framework preset: **Other**; leave build and output settings empty: `vercel.json` sets them).
2. In the Vercel project open **Storage → Create Database → Neon (Postgres)** and connect it to the project. This adds `DATABASE_URL` / `POSTGRES_URL` automatically. Choose a region close to India (for example Singapore).
3. In **Settings → Environment Variables** add `ADMIN_PASSWORD` (and optionally `SESSION_SECRET`, any long random text).
4. Redeploy. Tables are created automatically on the first request.
5. Check `https://<your-app>/api/health`: it should show `{"ok":true,"db":"pg","adminPasswordSet":true}`. The admin dashboard is at `/admin`.

If the database is not connected, the page shows a message saying so instead of crashing. Functions run in Mumbai (`bom1`), so SSC's site is reached from India.

## Run it on your own server (or locally)

Needs **Node.js 22**. Without `DATABASE_URL` it stores data in a local SQLite file (Node's built-in `node:sqlite`); with `DATABASE_URL` it uses Postgres.

```bash
npm install                   # installs the Postgres driver (pg)
cp .env.example .env          # set ADMIN_PASSWORD and SESSION_SECRET
export $(grep -v '^#' .env | xargs)
npm start                     # http://localhost:8080   admin: http://localhost:8080/admin
npm test                      # parser, scoring, ranks, admin API (450 simulated students)
TEST_PG_PORT=5432 npm test    # also runs the same suite against a local Postgres (user rp, database rptest)
```

Docker: `docker build -t rank-predictor . && docker run -p 8080:8080 -e ADMIN_PASSWORD=... -e SESSION_SECRET=... -v rp-data:/data rank-predictor`

## How it works

1. **Student submits** (`POST /api/predict`). The server checks the fields, then fetches the URL. Only `*.digialm.com` addresses are fetched (redirects included), with a 20 s timeout and 15 MB cap, so the server cannot be used to reach other sites.
2. **Parsing** (`lib/engine.js`). Reads the header (roll number, name, venue, exam date, exam time, subject) and every question panel: Question ID, Option IDs, Status, Chosen Option, and the correct option, marked on the sheet with the `rightAns` class (the green tick). "Answered and Marked for Review" counts as attempted, as SSC evaluates it.
3. **Checks**: not a response sheet → clear message; no answer key on the sheet yet → clear message; sheet branch differs from the selected branch → asks the student to fix it. Exam date and shift are taken from the sheet when present (the student's choice is the fallback).
4. **Scoring** by Option ID, so it is unaffected by option shuffling. Admin corrections are applied on top (see below).
5. **Storage**: one record per roll number. A student who submits again updates their record instead of adding a duplicate. Their compact responses are stored so everyone can be re-scored when the key changes.
6. **Ranks** are computed live from all stored results: rank = number of students with higher marks + 1 (ties share a rank). Each result has a link (`/?r=…`) the student can reopen later to see the updated rank.

## Admin dashboard (`/admin`)

* **Overview** (also shows horizontal reservation participation): unique visitors and page views, response URL submissions (successful / failed), students ranked, upload success rate; branch-wise and category-wise participation; exam date & shift-wise participation; rank distribution (marks bands by category); rank at marks (overall and per-category rank for 280, 260 … 0); top 25 rankers with contact details; daily activity; failed uploads by reason.
* **Students & contacts**: search by name, roll number or phone; filter by branch, category, date, shift; overall, category and shift rank for each; CSV export (opens in Excel); delete.
* **Answer key**: question-wise statistics (attempts, right %, key on sheet, most chosen option); flags questions where few students got it right. Corrections by Question ID: set correct Option ID(s), bonus (marks to everyone) or drop (no marks). Every stored result is re-scored at once.
* **Settings**: title; total Paper II candidates per stream (drives the predicted rank range); expected cut-off per stream for UR / EWS / OBC / SC / ST / OH / HH / VH / ExS; shift start times (used to read the shift from the sheet's exam time); marking scheme.

## Before launch (dependencies from the BRD)

1. **Test with a real response sheet URL.** The parser was built and tested on response sheets that copy SSC's digialm layout (`test/make-fixture.js`). As soon as any real SSC JE 2026 response sheet URL is available (Paper 1 uses the same layout), open it with the tool and confirm marks match a hand count. If the layout differs, only `lib/engine.js` needs changing.
2. **Check that SSC's server answers requests from your hosting provider.** Some government sites block cloud data-centre IPs. Marks can only be calculated from the URL, so if SSC blocks your host, students will get "could not open your answer key URL": host the app in India or route the fetch through an Indian proxy.
3. **Enter total Paper II candidates per stream** (from SSC's Paper I result) and **expected cut-offs** in Admin → Settings. Check the shift start times once the Paper II schedule is out.
4. **When SSC publishes the final answer key**, enter differences in Admin → Answer key.
5. Review the FAQ answer "What happens to my data?" and the consent text against your organisation's privacy policy, and add your logo in `public/index.html` if you want branding (the page is unbranded).

## Feasibility and timeline (for BRD section 8)

All BRD functions are built and tested. Remaining work is deployment (about 1 day: server, domain, HTTPS, backups) and the real-URL check above (a few hours once a URL is available), so a last-week-of-December launch is realistic.

## Files

```
api/index.js         Vercel serverless function (all /api/* routes)
bin/start.js         run as a normal Node server
lib/app.js           API, admin API, scoring flow
lib/store.js         storage: Postgres (DATABASE_URL) or SQLite file
lib/rank.js          rank and average queries, result report
public/engine.js     response-sheet parser and scoring (shared by server and browser)
vercel.json          Vercel routing, region, function timeout
public/              student page (index.html, app.js) and admin (admin.html, admin.js), styles.css
test/                tests and the synthetic response-sheet generator
demo/                adapter and build script for the claude.ai hosted demo (shows a labelled sample scorecard; it cannot open SSC links)
```
