// One command for the whole morning report (0.9): screenshots, PDF pages, speed numbers, baseline check, HTML, package.
// Usage: node make-report.mjs [--date YYYY-MM-DD[x]] [--resume] [--only text,text] [--skip shots,pdf,perf,baseline,speedcheck,zip] [--perf text,text | all]
// Sites: report-sites.json; PDFs: review-pdfs.json; approved (baseline) pages are left out. Every site runs in its own
// process with a time limit and one retry, one at a time (the speed numbers need a quiet machine). Never stops on a
// failed site: failures are listed. Output: reports/<date>/ (index.html + img/ to publish, summary.json, summary.txt).
// Live speed: 4 fixed sites (PERF_SITES) plus those named with --perf; `--perf all` for a run that changed theming speed.
// The baseline result is reused when it was a full check of the same extension files less than 12 hours ago.
// --resume keeps the finished sites of an interrupted run. Exit code 0 unless the page itself could not be built.
import { spawn, execFileSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { baselineItems } from './approved.mjs';
import { buildReport, collectSites, localDate, speedSummary } from './report.js';
import { hostDir } from './render.js';
import { reviewPdfList } from './pdf-check.js';
import { codeHash } from './code-hash.mjs';
import { buildDatedZip } from './dated-zip.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const WORK = path.join(here, 'out', 'report-run');
const MIN = 60000;

/** First free report name for a day: 2026-12-18, then 2026-12-18b, c, ... (old votes stay on the old name). */
export function freeDate(day, taken) {
  if (!taken.includes(day)) return day;
  for (const c of 'bcdefghijklmnopqrstuvwxyz') if (!taken.includes(day + c)) return day + c;
  throw new Error(`no free report name for ${day}`);
}

/** Did the screenshots of one site work? '' = yes, 'skip: ...' = don't retry, else the reason to retry. */
export function shotsProblem(meta) {
  if (!meta) return 'no result written';
  if (meta.skipped) return `skip: ${meta.skipped}`;
  // An error page or an empty first screen instead of the site or of our theme says nothing about either (uffizi.it, nivea.com).
  const failed = Object.entries(meta.failed || {}).concat(Object.entries(meta.notRendered || {}).filter(([f, r]) => /blank/.test(r) && (f === 'light.png' || f === 'dp.png')));
  return failed.length ? failed.map(([f, r]) => `${f}: ${r}`).join('; ') : '';
}

/** The commit the newest other report was built from: compare our speed with it. Null when unknown. */
function lastReportCommit(reports, date) {
  const all = fs.readdirSync(reports).filter((d) => d !== date).map((d) => ({ s: readJson(path.join(reports, d, 'summary.json')), f: path.join(reports, d, 'summary.json') })).filter((r) => r.s);
  const last = all.map((r) => ({ ...r, t: fs.statSync(r.f).mtimeMs })).sort((a, b) => b.t - a.t)[0];
  if (!last) return null;
  if (last.s.commit) return last.s.commit;
  try { return execFileSync('git', ['rev-list', '-1', `--before=${new Date(last.t - last.s.minutes * MIN).toISOString()}`, 'HEAD'], { cwd: repo }).toString().trim() || null; } catch { return null; }
}

export const PERF_SITES = ['stripe.com', 'ikea.com', 'coursera.org', 'notion.com'];
/** Is the live speed of this site measured? `extra`: the --perf option (null, 'all' or 'text,text'). */
export function measured(id, extra) {
  if (extra === 'all') return true;
  return [...PERF_SITES, ...(extra || '').split(',').filter(Boolean)].some((t) => id.includes(t));
}

/** Can the last baseline check stand for this one: full, same extension files, same approved pages, under 12 hours old? */
export function reusable(last, hash, ids, now = Date.now()) {
  if (!last || !last.code || last.code !== hash) return false;
  const age = now - Date.parse(last.at);
  if (!(age >= 0 && age < 12 * 3600000)) return false;
  const had = new Set(last.results.map((x) => x.id));
  return had.size === ids.length && ids.every((id) => had.has(id));
}

/** Speed rows of the newest other report made on this machine: { url: rows }. */
function lastSpeed(reports, date, machine) {
  const out = {};
  const all = fs.readdirSync(reports).filter((d) => d !== date).map((d) => path.join(reports, d, 'summary.json')).filter((f) => fs.existsSync(f));
  for (const f of all.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)) {
    const s = readJson(f);
    if (!s || s.machine !== machine) continue;
    const seen = new Set(Object.keys(out)); // a site not measured last time: its newest older numbers
    for (const row of s.perf || []) if (!seen.has(row.url)) (out[row.url] = out[row.url] || []).push(row);
  }
  return out;
}

/** At most 20 lines, each at most 200 characters. */
export function summaryText(s) {
  const cut = (l) => (l.length > 200 ? l.slice(0, 197) + '...' : l);
  const some = (list, f, n) => [...list.slice(0, n).map(f), ...(list.length > n ? [`  ... and ${list.length - n} more`] : [])];
  return [
    `report ${s.date}: ${s.sites.ok} sites ok, ${s.sites.failed.length} failed; ${s.pdfs.ok} PDF pages ok, ${s.pdfs.failed.length} failed; ${s.minutes} min`,
    ...some([...s.sites.failed, ...s.pdfs.failed], (f) => `  failed ${f.id}: ${f.reason}`, 4),
    `baseline: ${s.baseline.problem || `${s.baseline.items} items, ${s.baseline.regressions.length} regression(s)`}`,
    ...some(s.baseline.regressions, (r) => `  ${r.id}: ${r.reasons.join('; ')}`, 4),
    `speed: ${s.speed.measured} sites measured, ${s.speed.flags.length} with red flags${s.speed.failed.length ? `, not measured: ${s.speed.failed.join(', ')}` : ''}`,
    ...some(s.speed.flags, (f) => `  ${f.id}: ${f.what.join("; ")}`, 4),
    ...(s.speedCheck ? [`speed of approved pages vs the last report: ${s.speedCheck}`] : []),
    `package: ${s.zip}`,
    ...(s.testZip ? [`test zip: ${s.testZip}`] : []),
    `publish: ${s.folder} (${s.files} files)`,
  ].map(cut).join('\n');
}

// Runs a script; kills its whole process tree (browsers included) at the time limit.
function run(cmd, args, { cwd = here, limit, log }) {
  return new Promise((resolve) => {
    const out = fs.openSync(log, 'a');
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', out, out], windowsHide: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child.pid); }, limit);
    const end = (code) => { clearTimeout(timer); fs.closeSync(out); resolve({ code, timedOut }); };
    child.once('error', () => end(-1));
    child.once('exit', end);
  });
}
function killTree(pid) {
  if (process.platform === 'win32') { try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} }
  else { try { process.kill(pid, 'SIGKILL'); } catch {} }
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const node = process.execPath;

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : null; };
  const resume = args.includes('--resume');
  const skip = new Set((opt('skip') || '').split(',').filter(Boolean));
  const only = opt('only') ? opt('only').split(',') : null;
  const wanted = (id) => !only || only.some((o) => id.includes(o));
  const reports = path.join(repo, 'reports');
  fs.mkdirSync(reports, { recursive: true });
  const prev = resume ? readJson(path.join(WORK, 'run.json')) : null;
  const date = opt('date') || (prev && prev.date) || freeDate(localDate(), fs.readdirSync(reports));
  if (!/^\d{4}-\d\d-\d\d[a-z]?$/.test(date)) throw new Error(`bad --date ${date}`);
  if (!resume) fs.rmSync(WORK, { recursive: true, force: true });
  const shots = path.join(WORK, 'shots'), perfDir = path.join(WORK, 'perf'), logs = path.join(WORK, 'logs');
  for (const d of [shots, perfDir, logs]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(WORK, 'run.json'), JSON.stringify({ date, started: (prev && prev.started) || new Date().toISOString() }));
  const t0 = Date.now();
  const say = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${m}`);
  const approved = new Set(baselineItems().map((i) => i.id));
  const cfg = readJson(path.join(here, 'report-sites.json'));
  const sites = [...cfg.noDark, ...cfg.ownDark].map((s) => ({ ...s, id: hostDir(s.url) })).filter((s) => !approved.has(s.id) && wanted(s.id));
  const pdfs = (await reviewPdfList()).map((p) => ({ ...p, short: p.id, id: `pdf-${p.id}` })).filter((p) => !approved.has(p.id) && wanted(p.id));
  const S = { date, machine: `${os.hostname()} ${os.cpus()[0].model.trim()}`, commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo }).toString().trim(), sites: { ok: 0, failed: [] }, pdfs: { ok: 0, failed: [] }, baseline: { items: 0, regressions: [] }, speed: { measured: 0, flags: [], failed: [] } };
  say(`${sites.length} sites, ${pdfs.length} PDF pages -> reports/${date}`);

  // One item, at most two tries. check() returns '' when fine.
  const attempt = async (id, args, limit, check) => {
    if (resume && !check()) return '';
    let why = '';
    for (let t = 1; t <= 2; t++) {
      const r = await run(node, args, { limit, log: path.join(logs, `${id}.log`) });
      why = check();
      if (why && r.timedOut) why = `time limit (${limit / MIN} min): ${why}`;
      if (!why || why.startsWith('skip:')) break;
    }
    say(`${id}: ${why || 'ok'}`);
    return why;
  };

  if (!skip.has('shots')) for (const s of sites) {
    const why = await attempt(s.id, ['report-shots.js', '--url', s.url, '--out', shots], 8 * MIN, () => shotsProblem(readJson(path.join(shots, s.id, 'meta.json'))));
    if (why) S.sites.failed.push({ id: s.id, reason: why }); else S.sites.ok++;
  }
  if (!skip.has('pdf')) for (const p of pdfs) {
    const dir = path.join(shots, p.id);
    const why = await attempt(p.id, ['pdf-check.js', '--report-only', shots, '--only', p.short], 5 * MIN, () => (['meta.json', 'light.png', 'dp.png'].every((f) => fs.existsSync(path.join(dir, f))) ? '' : 'page not rendered'));
    if (why) S.pdfs.failed.push({ id: p.id, reason: why }); else S.pdfs.ok++;
  }
  if (!skip.has('baseline')) {
    const file = path.join(repo, 'eval', 'baseline', 'last.json'), from = new Date().toISOString();
    const reuse = reusable(readJson(file), codeHash(path.join(repo, 'extension')), baselineItems().map((i) => i.id));
    const r = reuse ? {} : await run(node, ['baseline.js', 'check'], { limit: 40 * MIN, log: path.join(logs, 'baseline.log') });
    const last = readJson(file);
    if (reuse) say(`baseline: result of ${last.at} reused, same code`);
    if (!last || (!reuse && last.at < from)) S.baseline.problem = `check did not finish (${r.timedOut ? 'time limit' : `exit ${r.code}`}), see ${path.join(logs, 'baseline.log')}`;
    else {
      S.baseline.items = last.results.length;
      S.baseline.regressions = last.results.filter((x) => x.regression).map((x) => ({ id: x.id, reasons: x.reasons }));
    }
    say(`baseline: ${S.baseline.problem || `${S.baseline.regressions.length} regression(s)`}`);
  }
  // Speed last and alone: nothing else of ours runs meanwhile.
  const perf = [];
  const before = lastSpeed(reports, date, S.machine);
  if (!skip.has('perf')) for (const s of sites) {
    if (!measured(s.id, opt('perf'))) continue;
    if (shotsProblem(readJson(path.join(shots, s.id, 'meta.json'))).startsWith('skip:')) continue; // bot check: don't visit again
    const file = path.join(perfDir, `${s.id}.json`);
    const why = await attempt(`perf-${s.id}`, ['load-check.js', s.url, '--slow', '--json', file], 14 * MIN, () => { const rows = readJson(file); return rows && rows.length === 4 ? '' : `${rows ? rows.length : 0} of 4 measurements`; });
    const rows = readJson(file);
    if (rows) perf.push(...rows);
    if (why) S.speed.failed.push(s.id);
    const sp = speedSummary(rows, s.url, before[s.url]);
    if (!sp) continue;
    S.speed.measured++;
    const what = sp.visits.flatMap((v) => v.items.filter((i) => i.bad).map((i) => `${v.visit}: ${i.k.replace(/ \(.*/, '')} ${i.was ?? '-'} -> ${i.on}`));
    if (what.length) S.speed.flags.push({ id: s.id, what });
  }
  if (perf.length) fs.writeFileSync(path.join(WORK, 'perf.json'), JSON.stringify(perf, null, 1));

  // The approved pages: is our own work slower than in the last report? (saved copies, both versions in turns)
  let baseSpeed = null;
  const ref = skip.has('speedcheck') || only ? null : lastReportCommit(reports, date);
  if (ref) {
    const lastFile = path.join(repo, 'eval', 'baseline', 'last-speed.json');
    const from = (prev && prev.started) || new Date().toISOString();
    let last = readJson(lastFile), r = {};
    // A resumed build keeps the check that this report already made.
    if (!(prev && prev.started && last && last.at >= from)) {
      r = await run(node, ['speed-check.mjs', '--ref', ref], { limit: 40 * MIN, log: path.join(logs, 'speedcheck.log') });
      last = readJson(lastFile);
    }
    if (last && last.at >= from) baseSpeed = last;
    const slow = baseSpeed && baseSpeed.results.filter((x) => x.bad).map((x) => x.id);
    S.speedCheck = !slow ? `did not finish (${r.timedOut ? 'time limit' : `exit ${r.code}`})` : slow.length ? `slower or not measured: ${slow.join(', ')}` : `${baseSpeed.results.length} pages, none slower`;
    say(`speed check: ${S.speedCheck}`);
  }

  const destDir = path.join(reports, date);
  fs.mkdirSync(destDir, { recursive: true });
  const { files } = buildReport({ date, groups: collectSites(shots, approved), outDir: shots, destDir, perf, prevPerf: before, baseSpeed });
  S.perf = perf;
  S.folder = destDir;
  S.files = files.length;

  S.zip = 'skipped';
  if (!skip.has('zip')) {
    const ext = path.join(repo, 'extension'), log = path.join(logs, 'zip.log');
    if (!fs.existsSync(path.join(ext, 'pdf', 'vendor', 'pdf.min.mjs'))) await run(node, ['scripts/vendor-pdfjs.mjs'], { cwd: ext, limit: 2 * MIN, log });
    const version = readJson(path.join(ext, 'manifest.json')).version;
    const zip = path.join(repo, 'release', `dark_passenger-${version}.zip`);
    const before = Date.now();
    await run(node, [path.join(ext, 'node_modules', 'web-ext', 'bin', 'web-ext.js'), 'build', '--artifacts-dir', path.join('..', 'release'), '--overwrite-dest'], { cwd: ext, limit: 5 * MIN, log });
    S.zip = fs.existsSync(zip) && fs.statSync(zip).mtimeMs >= before - 2000 ? `${zip} (${Math.round(fs.statSync(zip).size / 1024)} KB)` : `BUILD FAILED, see ${log}`;
  }
  if (!skip.has('zip')) {
    try { const z = buildDatedZip(date.slice(0, 10)); S.testZip = `${path.basename(z.zip)} (lint: 0 errors, ${z.warnings} warnings)`; } catch (e) { S.testZip = `FAILED: ${e.message}`; }
  }
  S.minutes = Math.round((Date.now() - t0) / MIN);
  fs.writeFileSync(path.join(destDir, 'summary.json'), JSON.stringify(S, null, 1));
  fs.writeFileSync(path.join(destDir, 'summary.txt'), summaryText(S) + '\n');
  console.log(summaryText(S));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`make-report failed: ${e.stack}`); process.exitCode = 1; });
}
