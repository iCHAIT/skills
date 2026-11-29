#!/usr/bin/env node
// Script lines -> per-line speech, one voice.wav, and the timeline the video page reads.
//   node voice.mjs <script.json> --out-dir <work>/voice [--engine kokoro|say|none] [--voice <name>]
//                  [--speed 1] [--lead 0.6] [--gap 0.35] [--tail 1.5]
// script.json: {"lines":[{"id":"l1","text":"...","hold":0.5}, {"id":"l2","silent":true,"hold":1.5}]}
// The audio length of each line sets its time on screen. Unchanged lines are not re-voiced.
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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
const die = m => { console.error('voice: ' + m); process.exit(1); };
if (!pos[0] || !fs.existsSync(pos[0])) die('usage: voice.mjs <script.json> --out-dir <dir> [--engine kokoro|say|none]');

const SR = 24000;
const parsed = JSON.parse(fs.readFileSync(pos[0], 'utf8'));
const lines = Array.isArray(parsed) ? parsed : parsed.lines;
if (!Array.isArray(lines) || !lines.length) die('script has no lines');
const seen = new Set();
for (const l of lines) {
  if (!l.id || seen.has(l.id)) die(`every line needs a unique id (bad: ${JSON.stringify(l.id)})`);
  seen.add(l.id);
  if (!l.silent && !String(l.text || '').trim()) die(`line ${l.id} has no text (mark it "silent": true for a pause)`);
}

const engine = opt.engine || 'kokoro';
if (!['kokoro', 'say', 'none'].includes(engine)) die('engine must be kokoro, say or none');
const voice = opt.voice && opt.voice !== true ? opt.voice : engine === 'kokoro' ? 'af_heart' : '';
const speed = +(opt.speed || 1);
const lead = +(opt.lead ?? 0.6), gap = +(opt.gap ?? 0.35), tail = +(opt.tail ?? 1.5);
const dir = path.resolve(opt['out-dir'] || 'voice');
const rawDir = path.join(dir, 'raw');
fs.mkdirSync(rawDir, { recursive: true });

const spoken = lines.filter(l => !l.silent);
const rawFile = l => path.join(rawDir, `${l.id}-${crypto.createHash('sha1').update([engine, voice, speed, l.text].join('|')).digest('hex').slice(0, 10)}.wav`);
const todo = engine === 'none' ? [] : spoken.filter(l => !fs.existsSync(rawFile(l)));
const ffmpeg = args => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);

if (engine === 'kokoro' && todo.length) {
  try { execFileSync('uv', ['--version'], { stdio: 'ignore' }); } catch { die('uv not found: install uv, or use --engine say|none'); }
  const py = path.join(rawDir, '_kokoro.py');
  fs.writeFileSync(py, [
    'import json, sys',
    'import numpy as np',
    'import soundfile as sf',
    'from kokoro import KPipeline',
    'todo = json.load(open(sys.argv[1])); voice = sys.argv[2]; speed = float(sys.argv[3])',
    "pipe = KPipeline(lang_code=voice[0], repo_id='hexgrad/Kokoro-82M')",
    'for item in todo:',
    "    parts = [np.asarray(a) for _, _, a in pipe(item['text'], voice=voice, speed=speed) if a is not None]",
    "    sf.write(item['file'], np.concatenate(parts) if parts else np.zeros(2400), 24000)",
    "    print('voiced', item['id'], flush=True)",
    ''
  ].join('\n'));
  const job = path.join(rawDir, '_todo.json');
  fs.writeFileSync(job, JSON.stringify(todo.map(l => ({ id: l.id, text: l.text, file: rawFile(l) }))));
  console.log(`kokoro: voicing ${todo.length} line(s) with ${voice} (first run downloads the model)`);
  const r = spawnSync('uv', ['run', '--python', '3.11', '--with', 'kokoro>=0.9.4', '--with', 'soundfile', 'python', py, job, voice, String(speed)],
    { stdio: 'inherit', env: { ...process.env, PYTHONWARNINGS: 'ignore', TRANSFORMERS_VERBOSITY: 'error' } });
  if (r.status !== 0) die('kokoro failed; retry, or use --engine say|none');
}
if (engine === 'say' && todo.length) {
  for (const l of todo) {
    const aiff = rawFile(l).replace(/\.wav$/, '.aiff');
    const r = spawnSync('say', [...(voice ? ['-v', voice] : []), '-r', String(Math.round(180 * speed)), '-o', aiff, l.text], { stdio: 'inherit' });
    if (r.status !== 0) die('say failed (macOS only; list voices with: say -v "?")');
    ffmpeg(['-i', aiff, rawFile(l)]);
    fs.rmSync(aiff);
    console.log('voiced', l.id);
  }
}

function pcm(file) {
  const b = fs.readFileSync(file);
  let o = 12;
  while (o + 8 <= b.length) {
    const id = b.toString('ascii', o, o + 4), size = b.readUInt32LE(o + 4);
    if (id === 'data') return b.subarray(o + 8, o + 8 + size);
    o += 8 + size + (size & 1);
  }
  die('no audio data in ' + file);
}
const silence = sec => Buffer.alloc(Math.round(sec * SR) * 2);
const readTime = text => Math.max(1.6, String(text).trim().split(/\s+/).length * 0.32 + 0.6);
const sec = n => Math.round((n / SR) * 1000) / 1000;

const parts = [silence(lead)];
let n = Math.round(lead * SR);
const timeline = [];
const warn = [];
for (const l of lines) {
  const entry = { id: l.id, text: l.silent ? '' : l.text, start: sec(n) };
  if (l.silent) entry.silent = true;
  let body;
  if (l.silent) body = Buffer.alloc(0);
  else if (engine === 'none') body = silence(readTime(l.text));
  else {
    const wav = path.join(dir, `${l.id}.wav`);
    ffmpeg(['-i', rawFile(l), '-ac', '1', '-ar', String(SR), '-c:a', 'pcm_s16le', '-map_metadata', '-1', '-fflags', '+bitexact', wav]);
    body = pcm(wav);
    const d = body.length / 2 / SR, wps = l.text.trim().split(/\s+/).length / d;
    if (wps < 1.6 || wps > 3.8) warn.push(`${l.id}: ${wps.toFixed(1)} words/s over ${d.toFixed(1)}s, check it was read right`);
  }
  parts.push(body);
  n += body.length / 2;
  entry.end = sec(n);
  const post = l.silent ? (l.hold ?? 1.5) : gap + (l.hold || 0);
  parts.push(silence(post));
  n += Math.round(post * SR);
  entry.slotEnd = sec(n);
  timeline.push(entry);
}
parts.push(silence(tail));
n += Math.round(tail * SR);
const out = { engine, voice, duration: sec(n), lines: timeline };

if (engine !== 'none') {
  const data = Buffer.concat(parts);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(path.join(dir, 'voice.wav'), Buffer.concat([h, data]));
}
fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify(out, null, 2));
fs.writeFileSync(path.join(dir, 'timeline.js'), 'window.TIMELINE = ' + JSON.stringify(out) + ';\n');

for (const e of timeline) console.log(`${e.id.padEnd(8)} ${e.start.toFixed(2).padStart(7)}s  ${(e.end - e.start).toFixed(2)}s  ${e.text.slice(0, 70)}`);
console.log(`total ${out.duration.toFixed(1)}s -> ${dir}${engine === 'none' ? ' (no audio: captions only)' : '/voice.wav'}`);
if (warn.length) console.log('check:\n  ' + warn.join('\n  '));
