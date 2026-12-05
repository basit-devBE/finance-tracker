import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { content, placed, svg } from './art.mjs';

const BG = '#FAFAF8';
// Monochrome (themed icons): one colour; the slot is cut out so the shape still reads.
const mono = `<mask id="m"><rect width="108" height="108" fill="#fff"/><rect x="58" y="54" width="28" height="16" rx="8" fill="#000"/></mask>
  <g mask="url(#m)">${content({ wallet: '#fff', slot: '#fff', dot: '#fff', stem: '#fff', leaf: '#fff' }).replace(/<circle[^>]*\/>/, '')}</g>
  <circle cx="66" cy="62" r="3.2" fill="#fff"/>`;
const jobs = [
  // Full icon (legacy / store / web): background + art.
  { file: 'icon.png', size: 1024, body: svg(placed(0.92, content()), BG) },
  // Adaptive foreground: transparent, art kept inside the 66dp safe circle (any launcher mask).
  { file: 'android-icon-foreground.png', size: 1024, body: svg(placed(0.8, content())) },
  { file: 'android-icon-monochrome.png', size: 1024, body: svg(placed(0.8, mono)) },
  // Splash: transparent art on the splash background colour set in app.json.
  { file: 'splash-icon.png', size: 1024, body: svg(placed(1, content())) },
  { file: 'favicon.png', size: 48, body: svg(placed(0.92, content()), BG) },
];

const PORT = 9334;
const browser = spawn('/Applications/Helium.app/Contents/MacOS/Helium', ['--headless=new', '--disable-gpu', `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/ft-helium-icons', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page'); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable');
await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
for (const j of jobs) {
  await send('Emulation.setDeviceMetricsOverride', { width: j.size, height: j.size, deviceScaleFactor: 1, mobile: false });
  const html = `<html><body style="margin:0;background:transparent">${j.body}</body></html>`;
  await send('Page.navigate', { url: 'data:text/html;base64,' + Buffer.from(html).toString('base64') });
  await sleep(400);
  const { result } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: j.size, height: j.size, scale: 1 } });
  writeFileSync(`out/${j.file}`, Buffer.from(result.data, 'base64'));
  console.log('wrote', j.file);
}
ws.close(); browser.kill(); process.exit(0);
