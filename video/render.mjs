#!/usr/bin/env node
// Render a video page (template.html + video.js + voice/timeline.js) with headless Chromium and ffmpeg.
//   node render.mjs <index.html> --out video.mp4 [--audio voice/voice.wav] [--fps 30] [--crf 20]
//                   [--poster auto|<s>] [--from <s>] [--to <s>]
//   node render.mjs <index.html> --stills auto|<s,s,...> [--out-dir stills]
// Playwright is resolved from the page's folder upward, then the cwd; it is not bundled.
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const opt = {};
const pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) { pos.push(a); continue; }
  const next = argv[i + 1];
  if (next === undefined || next.startsWith('--')) opt[a.slice(2)] = true;
  else { opt[a.slice(2)] = next; i++; }
}
const die = m => { console.error('render: ' + m); process.exit(1); };
if (!pos[0] || !fs.existsSync(pos[0])) die('usage: render.mjs <index.html> --out video.mp4 | --stills auto --out-dir <dir>');
const html = path.resolve(pos[0]);
const slug = s => String(s).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();

function loadChromium() {
  for (const base of [path.dirname(html), process.cwd()]) {
    const req = createRequire(path.join(base, 'noop.js'));
    for (const name of ['playwright', 'playwright-core', '@playwright/test']) {
      try { return req(name).chromium; } catch {}
    }
  }
  die(`Playwright not found from ${path.dirname(html)} or the cwd.\n` +
    `  Install it beside the page: npm i --prefix "${path.dirname(html)}" playwright\n` +
    `  Browser missing after that: (cd "${path.dirname(html)}" && npx playwright install chromium)`);
}

const chromium = loadChromium();
const browser = await chromium.launch().catch(e =>
  die('Chromium failed to launch: ' + e.message.split('\n')[0] + '\n  Try: npx playwright install chromium'));
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await ctx.addInitScript(() => { window.__RENDER = true; });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto(pathToFileURL(html).href);

let info;
try {
  info = await page.evaluate(async () => {
    const v = window.__video;
    if (!v) throw new Error('window.__video missing: the engine did not start (syntax error in video.js?)');
    if (v.error) throw new Error(v.error);
    await v.ready;
    return { w: v.width, h: v.height, duration: v.duration, marks: v.marks(), poster: v.poster() };
  });
} catch (e) {
  await browser.close();
  die('page failed: ' + e.message + (errs.length ? '\n  ' + errs.join('\n  ') : ''));
}
await page.setViewportSize({ width: info.w, height: info.h });
const seek = t => page.evaluate(x => window.__video.seek(x), t);
const shoot = type => page.screenshot(type === 'png' ? { type: 'png' } : { type: 'jpeg', quality: 92 });

if (opt.stills) {
  const dir = path.resolve(opt['out-dir'] || 'stills');
  fs.mkdirSync(dir, { recursive: true });
  const marks = opt.stills === true || opt.stills === 'auto'
    ? info.marks
    : String(opt.stills).split(',').map(s => ({ t: +s, label: 't' }));
  for (const m of marks) {
    await seek(m.t);
    const f = path.join(dir, `${m.t.toFixed(2).padStart(7, '0')}-${slug(m.label)}.png`);
    fs.writeFileSync(f, await shoot('png'));
    console.log(f);
  }
  await browser.close();
  if (errs.length) console.error('page errors:\n  ' + errs.join('\n  '));
  process.exit(0);
}

const out = path.resolve(opt.out || 'video.mp4');
fs.mkdirSync(path.dirname(out), { recursive: true });
const fps = +(opt.fps || 30);
const from = Math.max(0, +(opt.from || 0));
const to = Math.min(opt.to ? +opt.to : info.duration, info.duration);
const N = Math.round((to - from) * fps);
if (!(N > 0)) die(`nothing to render (from ${from} to ${to})`);
const audio = opt.audio && path.resolve(opt.audio);
if (audio && !fs.existsSync(audio)) die('audio not found: ' + audio);

const ff = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-'];
if (audio) ff.push('-ss', String(from), '-i', audio);
ff.push('-map', '0:v');
if (audio) ff.push('-map', '1:a', '-c:a', 'aac', '-b:a', '160k', '-af', 'apad', '-shortest');
ff.push('-c:v', 'libx264', '-preset', 'medium', '-crf', String(opt.crf || 20), '-pix_fmt', 'yuv420p', '-r', String(fps), '-movflags', '+faststart', out);
const proc = spawn('ffmpeg', ff, { stdio: ['pipe', 'inherit', 'inherit'] });
let ffErr = null;
proc.on('error', e => { ffErr = e; });
proc.stdin.on('error', e => { ffErr = e; });
const closed = new Promise(res => proc.on('close', res));

console.log(`rendering ${N} frames (${(to - from).toFixed(2)}s at ${fps}fps, ${info.w}x${info.h}) -> ${out}`);
const t0 = Date.now();
let lastPct = -1;
for (let i = 0; i < N; i++) {
  await seek(from + i / fps);
  const buf = await shoot('jpeg');
  if (ffErr || proc.exitCode !== null) die('ffmpeg stopped early' + (ffErr ? ': ' + ffErr.message : ''));
  if (!proc.stdin.write(buf)) await new Promise(r => proc.stdin.once('drain', r));
  const pct = Math.floor((i * 100) / N);
  if (pct % 10 === 0 && pct !== lastPct) {
    lastPct = pct;
    const el = (Date.now() - t0) / 1000;
    console.log(`  ${pct}%  ${el.toFixed(0)}s elapsed, ~${((el / (i + 1)) * (N - i - 1)).toFixed(0)}s left`);
  }
}
proc.stdin.end();
const code = await closed;
if (code !== 0) die('ffmpeg exited ' + code);

if (opt.poster) {
  const pt = opt.poster === true || opt.poster === 'auto' ? info.poster : +opt.poster;
  await seek(pt);
  const pf = path.join(path.dirname(out), 'poster.jpg');
  fs.writeFileSync(pf, await page.screenshot({ type: 'jpeg', quality: 90 }));
  console.log(`poster ${pf} (t=${pt.toFixed(2)}s)`);
}
await browser.close();

const probe = args => parseFloat(execFileSync('ffprobe', ['-v', 'error', ...args, out]).toString());
let frames = NaN, dur = NaN;
try {
  frames = probe(['-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0']);
  dur = probe(['-show_entries', 'format=duration', '-of', 'csv=p=0']);
} catch (e) { console.error('ffprobe failed: ' + e.message); }
const mb = fs.statSync(out).size / 1e6;
console.log(`${out}\n  ${info.w}x${info.h} ${fps}fps ${dur.toFixed(2)}s ${mb.toFixed(1)} MB, frames ${frames}/${N} ${frames === N ? 'OK' : 'MISMATCH'}` +
  ` (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
if (errs.length) console.error('page errors:\n  ' + errs.join('\n  '));
if (frames !== N) process.exitCode = 2;
