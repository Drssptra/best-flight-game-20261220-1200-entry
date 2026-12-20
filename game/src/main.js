// Emberwing Courier — a dawn mail-plane run over a volcanic island chain.
// Chase / cockpit flight through glowing delivery rings threaded between
// smoking cones, harbour towns and terraced fields, ending in a landing at
// Crown Field. Plain canvas 2D with a hand-rolled perspective projector:
// no libraries, no network, no assets. Sound is procedural WebAudio.

import { ISLES, ROUTE, RUNWAY, RUNWAY2, terrainHeight, isleHeight, buildDressing, mulberry } from './world.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
const SEED = Number(params.get('seed') || 7) || 7;
const dress = buildDressing(SEED);

let W = 1280, H = 720, DPR = 1;
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize); resize();

// ---------- colour helpers ----------
function rgb(col) {
  if (col.startsWith('rgb')) return col.match(/\d+/g).slice(0, 3).map(Number);
  const n = parseInt(col.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255];
}
function mix(a, b, t) {
  const A = rgb(a), B = rgb(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
}
function shade(hex, f) {
  const A = rgb(hex);
  return `rgb(${A.map(v => Math.max(0, Math.min(255, Math.round(v * f)))).join(',')})`;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;
function angNorm(a) { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; }

// Palettes: dawn (leg 1) melts into ember dusk (leg 2+). `dayT` 0..1.
const DAWN = { skyTop: '#2e4a8f', skyMid: '#7fb2e0', skyLow: '#ffd9a0', sun: '#fff3c4', sea: '#1d6f8e', seaDeep: '#124e6e', haze: '#f6c98f' };
const DUSK = { skyTop: '#241a4d', skyMid: '#7a3d6e', skyLow: '#ff8a4a', sun: '#ffb36b', sea: '#274b73', seaDeep: '#16283f', haze: '#e07a4e' };
function pal(dayT) {
  const o = {};
  for (const k in DAWN) o[k] = mix(DAWN[k], DUSK[k], dayT);
  return o;
}

// ---------- game state ----------
const G = {
  state: 'title', // title | playing | paused | over | legdone
  time: 0, leg: 1, score: 0, best: 0,
  ring: 0, ringRadius: 62, timeLeft: 170, hull: 100,
  msg: '', msgT: 0, shake: 0, flash: 0, frozen: false,
  camera: 'chase', muted: false, dayT: 0, wind: 0,
  overTitle: '', overText: '',
};
try { G.best = Number(localStorage.getItem('emberwing-best') || 0) || 0; } catch (e) { /* offline file */ }

const plane = {
  x: 0, y: 320, z: -1050, yaw: 0, pitch: 0, roll: 0,
  speed: 62, throttle: 0.72, prop: 0, prevSigned: null, scrapeCd: 0,
};
let particles = [];
const keys = {};
let pointer = null; // {x,y} while held, steers toward it

function resetRun(leg) {
  G.leg = leg; G.ring = 0; G.hull = 100;
  G.ringRadius = Math.max(40, 66 - leg * 5);
  G.timeLeft = Math.max(105, 185 - leg * 16);
  G.wind = (leg - 1) * 3.2;
  G.dayT = leg === 1 ? 0 : leg === 2 ? 0.75 : 1;
  plane.x = 0; plane.y = 320; plane.z = -1050;
  plane.yaw = 0; plane.pitch = 0; plane.roll = 0;
  plane.speed = 64; plane.throttle = 0.74; plane.prevSigned = null;
  particles = [];
  say(leg === 1 ? 'Deliver the dawn mail — thread every gold ring!' : `Leg ${leg}: tighter rings, ${G.wind ? 'crosswind rising' : ''} dusk coming on`);
}
function say(text) { G.msg = text; G.msgT = 4.2; statusEl.textContent = text; }

// ---------- audio (procedural, starts on first gesture) ----------
let AC = null, engineOsc = null, engineGain = null, windGain = null;
function audioInit() {
  if (AC || G.muted) return;
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc = AC.createOscillator(); engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 82;
    const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    engineGain = AC.createGain(); engineGain.gain.value = 0.0;
    engineOsc.connect(lp).connect(engineGain).connect(AC.destination); engineOsc.start();
    const len = AC.sampleRate * 2, buf = AC.createBuffer(1, len, AC.sampleRate);
    const d = buf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const noise = AC.createBufferSource(); noise.buffer = buf; noise.loop = true;
    const bp = AC.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.6;
    windGain = AC.createGain(); windGain.gain.value = 0.0;
    noise.connect(bp).connect(windGain).connect(AC.destination); noise.start();
  } catch (e) { AC = null; }
}
function beep(freq, dur, type = 'sine', vol = 0.16, when = 0) {
  if (!AC || G.muted) return;
  const o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime + when;
  o.type = type; o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(AC.destination); o.start(t); o.stop(t + dur + 0.02);
}
function chime() { beep(880, 0.28, 'sine', 0.18); beep(1318, 0.4, 'sine', 0.15, 0.09); beep(1760, 0.5, 'triangle', 0.1, 0.18); }
function thud() { beep(64, 0.45, 'square', 0.22); beep(48, 0.6, 'sine', 0.25, 0.03); }
function fanfare() { [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.5, 'triangle', 0.16, i * 0.13)); }

// ---------- input ----------
window.addEventListener('keydown', (e) => {
  audioInit();
  const k = e.key.toLowerCase();
  keys[k] = true;
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (k === 'enter' || k === ' ') {
    if (G.state === 'title') { G.score = 0; resetRun(1); G.state = 'playing'; }
    else if (G.state === 'over') { G.score = 0; resetRun(1); G.state = 'playing'; }
    else if (G.state === 'legdone') { resetRun(G.leg + 1); G.state = 'playing'; }
  }
  if (k === 'p' || k === 'escape') {
    if (G.state === 'playing') G.state = 'paused';
    else if (G.state === 'paused') G.state = 'playing';
  }
  if (k === 'c') { G.camera = G.camera === 'chase' ? 'cockpit' : 'chase'; say(G.camera === 'chase' ? 'Chase view' : 'Cockpit view'); }
  if (k === 'm') { G.muted = !G.muted; if (engineGain) engineGain.gain.value = 0; say(G.muted ? 'Sound off' : 'Sound on'); }
  if (k === 'r' && (G.state === 'playing' || G.state === 'paused' || G.state === 'over')) {
    if (G.state === 'over') G.score = 0;
    resetRun(G.state === 'over' ? 1 : G.leg); G.state = 'playing';
  }
});
window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('pointerdown', (e) => {
  audioInit();
  pointer = { x: e.clientX, y: e.clientY };
  if (G.state === 'title') { G.score = 0; resetRun(1); G.state = 'playing'; }
  else if (G.state === 'over') { G.score = 0; resetRun(1); G.state = 'playing'; }
  else if (G.state === 'legdone') { resetRun(G.leg + 1); G.state = 'playing'; }
});
canvas.addEventListener('pointermove', (e) => { if (pointer) { pointer.x = e.clientX; pointer.y = e.clientY; } });
window.addEventListener('pointerup', () => { pointer = null; });

// ---------- flight model ----------
function step(dt) {
  G.time += dt;
  if (G.msgT > 0) G.msgT -= dt;
  G.shake = Math.max(0, G.shake - dt * 2.2);
  G.flash = Math.max(0, G.flash - dt * 2.6);
  plane.prop += dt * (14 + plane.throttle * 46);
  updateParticles(dt);

  if (G.state === 'title') {
    // Attract mode: a lazy circuit over Port Ember behind the title.
    const t = G.time * 0.055;
    plane.x = 720 + Math.cos(t) * 780; plane.z = 620 + Math.sin(t) * 780;
    plane.y = 330 + Math.sin(G.time * 0.4) * 26;
    // Tangent to the circuit: velocity is (-sin t, cos t) in (x, z).
    plane.yaw = angNorm(Math.atan2(-Math.sin(t), Math.cos(t)));
    plane.roll = -0.42; plane.pitch = 0.02; plane.speed = 58; plane.throttle = 0.66;
    return;
  }
  if (G.state !== 'playing') return;

  // Controls: arrows / WASD bank and pitch, Shift/Ctrl (or W/S with Alt) throttle.
  let rollIn = 0, pitchIn = 0;
  if (keys['arrowleft'] || keys['a']) rollIn -= 1;
  if (keys['arrowright'] || keys['d']) rollIn += 1;
  if (keys['arrowup']) pitchIn -= 1;
  if (keys['arrowdown']) pitchIn += 1;
  if (keys['w'] && !keys['shift']) pitchIn += 0.0; // W is throttle-up below
  if (pointer) {
    rollIn += clamp((pointer.x - W / 2) / (W * 0.28), -1, 1);
    pitchIn += clamp((H / 2 - pointer.y) / (H * 0.3), -1, 1);
  }
  if (keys['shift'] || keys['w'] && keys['alt']) plane.throttle = clamp(plane.throttle + dt * 0.55, 0.08, 1);
  if (keys['control'] || keys['s'] && keys['alt']) plane.throttle = clamp(plane.throttle - dt * 0.55, 0.08, 1);
  if (keys['+'] || keys['=']) plane.throttle = clamp(plane.throttle + dt * 0.55, 0.08, 1);
  if (keys['-'] || keys['_']) plane.throttle = clamp(plane.throttle - dt * 0.55, 0.08, 1);
  // W/S alone also work as throttle for players who expect it, pitch is arrows.
  if (keys['w'] && !keys['alt']) plane.throttle = clamp(plane.throttle + dt * 0.4, 0.08, 1);
  if (keys['s'] && !keys['alt']) plane.throttle = clamp(plane.throttle - dt * 0.4, 0.08, 1);

  const targetRoll = clamp(rollIn, -1, 1) * 1.05;
  plane.roll += (targetRoll - plane.roll) * Math.min(1, dt * 3.4);
  plane.pitch = clamp(plane.pitch + pitchIn * dt * 0.85, -0.62, 0.62);
  if (!pitchIn) plane.pitch += (0 - plane.pitch) * dt * 0.55;
  plane.yaw = angNorm(plane.yaw + Math.sin(plane.roll) * dt * (30 / Math.max(34, plane.speed)) * 1.55);

  const targetSpeed = 30 + plane.throttle * 72;
  plane.speed += (targetSpeed - plane.speed) * dt * 0.5 - Math.sin(plane.pitch) * 26 * dt;
  plane.speed = clamp(plane.speed, 16, 118);
  if (plane.speed < 33) { plane.pitch = clamp(plane.pitch - dt * 0.5, -0.62, 0.62); if (Math.random() < dt * 2) say('Stall warning — nose down, throttle up!'); }

  const f = forward(plane.yaw, plane.pitch);
  plane.x += (f[0] * plane.speed + G.wind) * dt;
  plane.y += f[1] * plane.speed * dt;
  plane.z += f[2] * plane.speed * dt;
  plane.y = Math.min(plane.y, 1450);
  plane.scrapeCd = Math.max(0, plane.scrapeCd - dt);

  G.timeLeft -= dt;
  if (G.timeLeft <= 0) return gameOver('Out of daylight', 'The mail sack comes home undelivered. The isles keep their letters another night.');

  checkRing();
  checkGround(dt);
  if (AC && !G.muted) {
    engineOsc.frequency.value = 58 + plane.throttle * 74;
    engineGain.gain.value = 0.028 + plane.throttle * 0.035;
    windGain.gain.value = clamp((plane.speed - 40) / 900, 0, 0.05);
  }
}

function forward(yaw, pitch) {
  return [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
}

function burst(x, y, z, colour, n = 42, spread = 26) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, b = Math.random() * Math.PI - Math.PI / 2;
    const s = spread * (0.35 + Math.random());
    particles.push({ x, y, z, vx: Math.cos(a) * Math.cos(b) * s, vy: Math.sin(b) * s + 6, vz: Math.sin(a) * Math.cos(b) * s, life: 0.9 + Math.random() * 0.9, t: 0, colour, size: 1.1 + Math.random() * 2, grav: -9 });
  }
}
function updateParticles(dt) {
  for (const p of particles) {
    p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.vy += (p.grav || 0) * dt;
  }
  particles = particles.filter(p => p.t < p.life);
  // Volcano smoke + embers, spawned near the camera only.
  for (const isle of ISLES) {
    if (isle.kind !== 'volcano') continue;
    const d = Math.hypot(plane.x - isle.x, plane.z - isle.z);
    if (d > 3400 || Math.random() > dt * 8) continue;
    const ember = Math.random() < 0.3;
    particles.push({
      x: isle.x + (Math.random() - 0.5) * 60, y: isle.h + 6, z: isle.z + (Math.random() - 0.5) * 60,
      vx: 7 + Math.random() * 6, vy: 22 + Math.random() * 20, vz: (Math.random() - 0.5) * 6,
      life: ember ? 1.6 : 3.6, t: 0, colour: ember ? '#ffb36b' : 'rgba(90,76,84,0.5)',
      size: ember ? 2.4 : 7 + Math.random() * 11, grav: ember ? -4 : 3, smoke: !ember,
    });
  }
  if (particles.length > 900) particles.splice(0, particles.length - 900);
}

function checkRing() {
  if (G.ring >= ROUTE.length) return;
  const r = ROUTE[G.ring];
  const dx = plane.x - r.x, dy = plane.y - r.y, dz = plane.z - r.z;
  const dist = Math.hypot(dx, dy, dz);
  const faceDir = [Math.sin(r.face), 0, Math.cos(r.face)];
  const signed = dx * faceDir[0] + dz * faceDir[2];
  if (dist < G.ringRadius * 0.95) {
    G.ring++; plane.prevSigned = null;
    const bonus = 500 + Math.round(plane.speed * 4);
    G.score += bonus; G.timeLeft += 7;
    burst(r.x, r.y, r.z, '#ffd76b', 54, 34); burst(r.x, r.y, r.z, '#7df0d4', 30, 24);
    chime();
    if (G.ring >= ROUTE.length) say('Every letter delivered — land at Crown Field, past the last volcano!');
    else say(`${r.label} ✓  +${bonus}  ·  next: ${ROUTE[G.ring].label}`);
    return;
  }
  // Scraping the rim: crossing the ring plane just outside the hoop.
  if (plane.prevSigned !== null && Math.sign(signed) !== Math.sign(plane.prevSigned) && Math.abs(signed) < 90) {
    const radial = Math.hypot(dx - faceDir[0] * signed, dy, dz - faceDir[2] * signed);
    if (radial > G.ringRadius * 0.95 && radial < G.ringRadius * 1.45 && plane.scrapeCd <= 0) {
      plane.scrapeCd = 1.4; damage(9, 'Clipped the ring rim!');
    }
  }
  plane.prevSigned = signed;
}

function damage(amount, why) {
  G.hull -= amount; G.shake = Math.min(1, G.shake + 0.55); G.flash = 0.8;
  thud(); say(`${why}  Hull ${Math.max(0, Math.round(G.hull))}%`);
  burst(plane.x, plane.y, plane.z, '#ff9a5c', 26, 20);
  if (G.hull <= 0) gameOver('The Emberwing is down', 'She settles into the swell between the isles, mail sack and all. The harbour boats will fish you out by breakfast.');
}

function onStrip(strip) {
  return Math.abs(plane.x - strip.x) < strip.wid * 0.75 &&
    Math.abs(plane.z - strip.z) < strip.len / 2 && plane.y < strip.y + 16;
}
function checkGround(dt) {
  const ground = terrainHeight(plane.x, plane.z);
  const floor = Math.max(ground, 0);
  if (plane.y > floor + 5) return;
  const strip = onStrip(RUNWAY) ? RUNWAY : onStrip(RUNWAY2) ? RUNWAY2 : null;
  if (strip && Math.abs(angNorm(plane.yaw)) < 0.5 && plane.pitch > -0.22) {
    if (G.ring >= ROUTE.length) {
      const timeBonus = Math.round(G.timeLeft) * 12, hullBonus = Math.round(G.hull) * 8;
      G.score += 1500 + timeBonus + hullBonus;
      G.state = 'legdone'; fanfare();
      burst(plane.x, plane.y + 8, plane.z, '#ffd76b', 70, 30);
      say(`Touchdown at Crown Field! +${1500 + timeBonus + hullBonus}`);
      saveBest();
    } else if (plane.speed < 52) {
      plane.y = strip.y + 5; plane.pitch = Math.max(plane.pitch, 0);
      say('On the strip — throttle up (W) and climb away to the rings!');
    } else {
      plane.y = strip.y + 6; plane.pitch = Math.max(plane.pitch, 0.06);
    }
    return;
  }
  // Terrain or sea strike: bounce, bleed speed, pay hull.
  plane.y = floor + 14;
  plane.pitch = Math.abs(plane.pitch) * 0.6 + 0.14;
  const hard = plane.speed > 72;
  plane.speed *= 0.55;
  if (plane.scrapeCd <= 0) {
    plane.scrapeCd = 1.2;
    damage(hard ? 30 : 16, ground > 2 ? 'Scraped the hillside!' : 'Dipped a wing in the sea!');
  }
}
function saveBest() {
  if (G.score > G.best) { G.best = G.score; try { localStorage.setItem('emberwing-best', String(G.best)); } catch (e) { /* ignore */ } }
}
function gameOver(title, text) {
  G.state = 'over'; G.overTitle = title; G.overText = text; saveBest();
  burst(plane.x, plane.y, plane.z, '#ff8a4a', 80, 38);
  if (engineGain) engineGain.gain.value = 0;
}

// ---------- camera + projection ----------
let cam = null;
function makeCamera() {
  const shakeX = G.shake ? (Math.random() - 0.5) * G.shake * 7 : 0;
  const shakeY = G.shake ? (Math.random() - 0.5) * G.shake * 7 : 0;
  let pos, yaw = plane.yaw, pitch = plane.pitch, roll = plane.roll;
  if (G.camera === 'cockpit' && G.state !== 'title') {
    const f = forward(yaw, pitch);
    pos = [plane.x + f[0] * 4, plane.y + 3.2, plane.z + f[2] * 4];
  } else {
    const back = forward(yaw, pitch * 0.55);
    pos = [plane.x - back[0] * 60, plane.y - back[1] * 60 + 15, plane.z - back[2] * 60];
    pitch = pitch * 0.72 - 0.045; roll = plane.roll * 0.55;
  }
  const f = forward(yaw, pitch);
  let right = [f[2], 0, -f[0]];
  const rl = Math.hypot(right[0], right[2]) || 1; right = [right[0] / rl, 0, right[2] / rl];
  let up = [f[1] * right[2] - f[2] * right[1], f[2] * right[0] - f[0] * right[2], f[0] * right[1] - f[1] * right[0]];
  // Roll the camera frame around the view axis.
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const r2 = right.map((v, i) => v * cr + up[i] * sr);
  const u2 = up.map((v, i) => up[i] * cr - right[i] * sr);
  cam = { pos, f, right: r2, up: u2, yaw, pitch, focal: H * 0.92, shakeX, shakeY };
}
function project(p) {
  const dx = p[0] - cam.pos[0], dy = p[1] - cam.pos[1], dz = p[2] - cam.pos[2];
  const cz = dx * cam.f[0] + dy * cam.f[1] + dz * cam.f[2];
  if (cz < 2.5) return null;
  const cx = dx * cam.right[0] + dy * cam.right[1] + dz * cam.right[2];
  const cy = dx * cam.up[0] + dy * cam.up[1] + dz * cam.up[2];
  const s = cam.focal / cz;
  return { x: W / 2 + cx * s + cam.shakeX, y: H / 2 - cy * s + cam.shakeY, s, cz };
}
function poly3(pts, fill, stroke, lineWidth = 1) {
  const sp = [];
  for (const p of pts) { const q = project(p); if (!q) return; sp.push(q); }
  ctx.beginPath();
  ctx.moveTo(sp[0].x, sp[0].y);
  for (let i = 1; i < sp.length; i++) ctx.lineTo(sp[i].x, sp[i].y);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}
function line3(a, b, stroke, lineWidth = 1) {
  const pa = project(a), pb = project(b);
  if (!pa || !pb) return;
  ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y);
  ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke();
}
function dot3(p, radiusM, fill) {
  const q = project(p); if (!q) return;
  ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(0.7, radiusM * q.s), 0, TAU);
  ctx.fillStyle = fill; ctx.fill();
}
function distToPlane(x, z) { return Math.hypot(plane.x - x, plane.z - z); }

// ---------- sky, sea, terrain ----------
function drawSky(P) {
  const horizonY = H / 2 + Math.tan(cam.pitch) * cam.focal;
  const g = ctx.createLinearGradient(0, 0, 0, Math.max(1, horizonY));
  g.addColorStop(0, P.skyTop); g.addColorStop(0.55, P.skyMid); g.addColorStop(1, P.skyLow);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // Sun low in the east, with a warm halo.
  const sunDir = [0.86, 0.16 - G.dayT * 0.05, 0.42];
  const sunPos = [cam.pos[0] + sunDir[0] * 9000, cam.pos[1] + sunDir[1] * 9000, cam.pos[2] + sunDir[2] * 9000];
  const sp = project(sunPos);
  if (sp) {
    const halo = ctx.createRadialGradient(sp.x, sp.y, 4, sp.x, sp.y, H * 0.55);
    halo.addColorStop(0, P.sun); halo.addColorStop(0.12, G.dayT > 0.5 ? 'rgba(255,140,70,0.55)' : 'rgba(255,220,150,0.55)');
    halo.addColorStop(1, 'rgba(255,180,90,0)');
    ctx.fillStyle = halo; ctx.fillRect(0, 0, W, H);
    ctx.beginPath(); ctx.arc(sp.x, sp.y, H * 0.045, 0, TAU); ctx.fillStyle = P.sun; ctx.fill();
  }
  // Early stars at dusk.
  if (G.dayT > 0.35) {
    const rnd = mulberry(99);
    ctx.fillStyle = `rgba(255,255,255,${(G.dayT - 0.35) * 0.9})`;
    for (let i = 0; i < 130; i++) {
      const x = rnd() * W, y = rnd() * horizonY * 0.7;
      ctx.fillRect(x, y, rnd() > 0.85 ? 2 : 1.2, rnd() > 0.85 ? 2 : 1.2);
    }
  }
  // Sea.
  const sg = ctx.createLinearGradient(0, horizonY, 0, H);
  sg.addColorStop(0, P.sea); sg.addColorStop(1, P.seaDeep);
  ctx.fillStyle = sg;
  ctx.fillRect(0, Math.max(0, horizonY), W, H - Math.max(0, horizonY));
  // Swell grid + sun glitter, snapped to world so it streams past.
  const stepM = 420, range = 5200;
  const gx = Math.floor(cam.pos[0] / stepM), gz = Math.floor(cam.pos[2] / stepM);
  ctx.lineWidth = 1;
  for (let i = -12; i <= 12; i++) {
    const x = (gx + i) * stepM;
    line3([x, 0, cam.pos[2] - range], [x, 0, cam.pos[2] + range], 'rgba(255,255,255,0.055)');
    const z = (gz + i) * stepM;
    line3([cam.pos[0] - range, 0, z], [cam.pos[0] + range, 0, z], 'rgba(255,255,255,0.055)');
  }
  const rnd = mulberry(4242);
  for (let i = 0; i < 260; i++) {
    const x = cam.pos[0] + (rnd() - 0.5) * 7600, z = cam.pos[2] + (rnd() - 0.5) * 7600;
    const q = project([x, 0, z]); if (!q || q.cz > 5200) continue;
    const tw = 0.25 + 0.75 * Math.abs(Math.sin(G.time * 1.7 + i * 2.39));
    ctx.fillStyle = `rgba(255,226,170,${0.34 * tw})`;
    ctx.fillRect(q.x, q.y, Math.max(1, 7 * q.s), Math.max(1, 1.1 * q.s));
  }
  // Haze band at the horizon.
  const hz = ctx.createLinearGradient(0, horizonY - H * 0.09, 0, horizonY + H * 0.05);
  hz.addColorStop(0, 'rgba(246,201,143,0)'); hz.addColorStop(0.65, P.haze + ''); hz.addColorStop(1, 'rgba(246,201,143,0)');
  ctx.globalAlpha = 0.32; ctx.fillStyle = hz;
  ctx.fillRect(0, horizonY - H * 0.09, W, H * 0.14); ctx.globalAlpha = 1;
}

const ISLE_COLOURS = {
  volcano: ['#7a5c4e', '#8a6a54', '#96755c', '#a3805f'],
  harbour: ['#3f7a4a', '#4c8a52', '#5d9a5a', '#79ab63'],
  fields: ['#c9a13e', '#7fae4c', '#d9b84a', '#5d9a52'],
  lighthouse: ['#5d6a63', '#6e7d6a', '#7d8a6e', '#8a9678'],
  runway: ['#4c8a52', '#5d9a5a', '#6aa763', '#79ab63'],
};
function drawIsle(isle) {
  const segs = 42;
  const bands = [1, 0.9, 0.74, 0.56, 0.4, 0.26, 0.14, 0.0];
  const cols = ISLE_COLOURS[isle.kind] || ISLE_COLOURS.fields;
  const sunAz = 1.05;
  const ringPt = (f, a) => [
    isle.x + Math.cos(a) * isle.r * f,
    Math.max(0, isleHeight(isle, f)) - (f === 1 ? 3 : 0),
    isle.z + Math.sin(a) * isle.r * f,
  ];
  for (let b = 0; b < bands.length - 1; b++) {
    const f0 = bands[b], f1 = bands[b + 1];
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU, am = (a0 + a1) / 2;
      const light = 0.84 + 0.3 * Math.max(0, Math.cos(am - sunAz));
      let base;
      if (b === 0) base = '#e8cf9a'; // beach
      else if (isle.kind === 'fields') base = cols[(b + (i % 2)) % cols.length];
      else if (isle.kind === 'volcano' && b >= 5) base = b === 6 ? '#5d4742' : '#6e5648';
      else base = cols[b % cols.length];
      if (G.dayT > 0) base = mix(base, '#4a2c4a', G.dayT * 0.34);
      poly3([ringPt(f0, a0), ringPt(f0, a1), ringPt(f1, a1), ringPt(f1, a0)], shade(base, light));
    }
  }
  if (isle.kind === 'volcano') {
    // Lava crater + glowing streaks down the cone.
    const top = isle.h;
    dot3([isle.x, top + 2, isle.z], isle.r * 0.04, '#ff7a2e');
    dot3([isle.x, top + 3, isle.z], isle.r * 0.022, '#ffc46b');
    const rnd = mulberry(Math.round(isle.x + isle.z));
    for (let i = 0; i < 5; i++) {
      const a = rnd() * TAU, fEnd = 0.24 + rnd() * 0.22;
      const p0 = [isle.x + Math.cos(a) * isle.r * 0.08, isleHeight(isle, 0.08) + 2, isle.z + Math.sin(a) * isle.r * 0.08];
      const p1 = [isle.x + Math.cos(a) * isle.r * fEnd, isleHeight(isle, fEnd) + 2, isle.z + Math.sin(a) * isle.r * fEnd];
      line3(p0, p1, 'rgba(255,110,40,0.45)', 1.7);
    }
  }
  if (isle.kind === 'lighthouse') drawLighthouse(isle);
}
function drawLighthouse(isle) {
  const bx = isle.x, bz = isle.z, by = isleHeight(isle, 0.12);
  const w0 = 17, hgt = 120;
  for (let i = 0; i < 5; i++) {
    const y0 = by + (hgt / 5) * i, y1 = by + (hgt / 5) * (i + 1);
    const wA = w0 * (1 - i * 0.09), wB = w0 * (1 - (i + 1) * 0.09);
    poly3([[bx - wA, y0, bz], [bx + wA, y0, bz], [bx + wB, y1, bz], [bx - wB, y1, bz]], i % 2 ? '#e8e2d4' : '#c23b2e');
    poly3([[bx, y0, bz - wA], [bx, y0, bz + wA], [bx, y1, bz + wB], [bx, y1, bz - wB]], shade(i % 2 ? '#e8e2d4' : '#c23b2e', 0.78));
  }
  dot3([bx, by + hgt + 10, bz], 11, '#ffe9a8');
  // Rotating beam.
  const a = G.time * 0.7;
  const tip = [bx + Math.cos(a) * 900, by + hgt - 26, bz + Math.sin(a) * 900];
  const q0 = project([bx, by + hgt + 10, bz]), q1 = project(tip);
  if (q0 && q1) {
    ctx.beginPath(); ctx.moveTo(q0.x, q0.y); ctx.lineTo(q1.x, q1.y);
    ctx.strokeStyle = 'rgba(255,233,168,0.30)'; ctx.lineWidth = Math.max(2, 26 * q1.s); ctx.stroke();
  }
}

function drawStrip(strip, active) {
  const { x, z, len, wid, y } = strip;
  poly3([[x - wid, y - 1, z - len / 2 - 40], [x + wid, y - 1, z - len / 2 - 40], [x + wid, y - 1, z + len / 2 + 40], [x - wid, y - 1, z + len / 2 + 40]], '#8a7a5a');
  poly3([[x - wid / 2, y, z - len / 2], [x + wid / 2, y, z - len / 2], [x + wid / 2, y, z + len / 2], [x - wid / 2, y, z + len / 2]], '#33363d');
  for (let i = 0; i < 9; i++) {
    const zz = z - len / 2 + 40 + i * ((len - 80) / 8);
    poly3([[x - 2.2, y + 0.4, zz - 16], [x + 2.2, y + 0.4, zz - 16], [x + 2.2, y + 0.4, zz + 16], [x - 2.2, y + 0.4, zz + 16]], '#f2ead2');
  }
  for (const end of [-1, 1]) {
    for (let i = -2; i <= 2; i++) {
      poly3([[x + i * 8 - 2.4, y + 0.4, z + end * (len / 2 - 14) - 9], [x + i * 8 + 2.4, y + 0.4, z + end * (len / 2 - 14) - 9],
             [x + i * 8 + 2.4, y + 0.4, z + end * (len / 2 - 14) + 9], [x + i * 8 - 2.4, y + 0.4, z + end * (len / 2 - 14) + 9]], '#ffffff');
    }
  }
  // Edge lights, brighter at dusk; green threshold when it is the goal.
  for (let i = 0; i <= 12; i++) {
    const zz = z - len / 2 + (len / 12) * i;
    dot3([x - wid / 2 - 4, y + 2, zz], 1.7, active ? '#7df0a0' : '#ffd76b');
    dot3([x + wid / 2 + 4, y + 2, zz], 1.7, active ? '#7df0a0' : '#ffd76b');
  }
  // Hangar + windsock.
  const hx = x + wid + 44, hz = z - len / 4;
  poly3([[hx - 30, y, hz - 20], [hx + 30, y, hz - 20], [hx + 30, y + 24, hz - 20], [hx - 30, y + 24, hz - 20]], '#7a4a38');
  poly3([[hx - 34, y + 24, hz - 22], [hx + 34, y + 24, hz - 22], [hx, y + 40, hz - 22]], '#4a3430');
  poly3([[hx - 30, y, hz + 20], [hx + 30, y, hz + 20], [hx + 30, y + 24, hz + 20], [hx - 30, y + 24, hz + 20]], '#8a5a42');
  line3([x - wid - 18, y, z + len / 4], [x - wid - 18, y + 26, z + len / 4], '#e8e2d4', 2);
  const sockA = 0.6 + Math.sin(G.time * 2.2) * 0.18;
  line3([x - wid - 18, y + 26, z + len / 4], [x - wid - 18 + Math.sin(sockA) * 17, y + 23, z + len / 4 + Math.cos(sockA) * 17], '#ff8a3c', 4);
}

// ---------- dressing: trees, houses, boats, clouds ----------
function drawTree(t) {
  const q = project([t.x, t.y, t.z]); if (!q || q.cz > 3000) return;
  const s = t.s * q.s;
  if (s < 1.1) { ctx.fillStyle = 'rgba(38,92,52,0.8)'; ctx.fillRect(q.x - 1, q.y - 2, 2, 2); return; }
  ctx.strokeStyle = '#5a4030'; ctx.lineWidth = Math.max(1, s * 0.14);
  ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(q.x, q.y - s * 0.55); ctx.stroke();
  const greens = ['#2e7a44', '#3c8a4a', '#57a047', '#2a6e52'];
  ctx.fillStyle = greens[Math.floor(t.hue * greens.length) % greens.length];
  for (const [ox, oy, r] of [[0, -0.95, 0.52], [-0.34, -0.72, 0.38], [0.34, -0.72, 0.38]]) {
    ctx.beginPath(); ctx.arc(q.x + ox * s, q.y + oy * s, r * s, 0, TAU); ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,210,140,0.35)';
  ctx.beginPath(); ctx.arc(q.x + s * 0.18, q.y - s * 1.08, s * 0.2, 0, TAU); ctx.fill();
}
function drawHouse(hs) {
  const c = Math.cos(hs.rot), s = Math.sin(hs.rot);
  const corner = (lx, ly, lz) => [hs.x + lx * c - lz * s, hs.y + ly, hs.z + lx * s + lz * c];
  const walls = ['#f2e3c2', '#e8c9a8', '#d9e2e8', '#f0d0b8', '#e2d8f0'][Math.floor(hs.hue * 5) % 5];
  const roof = ['#b84a32', '#8a4a3a', '#c25a3a', '#6e5a7a'][Math.floor(hs.hue * 7) % 4];
  const w = hs.w / 2, d = hs.w * 0.38, hh = hs.h;
  poly3([corner(-w, 0, -d), corner(w, 0, -d), corner(w, hh, -d), corner(-w, hh, -d)], shade(walls, 0.82));
  poly3([corner(w, 0, -d), corner(w, 0, d), corner(w, hh, d), corner(w, hh, -d)], shade(walls, 0.62));
  poly3([corner(-w - 3, hh, -d - 3), corner(w + 3, hh, -d - 3), corner(0, hh + hs.w * 0.34, -d - 3)], roof);
  poly3([corner(-w - 3, hh, -d - 3), corner(0, hh + hs.w * 0.34, -d - 3), corner(0, hh + hs.w * 0.34, d + 3), corner(-w - 3, hh, d + 3)], shade(roof, 1.08));
  poly3([corner(w + 3, hh, -d - 3), corner(w + 3, hh, d + 3), corner(0, hh + hs.w * 0.34, d + 3), corner(0, hh + hs.w * 0.34, -d - 3)], shade(roof, 0.8));
  // Lit windows — the harbour wakes up as dusk falls.
  const lit = 0.35 + G.dayT * 0.65;
  for (let i = -1; i <= 1; i++) {
    const q = project(corner(i * w * 0.55, hh * 0.55, -d - 0.4));
    if (q && q.cz < 2400) {
      ctx.fillStyle = `rgba(255,205,110,${lit})`;
      const sz = Math.max(1.2, 3.2 * q.s);
      ctx.fillRect(q.x - sz / 2, q.y - sz / 2, sz, sz * 1.3);
    }
  }
}
function drawBoat(b) {
  const bob = Math.sin(G.time * 1.3 + b.x * 0.05) * 1.4;
  const c = Math.cos(b.rot), s = Math.sin(b.rot);
  const pt = (lx, ly, lz) => [b.x + (lx * c - lz * s) * b.s, bob + ly * b.s, b.z + (lx * s + lz * c) * b.s];
  const hull = ['#8a4a32', '#3a6e8a', '#b84a32', '#4a7a5a'][Math.floor(b.hue * 4) % 4];
  poly3([pt(-16, 2, -5), pt(14, 2, -5), pt(20, 6, 0), pt(14, 2, 5), pt(-16, 2, 5), pt(-20, 6, 0)], hull);
  poly3([pt(-16, 7, -4), pt(16, 7, -4), pt(16, 7, 4), pt(-16, 7, 4)], '#e8dcc2');
  if (b.sail) {
    line3(pt(0, 6, 0), pt(0, 44, 0), '#5a4030', 2);
    poly3([pt(1, 10, 0), pt(1, 42, 0), pt(17, 11, 0)], '#fff6e0');
    poly3([pt(-1, 12, 0), pt(-1, 40, 0), pt(-14, 13, 0)], '#ffd9a0');
  } else {
    poly3([pt(-6, 7, -4), pt(6, 7, -4), pt(6, 15, -4), pt(-6, 15, -4)], '#f2ead2');
    dot3(pt(0, 20, 0), 1.8, '#ffd76b');
  }
  // Wake sparkle.
  const q = project([b.x, 0, b.z]);
  if (q && q.cz < 2600) {
    ctx.fillStyle = 'rgba(255,255,255,0.30)';
    ctx.beginPath(); ctx.ellipse(q.x, q.y + 3 * q.s, 22 * b.s * q.s, 4 * q.s, 0, 0, TAU); ctx.fill();
  }
}
function drawCloud(cl) {
  const drift = (G.time * 6) % 14000;
  let x = cl.x + drift; if (x > 7000) x -= 14000;
  const q = project([x, cl.y, cl.z]); if (!q || q.cz > 8000) return;
  const rnd = mulberry(Math.round(cl.seed * 1000));
  const base = G.dayT > 0.5 ? 'rgba(130,86,116,0.78)' : 'rgba(255,244,228,0.82)';
  const shadeC = G.dayT > 0.5 ? 'rgba(88,58,92,0.78)' : 'rgba(220,202,220,0.8)';
  for (let i = 0; i < cl.puff; i++) {
    const ox = (rnd() - 0.5) * cl.s * 1.5, oy = (rnd() - 0.5) * cl.s * 0.34, r = cl.s * (0.3 + rnd() * 0.34);
    ctx.fillStyle = i % 2 ? shadeC : base;
    ctx.beginPath(); ctx.ellipse(q.x + ox * q.s, q.y + oy * q.s, r * q.s, r * 0.64 * q.s, 0, 0, TAU); ctx.fill();
  }
  ctx.fillStyle = G.dayT > 0.5 ? 'rgba(255,150,90,0.5)' : 'rgba(255,214,160,0.65)';
  ctx.beginPath(); ctx.ellipse(q.x, q.y - cl.s * 0.16 * q.s, cl.s * 0.72 * q.s, cl.s * 0.2 * q.s, 0, 0, TAU); ctx.fill();
}

// ---------- rings ----------
function ringPoints(r, radius) {
  const u = [Math.cos(r.face), 0, -Math.sin(r.face)];
  const pts = [];
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * TAU;
    pts.push([r.x + u[0] * Math.cos(a) * radius, r.y + Math.sin(a) * radius, r.z + u[2] * Math.cos(a) * radius]);
  }
  return pts;
}
function drawRing(r, index) {
  const done = index < G.ring, next = index === G.ring;
  const radius = G.ringRadius;
  const pts = ringPoints(r, radius);
  const sp = pts.map(project);
  if (sp.some(p => !p)) return;
  const pulse = next ? 1 + Math.sin(G.time * 4.4) * 0.045 : 1;
  const centre = project([r.x, r.y, r.z]);
  if (next && centre) {
    // Beacon pillar so the target reads from kilometres out.
    const top = project([r.x, r.y + 620, r.z]), bot = project([r.x, Math.max(0, r.y - 620), r.z]);
    if (top && bot) {
      const grad = ctx.createLinearGradient(0, top.y, 0, bot.y);
      grad.addColorStop(0, 'rgba(255,215,107,0)'); grad.addColorStop(0.5, 'rgba(255,215,107,0.34)'); grad.addColorStop(1, 'rgba(255,215,107,0)');
      ctx.strokeStyle = grad; ctx.lineWidth = Math.max(3, 15 * centre.s);
      ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(bot.x, bot.y); ctx.stroke();
    }
  }
  const strokeRing = (widthM, style) => {
    ctx.beginPath();
    sp.forEach((p, i) => {
      const x = centre.x + (p.x - centre.x) * pulse, y = centre.y + (p.y - centre.y) * pulse;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath(); ctx.strokeStyle = style;
    ctx.lineWidth = Math.max(1.4, widthM * centre.s); ctx.stroke();
  };
  if (done) { strokeRing(2.2, 'rgba(125,240,180,0.35)'); return; }
  if (next) {
    strokeRing(11, 'rgba(255,170,60,0.30)');
    strokeRing(5.2, '#ffb63c');
    strokeRing(2.4, '#ffe9a8');
    // Rotating chevrons on the hoop.
    for (let i = 0; i < 8; i++) {
      const a = G.time * 1.6 + (i / 8) * TAU;
      const u = [Math.cos(r.face), 0, -Math.sin(r.face)];
      dot3([r.x + u[0] * Math.cos(a) * radius, r.y + Math.sin(a) * radius, r.z + u[2] * Math.cos(a) * radius], 4.6, '#fff3c4');
    }
    if (centre && centre.cz < 2600) {
      ctx.font = `700 ${Math.max(12, Math.min(21, 30 * centre.s))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(30,18,10,0.55)';
      const label = `${index + 1} · ${r.label}`;
      const tw = ctx.measureText(label).width;
      ctx.fillRect(centre.x - tw / 2 - 8, centre.y - radius * centre.s - 34, tw + 16, 24);
      ctx.fillStyle = '#ffe9a8'; ctx.fillText(label, centre.x, centre.y - radius * centre.s - 17);
    }
  } else {
    strokeRing(3.4, 'rgba(110,230,220,0.55)');
    strokeRing(1.5, 'rgba(220,255,250,0.7)');
  }
}

// ---------- the Emberwing herself ----------
function planeBasis() {
  const f = forward(plane.yaw, plane.pitch);
  let right = [f[2], 0, -f[0]];
  const rl = Math.hypot(right[0], right[2]) || 1; right = [right[0] / rl, 0, right[2] / rl];
  let up = [f[1] * right[2] - f[2] * right[1], f[2] * right[0] - f[0] * right[2], f[0] * right[1] - f[1] * right[0]];
  const cr = Math.cos(plane.roll), sr = Math.sin(plane.roll);
  const r2 = right.map((v, i) => v * cr + up[i] * sr);
  const u2 = up.map((v, i) => up[i] * cr - right[i] * sr);
  return { f, right: r2, up: u2 };
}
function drawPlane() {
  const { f, right, up } = planeBasis();
  const L = (x, y, z) => [
    plane.x + right[0] * x + up[0] * y + f[0] * z,
    plane.y + right[1] * x + up[1] * y + f[1] * z,
    plane.z + right[2] * x + up[2] * y + f[2] * z,
  ];
  const cream = '#f6e8c8', ember = '#e85d26', teal = '#17616e', dark = '#33302e';
  const polys = [];
  const add = (pts, fill) => {
    const depths = pts.map(p => { const q = project(p); return q ? q.cz : 9999; });
    polys.push({ pts, fill, depth: depths.reduce((a, b) => a + b, 0) / depths.length });
  };
  // Fuselage: tapered sections nose -> tail.
  const secs = [
    { z: 13, w: 1.1, h: 1.5, y: 0 }, { z: 9, w: 2.5, h: 2.9, y: 0.2 },
    { z: 3, w: 3.1, h: 3.5, y: 0.5 }, { z: -4, w: 2.7, h: 3.1, y: 0.7 },
    { z: -10, w: 1.7, h: 2.2, y: 1.1 }, { z: -15, w: 0.7, h: 1.2, y: 1.6 },
  ];
  for (let i = 0; i < secs.length - 1; i++) {
    const a = secs[i], b = secs[i + 1];
    const paint = i === 1 ? ember : cream;
    add([L(-a.w, a.y + a.h, a.z), L(a.w, a.y + a.h, a.z), L(b.w, b.y + b.h, b.z), L(-b.w, b.y + b.h, b.z)], shade(paint, 1.06)); // spine
    add([L(-a.w, a.y - a.h, a.z), L(-a.w, a.y + a.h, a.z), L(-b.w, b.y + b.h, b.z), L(-b.w, b.y - b.h, b.z)], shade(paint, 0.78)); // port
    add([L(a.w, a.y - a.h, a.z), L(b.w, b.y - b.h, b.z), L(b.w, b.y + b.h, b.z), L(a.w, a.y + a.h, a.z)], shade(paint, 0.94)); // starboard
    add([L(-a.w, a.y - a.h, a.z), L(b.w * -1, b.y - b.h, b.z), L(b.w, b.y - b.h, b.z), L(a.w, a.y - a.h, a.z)], shade(paint, 0.6)); // belly
  }
  // Mail stripe + sack bulge.
  add([L(-3.15, 0.2, 2), L(-3.15, 1.5, 2), L(-2.75, 1.7, -5), L(-2.75, 0.4, -5)], teal);
  add([L(3.15, 0.2, 2), L(2.75, 0.4, -5), L(2.75, 1.7, -5), L(3.15, 1.5, 2)], teal);
  // Canopy glass.
  add([L(-1.9, 3.4, 6.5), L(1.9, 3.4, 6.5), L(1.5, 5.1, 2.5), L(-1.5, 5.1, 2.5)], 'rgba(150,220,240,0.92)');
  add([L(-1.5, 5.1, 2.5), L(1.5, 5.1, 2.5), L(1.2, 4.2, -1.5), L(-1.2, 4.2, -1.5)], 'rgba(110,190,220,0.9)');
  // Main wing with dihedral tips, ember tips.
  add([L(-3, 2.6, 6), L(-13.5, 4.4, 4), L(-14, 4.4, -1.8), L(-3, 2.6, -2)], shade(cream, 1.02));
  add([L(3, 2.6, 6), L(3, 2.6, -2), L(14, 4.4, -1.8), L(13.5, 4.4, 4)], shade(cream, 0.96));
  add([L(-13.5, 4.4, 4), L(-16.5, 5.2, 3.4), L(-16.5, 5.2, -1.2), L(-14, 4.4, -1.8)], ember);
  add([L(13.5, 4.4, 4), L(14, 4.4, -1.8), L(16.5, 5.2, -1.2), L(16.5, 5.2, 3.4)], ember);
  add([L(-3, 2.2, 6), L(-3, 2.2, -2), L(3, 2.2, -2), L(3, 2.2, 6)], shade(cream, 0.9));
  // Ember cheatlines along the wing tops.
  add([L(-3.2, 2.75, 1.6), L(-13.4, 4.55, 0.6), L(-13.8, 4.55, -0.9), L(-3.2, 2.75, 0)], ember);
  add([L(3.2, 2.75, 1.6), L(3.2, 2.75, 0), L(13.8, 4.55, -0.9), L(13.4, 4.55, 0.6)], ember);
  // Tailplane + fin with the ember flash.
  add([L(-1, 2.2, -12.5), L(-6.5, 3, -14), L(-6.5, 3, -16), L(-1, 2.2, -15.5)], shade(cream, 0.95));
  add([L(1, 2.2, -12.5), L(1, 2.2, -15.5), L(6.5, 3, -16), L(6.5, 3, -14)], shade(cream, 0.9));
  add([L(0, 2.4, -11), L(0, 8.6, -14.5), L(0, 8.2, -16.2), L(0, 2.4, -15.8)], ember);
  add([L(0.35, 5.4, -13.4), L(0.35, 8.2, -15), L(0.35, 5.2, -15.6)], '#ffd76b');
  add([L(-0.35, 5.4, -13.4), L(-0.35, 5.2, -15.6), L(-0.35, 8.2, -15)], '#ffd76b');
  // Fixed gear + spats.
  for (const sx of [-1, 1]) {
    add([L(sx * 2.4, -2.6, 4.6), L(sx * 4.4, -6.4, 4.2), L(sx * 4.4, -6.4, 2.2), L(sx * 2.4, -2.6, 2.6)], dark);
    add([L(sx * 4.4, -7.6, 5.2), L(sx * 5.2, -7.6, 5.2), L(sx * 5.2, -5.4, 1.4), L(sx * 4.4, -5.4, 1.4)], ember);
  }
  polys.sort((a, b) => b.depth - a.depth);
  for (const p of polys) poly3(p.pts, p.fill, 'rgba(40,24,18,0.35)', 1);
  // Wing struts.
  for (const sx of [-1, 1]) {
    line3(L(sx * 2.6, -2.4, 3.6), L(sx * 10.5, 4.1, 2.2), 'rgba(60,44,36,0.9)', 2.4);
    line3(L(sx * 2.6, -2.4, 0.4), L(sx * 10.5, 4.1, 0.2), 'rgba(60,44,36,0.9)', 2.4);
  }
  // Propeller: blurred disc + two blades + spinner.
  const nose = L(0, 0.1, 13.6);
  const qn = project(nose);
  if (qn) {
    ctx.beginPath(); ctx.ellipse(qn.x, qn.y, 7.6 * qn.s, 7.6 * qn.s, plane.roll, 0, TAU);
    ctx.fillStyle = 'rgba(50,44,44,0.20)'; ctx.fill();
    ctx.strokeStyle = 'rgba(50,44,44,0.4)'; ctx.lineWidth = 1.6; ctx.stroke();
    for (const off of [0, Math.PI]) {
      const a = plane.prop + off;
      const tip = L(Math.cos(a) * 7.4, 0.1 + Math.sin(a) * 7.4, 13.8);
      line3(nose, tip, 'rgba(40,32,28,0.85)', Math.max(2, 1.1 * qn.s));
    }
    dot3(nose, 0.85, ember);
  }
  // Nav lights: port red, starboard green, tail strobe.
  dot3(L(-16.5, 5.2, 1.1), 0.38, '#ff4a4a');
  dot3(L(16.5, 5.2, 1.1), 0.38, '#4aff8a');
  if (Math.sin(G.time * 5.2) > 0.72) dot3(L(0, 8.4, -15.4), 0.5, '#ffffff');
  // Exhaust puffs at full throttle.
  if (plane.throttle > 0.8 && Math.random() < 0.5 && !G.frozen) {
    const e = L(2.6, -1.6, 8);
    particles.push({ x: e[0], y: e[1], z: e[2], vx: -f[0] * 18, vy: -2, vz: -f[2] * 18, life: 0.7, t: 0, colour: 'rgba(90,80,84,0.5)', size: 2.6, grav: 1, smoke: true });
  }
}

function drawCockpit() {
  // Nose + prop arc + instrument coaming, all screen-space over the world.
  const cx = W / 2, horizonY = H / 2 + Math.tan(cam.pitch) * cam.focal;
  ctx.save();
  ctx.translate(cx, H);
  ctx.rotate(-plane.roll * 0.32);
  // Engine cowling.
  const cow = ctx.createLinearGradient(0, -H * 0.34, 0, 0);
  cow.addColorStop(0, '#e85d26'); cow.addColorStop(0.5, '#c24a20'); cow.addColorStop(1, '#7a2e16');
  ctx.fillStyle = cow;
  ctx.beginPath();
  ctx.moveTo(-W * 0.1, 0); ctx.quadraticCurveTo(-W * 0.082, -H * 0.27, -W * 0.03, -H * 0.315);
  ctx.lineTo(W * 0.03, -H * 0.315); ctx.quadraticCurveTo(W * 0.082, -H * 0.27, W * 0.1, 0);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,220,170,0.5)';
  ctx.beginPath(); ctx.ellipse(0, -H * 0.308, W * 0.026, H * 0.013, 0, 0, TAU); ctx.fill();
  // Prop blur.
  ctx.strokeStyle = 'rgba(40,34,34,0.32)'; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.arc(0, -H * 0.315, H * 0.165, 0, TAU); ctx.stroke();
  const pa = plane.prop;
  ctx.strokeStyle = 'rgba(40,32,28,0.7)'; ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(Math.cos(pa) * -H * 0.155, -H * 0.315 + Math.sin(pa) * -H * 0.155);
  ctx.lineTo(Math.cos(pa) * H * 0.155, -H * 0.315 + Math.sin(pa) * H * 0.155);
  ctx.stroke();
  ctx.restore();
  // Windscreen frame + glareshield.
  ctx.strokeStyle = 'rgba(26,20,18,0.9)'; ctx.lineWidth = Math.max(8, H * 0.016);
  ctx.beginPath(); ctx.moveTo(W * 0.06, H); ctx.lineTo(W * 0.24, H * 0.1); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W * 0.94, H); ctx.lineTo(W * 0.76, H * 0.1); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W * 0.24, H * 0.1); ctx.quadraticCurveTo(W / 2, -H * 0.02, W * 0.76, H * 0.1); ctx.stroke();
  ctx.fillStyle = '#241d1a';
  ctx.beginPath();
  ctx.moveTo(0, H); ctx.lineTo(0, H * 0.86);
  ctx.quadraticCurveTo(W / 2, H * 0.78, W, H * 0.86);
  ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,180,100,0.14)'; ctx.fillRect(0, H * 0.845, W, 3);
  void horizonY;
}

// ---------- HUD ----------
function panel(x, y, w, h, r = 12) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = 'rgba(18,16,26,0.72)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,205,130,0.4)'; ctx.lineWidth = 1.2; ctx.stroke();
}
function dial(cx, cy, r, label, value, unit, frac, colour) {
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = 'rgba(10,12,20,0.92)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,205,130,0.65)'; ctx.lineWidth = 2; ctx.stroke();
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (r - 7), cy + Math.sin(a) * (r - 7));
    ctx.lineTo(cx + Math.cos(a) * (r - 2), cy + Math.sin(a) * (r - 2));
    ctx.strokeStyle = 'rgba(255,240,210,0.75)'; ctx.lineWidth = i % 5 === 0 ? 2.4 : 1.2; ctx.stroke();
  }
  const na = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
  ctx.beginPath(); ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(na) * (r - 10), cy + Math.sin(na) * (r - 10));
  ctx.strokeStyle = colour; ctx.lineWidth = 3.4; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, 4, 0, TAU); ctx.fillStyle = '#ffd76b'; ctx.fill();
  ctx.textAlign = 'center';
  ctx.font = `800 ${Math.round(r * 0.42)}px system-ui, sans-serif`; ctx.fillStyle = '#fff3d8';
  ctx.fillText(value, cx, cy + r * 0.52);
  ctx.font = `700 ${Math.max(9, Math.round(r * 0.24))}px system-ui, sans-serif`; ctx.fillStyle = '#ffcf8a';
  ctx.fillText(`${label} ${unit}`, cx, cy - r * 0.52);
}
function drawHUD() {
  const knots = Math.round(plane.speed * 1.94);
  const altFt = Math.round(plane.y * 3.28);
  const heading = ((Math.round(plane.yaw * 180 / Math.PI) % 360) + 360) % 360;
  // Top bar: leg + rings left, objective centre, score/time right.
  panel(16, 14, 252, 58);
  ctx.textAlign = 'left';
  ctx.font = '800 19px system-ui, sans-serif'; ctx.fillStyle = '#ffe9a8';
  ctx.fillText(`✉ EMBERWING · LEG ${G.leg}`, 30, 40);
  ctx.font = '700 15px system-ui, sans-serif'; ctx.fillStyle = '#bfe8dc';
  ctx.fillText(`Rings ${Math.min(G.ring, ROUTE.length)}/${ROUTE.length} · Hull`, 30, 62);
  // Hull bar + percent.
  ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fillRect(152, 52, 72, 8);
  ctx.fillStyle = G.hull > 45 ? '#7df0a0' : G.hull > 20 ? '#ffd76b' : '#ff6b5c';
  ctx.fillRect(152, 52, 72 * clamp(G.hull / 100, 0, 1), 8);
  ctx.font = '700 13px system-ui, sans-serif'; ctx.fillStyle = '#bfe8dc';
  ctx.fillText(`${Math.max(0, Math.round(G.hull))}%`, 228, 62);

  const target = G.ring < ROUTE.length ? ROUTE[G.ring] : RUNWAY2;
  const tName = G.ring < ROUTE.length ? `Ring ${G.ring + 1}: ${ROUTE[G.ring].label}` : 'Land at Crown Field';
  const tDist = Math.round(Math.hypot(plane.x - target.x, plane.z - target.z));
  const bearing = Math.atan2(target.x - plane.x, target.z - plane.z);
  const rel = angNorm(bearing - plane.yaw);
  panel(W / 2 - 215, 14, 430, 58);
  ctx.textAlign = 'center';
  ctx.font = '800 19px system-ui, sans-serif'; ctx.fillStyle = '#ffd76b';
  ctx.fillText(tName, W / 2, 40);
  ctx.font = '700 15px system-ui, sans-serif'; ctx.fillStyle = '#e8f4ff';
  const arrow = Math.abs(rel) < 0.18 ? '▲ straight ahead' : rel > 0 ? `▶ turn right ${Math.round(Math.abs(rel) * 180 / Math.PI)}°` : `◀ turn left ${Math.round(Math.abs(rel) * 180 / Math.PI)}°`;
  ctx.fillText(`${tDist} m · ${arrow}`, W / 2, 62);

  panel(W - 268, 14, 252, 58);
  ctx.textAlign = 'right';
  ctx.font = '800 21px system-ui, sans-serif'; ctx.fillStyle = '#fff3d8';
  ctx.fillText(`SCORE ${G.score.toLocaleString('en-US')}`, W - 30, 40);
  const t = Math.max(0, G.timeLeft);
  ctx.font = '800 16px system-ui, sans-serif';
  ctx.fillStyle = t < 25 ? '#ff8a7a' : '#bfe8dc';
  ctx.fillText(`⏱ ${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')} daylight`, W - 30, 62);

  // Compass strip.
  const cw = 380, cx0 = W / 2 - cw / 2, cy0 = 82;
  panel(cx0, cy0, cw, 30, 9);
  ctx.save(); ctx.beginPath(); ctx.roundRect(cx0, cy0, cw, 30, 9); ctx.clip();
  ctx.textAlign = 'center'; ctx.font = '800 14px system-ui, sans-serif';
  const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  for (let d = -75; d <= 75; d += 15) {
    const hd = ((heading + d) % 360 + 360) % 360;
    const x = W / 2 + d * 2.4;
    ctx.fillStyle = names[hd] ? '#ffd76b' : 'rgba(232,244,255,0.7)';
    ctx.fillText(names[hd] || String(hd), x, cy0 + 20);
  }
  ctx.restore();
  ctx.fillStyle = '#ff8a3c';
  ctx.beginPath(); ctx.moveTo(W / 2 - 7, cy0 - 2); ctx.lineTo(W / 2 + 7, cy0 - 2); ctx.lineTo(W / 2, cy0 + 8); ctx.closePath(); ctx.fill();
  void heading;

  // Message banner.
  if (G.msgT > 0 && G.msg) {
    ctx.font = '800 22px system-ui, sans-serif';
    const tw = ctx.measureText(G.msg).width;
    panel(W / 2 - tw / 2 - 20, 126, tw + 40, 42, 12);
    ctx.textAlign = 'center'; ctx.fillStyle = '#ffe9a8';
    ctx.fillText(G.msg, W / 2, 154);
  }

  // Bottom instrument cluster.
  const baseY = H - 16, r = Math.min(56, H * 0.085);
  panel(16, baseY - r * 2 - 18, r * 6 + 150, r * 2 + 18, 16);
  dial(16 + r + 14, baseY - r - 6, r, 'SPEED', String(knots), 'kt', knots / 230, '#7df0d4');
  dial(16 + r * 3 + 30, baseY - r - 6, r, 'ALT', altFt.toLocaleString('en-US'), 'ft', plane.y / 1450, '#ffd76b');
  // Artificial horizon.
  const hx = 16 + r * 5 + 46, hy = baseY - r - 6;
  ctx.save();
  ctx.beginPath(); ctx.arc(hx, hy, r, 0, TAU); ctx.clip();
  ctx.translate(hx, hy); ctx.rotate(-plane.roll);
  const pitchPx = plane.pitch * r * 1.5;
  ctx.fillStyle = '#3a7ac2'; ctx.fillRect(-r * 1.5, -r * 1.5 + pitchPx, r * 3, r * 1.5);
  ctx.fillStyle = '#8a5a34'; ctx.fillRect(-r * 1.5, pitchPx, r * 3, r * 1.5);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(-r * 1.5, pitchPx - 1.5, r * 3, 3);
  ctx.restore();
  ctx.beginPath(); ctx.arc(hx, hy, r, 0, TAU);
  ctx.strokeStyle = 'rgba(255,205,130,0.65)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.strokeStyle = '#ffd76b'; ctx.lineWidth = 3.4;
  ctx.beginPath(); ctx.moveTo(hx - r * 0.55, hy); ctx.lineTo(hx - r * 0.16, hy); ctx.lineTo(hx, hy + 6); ctx.lineTo(hx + r * 0.16, hy); ctx.lineTo(hx + r * 0.55, hy); ctx.stroke();
  ctx.textAlign = 'center'; ctx.font = `700 ${Math.max(9, Math.round(r * 0.24))}px system-ui, sans-serif`; ctx.fillStyle = '#ffcf8a';
  ctx.fillText('HORIZON', hx, hy - r * 0.62);
  // Throttle + vertical speed.
  const tx = hx + r + 26;
  ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fillRect(tx, baseY - r * 2 + 6, 16, r * 2 - 24);
  ctx.fillStyle = '#ff8a3c'; ctx.fillRect(tx, baseY - 18 - (r * 2 - 24) * plane.throttle, 16, (r * 2 - 24) * plane.throttle);
  ctx.font = '700 11px system-ui, sans-serif'; ctx.fillStyle = '#ffcf8a'; ctx.textAlign = 'center';
  ctx.fillText('THR', tx + 8, baseY - r * 2 - 2);
  const vs = Math.round(Math.sin(plane.pitch) * plane.speed * 196.85 / 10) * 10;
  ctx.font = '800 15px system-ui, sans-serif'; ctx.fillStyle = '#e8f4ff'; ctx.textAlign = 'left';
  ctx.fillText(`${vs >= 0 ? '▲' : '▼'} ${Math.abs(vs)} fpm`, tx + 28, baseY - r - 2);
  ctx.font = '700 12px system-ui, sans-serif'; ctx.fillStyle = 'rgba(232,244,255,0.75)';
  ctx.fillText(G.camera === 'chase' ? 'C cockpit · P pause' : 'C chase · P pause', tx + 28, baseY - r + 18);

  drawMinimap();
  if (G.flash > 0) { ctx.fillStyle = `rgba(255,70,40,${G.flash * 0.22})`; ctx.fillRect(0, 0, W, H); }
  if (plane.speed < 36 && G.state === 'playing') {
    ctx.font = '900 26px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = Math.sin(G.time * 9) > 0 ? '#ff6b5c' : '#ffd76b';
    ctx.fillText('⚠ STALL', W / 2, H * 0.3);
  }
}
function drawMinimap() {
  const mw = 168, mh = 218, mx = W - mw - 16, my = H - mh - 16;
  panel(mx, my, mw, mh, 14);
  const mapX = (x) => mx + ((x + 2700) / 5400) * mw;
  const mapZ = (z) => my + mh - ((z + 1300) / 9900) * mh;
  ctx.save(); ctx.beginPath(); ctx.roundRect(mx, my, mw, mh, 14); ctx.clip();
  ctx.fillStyle = 'rgba(24,70,96,0.85)'; ctx.fillRect(mx, my, mw, mh);
  for (const isle of ISLES) {
    ctx.beginPath();
    ctx.ellipse(mapX(isle.x), mapZ(isle.z), isle.r / 5400 * mw, isle.r / 9900 * mh, 0, 0, TAU);
    ctx.fillStyle = isle.kind === 'volcano' ? '#6e4a42' : '#4c8a52'; ctx.fill();
    if (isle.kind === 'volcano') { ctx.fillStyle = '#ff8a3c'; ctx.fillRect(mapX(isle.x) - 1.5, mapZ(isle.z) - 1.5, 3, 3); }
  }
  ctx.strokeStyle = 'rgba(255,215,107,0.55)'; ctx.lineWidth = 1.4; ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ROUTE.forEach((r, i) => { const x = mapX(r.x), y = mapZ(r.z); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
  ctx.lineTo(mapX(RUNWAY2.x), mapZ(RUNWAY2.z)); ctx.stroke(); ctx.setLineDash([]);
  ROUTE.forEach((r, i) => {
    ctx.beginPath(); ctx.arc(mapX(r.x), mapZ(r.z), i === G.ring ? 5 + Math.sin(G.time * 5) * 1.4 : 3, 0, TAU);
    ctx.fillStyle = i < G.ring ? '#7df0a0' : i === G.ring ? '#ffd76b' : 'rgba(140,230,220,0.8)'; ctx.fill();
  });
  ctx.fillStyle = '#ffffff'; ctx.fillRect(mapX(RUNWAY.x) - 2, mapZ(RUNWAY.z) - 5, 4, 10);
  ctx.fillStyle = G.ring >= ROUTE.length ? '#7df0a0' : '#ffffff';
  ctx.fillRect(mapX(RUNWAY2.x) - 2, mapZ(RUNWAY2.z) - 5, 4, 10);
  // Plane wedge.
  ctx.save(); ctx.translate(mapX(plane.x), mapZ(plane.z)); ctx.rotate(plane.yaw);
  ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(5.5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5.5, 6); ctx.closePath();
  ctx.fillStyle = '#ffb63c'; ctx.fill(); ctx.strokeStyle = '#40260e'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();
  ctx.restore();
  ctx.fillStyle = 'rgba(14,24,38,0.82)'; ctx.fillRect(mx + 4, my + 4, 122, 19);
  ctx.font = '800 11px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.fillStyle = '#ffcf8a';
  ctx.fillText('ISLES CHART · N ↑', mx + 10, my + 17);
}

// ---------- overlays ----------
function overlayPanel(title, lines, prompt) {
  ctx.fillStyle = 'rgba(14,10,24,0.46)'; ctx.fillRect(0, 0, W, H);
  const pw = Math.min(760, W * 0.86), ph = 150 + lines.length * 30;
  const px = W / 2 - pw / 2, py = H / 2 - ph / 2 - 30;
  panel(px, py, pw, ph, 20);
  ctx.textAlign = 'center';
  ctx.font = '900 52px Georgia, serif'; ctx.fillStyle = '#ffe9a8';
  ctx.fillText(title, W / 2, py + 68);
  ctx.font = '600 18px system-ui, sans-serif'; ctx.fillStyle = '#e8f4ff';
  lines.forEach((line, i) => ctx.fillText(line, W / 2, py + 108 + i * 30));
  ctx.font = '800 20px system-ui, sans-serif';
  ctx.fillStyle = Math.sin(G.time * 3.4) > -0.2 ? '#ffd76b' : '#ff9a5c';
  ctx.fillText(prompt, W / 2, py + ph - 22);
}
function drawOverlay() {
  if (G.state === 'title') {
    overlayPanel('EMBERWING COURIER', [
      '✉  The dawn mail run over the volcanic isles  ✉',
      'Thread every gold ring between the smoking cones,',
      'then land at Crown Field before the daylight runs out.',
      '',
      '← → bank · ↑ ↓ pitch · W / S throttle · hold mouse to steer',
      'C cockpit · P pause · R restart · M sound',
      G.best ? `Best score ${G.best.toLocaleString('en-US')}` : 'Mind the rim of the rings — and the hillsides.',
    ], 'Press ENTER or click to take off');
  } else if (G.state === 'paused') {
    overlayPanel('PAUSED', ['The Emberwing holds her breath over the isles.'], 'P or Esc to fly on');
  } else if (G.state === 'over') {
    overlayPanel(G.overTitle.toUpperCase(), [
      G.overText,
      `Rings ${Math.min(G.ring, ROUTE.length)}/${ROUTE.length} · Score ${G.score.toLocaleString('en-US')} · Best ${G.best.toLocaleString('en-US')}`,
    ], 'Press ENTER to fly the dawn run again');
  } else if (G.state === 'legdone') {
    overlayPanel(`LEG ${G.leg} DELIVERED!`, [
      `Every letter home, hull ${Math.max(0, Math.round(G.hull))}%, ${Math.ceil(G.timeLeft)}s of daylight to spare.`,
      `Score ${G.score.toLocaleString('en-US')} · Best ${G.best.toLocaleString('en-US')}`,
      `Leg ${G.leg + 1}: smaller rings, less light, crosswind off the cones.`,
    ], `Press ENTER for leg ${G.leg + 1}`);
  }
}

// ---------- scene ----------
function render() {
  makeCamera();
  const P = pal(G.dayT);
  drawSky(P);
  // Painter's algorithm: everything with a depth, far first.
  const items = [];
  for (const isle of ISLES) {
    const d = distToPlane(isle.x, isle.z);
    if (d < 9500) items.push({ d: d + isle.r * 0.4, fn: () => drawIsle(isle) });
  }
  items.push({ d: distToPlane(RUNWAY.x, RUNWAY.z), fn: () => drawStrip(RUNWAY, false) });
  items.push({ d: distToPlane(RUNWAY2.x, RUNWAY2.z), fn: () => drawStrip(RUNWAY2, G.ring >= ROUTE.length) });
  for (const t of dress.trees) { const d = distToPlane(t.x, t.z); if (d < 3000) items.push({ d, fn: () => drawTree(t) }); }
  for (const hs of dress.houses) { const d = distToPlane(hs.x, hs.z); if (d < 3400) items.push({ d, fn: () => drawHouse(hs) }); }
  for (const b of dress.boats) { const d = distToPlane(b.x, b.z); if (d < 3800) items.push({ d, fn: () => drawBoat(b) }); }
  for (const rk of dress.rocks) {
    const d = distToPlane(rk.x, rk.z); if (d >= 2600) continue;
    items.push({ d, fn: () => {
      poly3([[rk.x - rk.s, 0, rk.z], [rk.x, rk.s * 0.8, rk.z - rk.s * 0.4], [rk.x + rk.s, 0, rk.z], [rk.x, rk.s * 0.4, rk.z + rk.s * 0.6]], '#5d564e');
    } });
  }
  for (const lamp of dress.lamps) {
    const d = distToPlane(lamp.x, lamp.z); if (d >= 2600) continue;
    items.push({ d, fn: () => dot3([lamp.x, lamp.y, lamp.z], 1.6, `rgba(255,205,110,${0.45 + G.dayT * 0.55})`) });
  }
  ROUTE.forEach((r, i) => {
    const d = Math.hypot(plane.x - r.x, plane.y - r.y, plane.z - r.z);
    if (d < 7000) items.push({ d: d - 40, fn: () => drawRing(r, i) });
  });
  for (const cl of dress.clouds) {
    const d = distToPlane(cl.x, cl.z);
    if (d < 8500) items.push({ d: d + 600, fn: () => drawCloud(cl) });
  }
  items.sort((a, b) => b.d - a.d);
  for (const item of items) item.fn();
  // Particles over the world, under the HUD.
  const sortedP = [...particles].sort((a, b) => distToPlane(b.x, b.z) - distToPlane(a.x, a.z));
  for (const p of sortedP) {
    const q = project([p.x, p.y, p.z]); if (!q) continue;
    const fade = 1 - p.t / p.life;
    ctx.globalAlpha = clamp(fade, 0, 1) * (p.smoke ? 0.5 : 0.95);
    ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(0.8, p.size * q.s * (p.smoke ? 1 + p.t * 0.7 : 1)), 0, TAU);
    ctx.fillStyle = p.colour; ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (G.camera === 'cockpit' && G.state !== 'title') drawCockpit();
  else drawPlane();
  if (G.state !== 'title') drawHUD();
  drawOverlay();
}

// ---------- screenshot poses (real renders of this code, posed mid-action) ----------
function applyShot(name) {
  G.frozen = true; G.state = 'playing'; G.msgT = 0;
  const poses = {
    cover:   { x: 70, y: 345, z: -70,   yaw: -0.46, pitch: -0.03, roll: -0.52, ring: 0, score: 0, timeLeft: 168, hull: 100, speed: 74, throttle: 0.82, dayT: 0, camera: 'chase', msg: 'Cinder Gate ahead — thread the gold ring!' },
    slalom:  { x: -250, y: 435, z: 2190, yaw: -0.48, pitch: 0.04, roll: 0.58, ring: 4, score: 2850, timeLeft: 121, hull: 91, speed: 82, throttle: 0.88, dayT: 0.18, camera: 'chase', msg: 'Sister Smoke Gap — mind the cone!' },
    dusk:    { x: 880, y: 375, z: 4420, yaw: -0.48, pitch: -0.02, roll: -0.44, ring: 8, score: 6400, timeLeft: 74, hull: 84, speed: 79, throttle: 0.85, dayT: 0.92, camera: 'chase', msg: 'Saffron Steps in the ember dusk' },
    cockpit: { x: 6, y: 128, z: -1180, yaw: 0.02, pitch: -0.055, roll: 0.1, ring: 0, score: 0, timeLeft: 170, hull: 100, speed: 58, throttle: 0.62, dayT: 0.08, camera: 'cockpit', msg: 'Home Field below — climb for Cinder Gate' },
  };
  const pose = poses[name] || poses.cover;
  Object.assign(plane, { x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, pitch: pose.pitch, roll: pose.roll, speed: pose.speed, throttle: pose.throttle, prop: 0.7 });
  G.ring = pose.ring; G.score = pose.score; G.timeLeft = pose.timeLeft; G.hull = pose.hull;
  G.dayT = pose.dayT; G.camera = pose.camera; G.leg = name === 'dusk' ? 2 : 1;
  G.ringRadius = 62; G.time = 12.4;
  say(pose.msg);
  // Pre-seed smoke/embers so the volcanoes are already breathing in frame.
  const rnd = mulberry(SEED * 31 + 5);
  for (const isle of ISLES) {
    if (isle.kind !== 'volcano' || distToPlane(isle.x, isle.z) > 3800) continue;
    for (let i = 0; i < 26; i++) {
      const age = rnd() * 3.4, ember = rnd() < 0.3;
      particles.push({
        x: isle.x + (rnd() - 0.5) * 60 + age * 9, y: isle.h + 8 + age * 30, z: isle.z + (rnd() - 0.5) * 60,
        vx: 8, vy: 26, vz: 0, life: 4, t: age,
        colour: ember ? '#ffb36b' : 'rgba(90,76,84,0.5)', size: ember ? 2.4 : 8 + rnd() * 11, grav: 0, smoke: !ember,
      });
    }
  }
  void name;
}
if (SHOT) applyShot(SHOT);

// ---------- main loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!G.frozen) step(dt);
  else { G.time += dt * 0.12; plane.prop += dt * 9; }
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
