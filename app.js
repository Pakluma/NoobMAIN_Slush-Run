// NoobMAIN Slush Runner – 3D-Laufspiel mit Slush, dem Jack Russell
import * as THREE from './vendor/three.module.min.js';
// Spielregeln (identisch auf dem Server, der jede Runde nachprüft) – gleiche Version wie app.js laden
const SIM = await import('./sim.js' + new URL(import.meta.url).search);

const $ = id => document.getElementById(id);

/* ============================================================
   Online (Supabase): Twitch-Login + monatliche Top 10
   ============================================================ */
const CFG = window.SLUSH_CONFIG || {};
let sb = null;
try { if (CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase) sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey); } catch (e) { sb = null; }
const ONLINE = !!sb;
let session = null, myServerBest = 0, currentRun = null;
const safeUrl = u => (typeof u === 'string' && u.startsWith('https://')) ? u : '';
function meta(u){
  const tw = u && (u.identities || []).find(i => i.provider === 'twitch');
  const m = (tw && tw.identity_data) || (u && u.user_metadata) || {};
  return { name: m.nickname || m.name || m.full_name || m.preferred_username || 'Spieler', avatar: safeUrl(m.avatar_url || m.picture || '') };
}

/* ============================================================
   Speicher & Ton
   ============================================================ */
const LS = {
  get(k, d){ try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
let best = +LS.get('slush_best', 0) || 0;
// Monatswerte auf diesem Gerät (zählen auch ohne Anmeldung); mit Anmeldung gilt der höhere Wert vom Server
let monthKeyCache = '';
function localMonth(){
  if (!monthKeyCache) monthKeyCache = months().cur;
  const m = LS.get('slush_month', null);
  return m && m.m === monthKeyCache ? m : { m: monthKeyCache, best: 0, bones: 0 };
}
const monthBest = () => Math.max(localMonth().best, myServerBest || 0);
const monthBones = () => Math.max(localMonth().bones, myBones || 0);
let muted = !!LS.get('slush_muted', false);
let actx = null;
function beep(freq, dur, type = 'square', vol = 0.05, slide = 0){
  if (muted) return;
  try {
    audioCtx();
    const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime;
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur);
  } catch (e) {}
}
const sfx = {
  jump(){ beep(480, .12, 'square', .035, 260); },
  point(){ beep(880, .08, 'square', .04); setTimeout(() => beep(1320, .1, 'square', .04), 80); },
  bone(){ beep(1175, .07, 'triangle', .06); setTimeout(() => beep(1760, .1, 'triangle', .05), 60); },
  hit(){ beep(200, .14, 'sawtooth', .06, -60); setTimeout(() => beep(150, .2, 'sawtooth', .05, -50), 120); }
};
const SND_ON = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 4V5L7 9zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>';
const SND_OFF = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 4V5L7 9zm13.6 3 2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4z"/></svg>';
function setMuted(v){
  muted = v; LS.set('slush_muted', muted);
  $('muteBtn').innerHTML = muted ? SND_OFF : SND_ON;
  $('sndOn').classList.toggle('on', !muted); $('sndOff').classList.toggle('on', muted);
}
$('muteBtn').onclick = () => setMuted(!muted);
$('sndOn').onclick = () => setMuted(false);
$('sndOff').onclick = () => setMuted(true);
setMuted(muted);

/* ---------- Hintergrundmusik: drei nahtlose Loops (eigene Kompositionen) ---------- */
const TRACKS = {
  happy: { file: 'music-happy.mp3', len: 1181538 / 32000, name: 'Fröhlich', vol: 0.30 },
  edm:   { file: 'music-edm.mp3',   len: 990968 / 32000,  name: 'EDM',      vol: 0.26 },
  dark:  { file: 'music-dark.mp3',  len: 960000 / 32000,  name: 'Düster',   vol: 0.34 }
};
let track = LS.get('slush_music_track', null);
if (!track) track = LS.get('slush_music', true) === false ? 'off' : 'happy';   // alte Einstellung übernehmen
if (track !== 'off' && !TRACKS[track]) track = 'happy';
const musicBufs = {}, musicLoads = {};
let musicSrc = null, musicGain = null, musicTrack = null, wantMusic = false, inPlay = false;
const MUS_ON = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 3v10.6A3.5 3.5 0 1 0 11 17V8h7V3z"/></svg>';
const MUS_OFF = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 3v10.6A3.5 3.5 0 1 0 11 17V8h7V3z" opacity=".45"/><path d="M3.3 2 2 3.3l18.7 18.7 1.3-1.3z"/></svg>';
function audioCtx(){
  if (!actx) { const AC = window.AudioContext || window.webkitAudioContext; try { actx = new AC({ sampleRate: 32000 }); } catch (e) { actx = new AC(); } }
  return actx;
}
function loadTrack(k){
  const ctx = audioCtx();
  return musicLoads[k] = musicLoads[k] || fetch(TRACKS[k].file).then(r => r.arrayBuffer()).then(b => ctx.decodeAudioData(b)).then(buf => (musicBufs[k] = buf));
}
async function startMusic(){
  wantMusic = true;
  if (track === 'off' || (musicSrc && musicTrack === track)) return;
  if (!inPlay) return;
  const k = track;
  try {
    const ctx = audioCtx(); if (ctx.state === 'suspended') await ctx.resume();
    const buf = musicBufs[k] || await loadTrack(k);
    if (track !== k || (musicSrc && musicTrack === k) || !wantMusic || !inPlay) return;
    stopMusic();
    // Anfang ohne die kleine Stille, die MP3 vorne anhängen kann → Loop exakt so lang wie komponiert
    const d = buf.getChannelData(0); let st = 0; while (st < d.length && Math.abs(d[st]) < 1e-4) st++;
    const ls = st / buf.sampleRate, le = Math.min(buf.duration, ls + TRACKS[k].len);
    musicGain = ctx.createGain(); musicGain.gain.setValueAtTime(0, ctx.currentTime); musicGain.gain.linearRampToValueAtTime(TRACKS[k].vol, ctx.currentTime + 2);
    musicSrc = ctx.createBufferSource(); musicSrc.buffer = buf; musicSrc.loop = true; musicSrc.loopStart = ls; musicSrc.loopEnd = le;
    musicSrc.connect(musicGain).connect(ctx.destination); musicSrc.start(0, ls); musicTrack = k;
  } catch (e) { musicSrc = null; musicTrack = null; }
}
function stopMusic(){
  if (!musicSrc) return;
  const src = musicSrc, g = musicGain, t = actx.currentTime; musicSrc = null; musicTrack = null;
  try { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + 1.2); src.stop(t + 1.25); } catch (e) {}
}
function setTrack(k){
  track = k; LS.set('slush_music_track', k);
  wantMusic = inPlay;
  $('musicBtn').innerHTML = k === 'off' ? MUS_OFF : MUS_ON; $('musicBtn').classList.toggle('off', k === 'off');
  document.querySelectorAll('[data-track]').forEach(b => { const on = b.dataset.track === k; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
  if (k === 'off') stopMusic(); else if (wantMusic) startMusic();
}
// Musik-Knopf öffnet ein kleines Menü: Aus · Fröhlich · EDM · Düster
const musicMenu = $('musicMenu');
function toggleMusicMenu(open){
  const o = open === undefined ? musicMenu.hidden : open;
  musicMenu.hidden = !o; $('musicBtn').setAttribute('aria-expanded', o);
  if (o) { const r = $('musicBtn').getBoundingClientRect(); musicMenu.style.top = (r.bottom + window.scrollY + 8) + 'px'; musicMenu.style.right = Math.max(8, document.documentElement.clientWidth - r.right) + 'px'; }
}
$('musicBtn').onclick = e => { e.stopPropagation(); toggleMusicMenu(); };
document.querySelectorAll('[data-track]').forEach(b => b.onclick = e => { e.stopPropagation(); setTrack(b.dataset.track); if (b.closest('#musicMenu')) toggleMusicMenu(false); });
document.addEventListener('pointerdown', e => { if (!musicMenu.hidden && !e.target.closest('#musicMenu, #musicBtn')) toggleMusicMenu(false); });
setTrack(track);
window.__music = () => ({ track, playing: musicTrack, loop: musicSrc ? [musicSrc.loopStart, musicSrc.loopEnd] : null });
// Die Musik läuft nur während einer Runde: Start bei SPIELEN, sanftes Ausblenden beim Aufprall
// im Hintergrund (App minimiert, Tab gewechselt) pausieren
document.addEventListener('visibilitychange', () => {
  if (!actx) return;
  if (document.hidden) actx.suspend().catch(() => {}); else actx.resume().catch(() => {});
});

/* ============================================================
   3D-Grundgerüst
   ============================================================ */
const stage = $('stage');
if ((window.matchMedia && matchMedia('(pointer:coarse)').matches) || 'ontouchstart' in window || navigator.maxTouchPoints > 0) document.body.classList.add('touch');
const SMALL = Math.min(screen.width, screen.height) < 700;
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, SMALL ? 2 : 1.75));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
let gfxLow = !!LS.get('slush_gfx_low', false);
renderer.shadowMap.enabled = !gfxLow;
renderer.shadowMap.type = THREE.PCFShadowMap;
stage.insertBefore(renderer.domElement, stage.firstChild);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 2, 0.5, 260);
const CAM_T = new THREE.Vector3(3.0, 1.45, 0);

// Himmel mit Farbverlauf
const SKY = { top: new THREE.Color(0x2f86ea), bot: new THREE.Color(0xc4e8ff) };
const DUSK = { top: new THREE.Color(0x4b3a9e), bot: new THREE.Color(0xffb98a) };
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { top: { value: SKY.top.clone() }, bot: { value: SKY.bot.clone() } },
  vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
  fragmentShader: 'uniform vec3 top; uniform vec3 bot; varying vec3 vW; void main(){ float h = normalize(vW - cameraPosition).y; gl_FragColor = vec4(mix(bot, top, smoothstep(-0.02, 0.28, h)), 1.0); \n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}'
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(200, 32, 16), skyMat);
scene.add(sky);
scene.fog = new THREE.Fog(SKY.bot.clone(), 34, 120);

const hemi = new THREE.HemisphereLight(0xe2f4ff, 0x5d8c36, 1.35);
const sun = new THREE.DirectionalLight(0xfff0d2, 2.5);
sun.position.set(7, 15, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(SMALL ? 1024 : 2048, SMALL ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -9, right: 17, top: 9, bottom: -7, near: 1, far: 45 });
sun.shadow.bias = -0.0008; sun.shadow.normalBias = 0.04; sun.shadow.radius = 2; sun.shadow.camera.updateProjectionMatrix();
sun.target.position.set(4, 0, -1);
scene.add(hemi, sun, sun.target);

// Cartoon-Materialien (Toon-Shading wie im Titelbild)
const grad = new THREE.DataTexture(new Uint8Array([105, 105, 105, 255, 185, 185, 185, 255, 255, 255, 255, 255]), 3, 1);
grad.minFilter = grad.magFilter = THREE.NearestFilter; grad.needsUpdate = true;
const matCache = {};
const toon = (c, em) => { const k = c + '|' + (em || 0); return matCache[k] || (matCache[k] = new THREE.MeshToonMaterial({ color: c, gradientMap: grad, emissive: em || 0 })); };
const OUT = new THREE.MeshBasicMaterial({ color: 0x2a1c12, side: THREE.BackSide });
const OUT_G = new THREE.MeshBasicMaterial({ color: 0x2c5418, side: THREE.BackSide });
function mesh(geo, mat, o = {}){
  const m = new THREE.Mesh(geo, mat);
  if (o.p) m.position.set(...o.p);
  if (o.r) m.rotation.set(...o.r);
  if (o.s) Array.isArray(o.s) ? m.scale.set(...o.s) : m.scale.setScalar(o.s);
  if (o.shadow !== false) m.castShadow = true;
  m.receiveShadow = !!o.recv;
  if (o.out) { const ol = new THREE.Mesh(geo, o.outMat || OUT); ol.scale.setScalar(o.out); m.add(ol); }
  return m;
}
// Viele Einzelteile eines Objekts zu EINEM Körper + EINER Umrandung zusammenfassen
// (spart sehr viele Zeichenaufrufe → deutlich flüssiger, besonders auf großen Bildschirmen)
const bakeMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: grad });
// Laub: eigenes Material, dessen Farbe sich mit der Jahreszeit ändert (Herbst orange/braun, Winter verschneit)
const SEASON_U = { uLeafCol: { value: new THREE.Color(1, 1, 1) }, uLeafCol2: { value: new THREE.Color(1, 1, 1) }, uLeafAmt: { value: 0 } };
const leafMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: grad });
leafMat.onBeforeCompile = sh => {
  sh.uniforms.uLeafCol = SEASON_U.uLeafCol; sh.uniforms.uLeafCol2 = SEASON_U.uLeafCol2; sh.uniforms.uLeafAmt = SEASON_U.uLeafAmt;
  sh.vertexShader = 'attribute float aVary;\nvarying float vVary;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vVary = aVary;');
  sh.fragmentShader = 'varying float vVary;\nuniform vec3 uLeafCol;\nuniform vec3 uLeafCol2;\nuniform float uLeafAmt;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
    float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
    float vary = vVary;
    vec3 tgt = mix(uLeafCol, uLeafCol2, vary * vary) * (0.5 + 0.8 * lum);
    diffuseColor.rgb = mix(diffuseColor.rgb, tgt, uLeafAmt);`);
};
const leafOut = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
const bakeOut = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
const _bm = new THREE.Matrix4(), _bc = new THREE.Color();
function pushGeo(list, geo, matrix, color, ao = 1){
  const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(matrix);
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count, col = new Float32Array(n * 3), pa = g.attributes.position.array;
  let y0 = Infinity, y1 = -Infinity; if (ao < 1) for (let i = 0; i < n; i++) { const y = pa[i * 3 + 1]; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const span = Math.max(1e-4, y1 - y0);
  for (let i = 0; i < n; i++) {
    const k = ao < 1 ? ao + (1.08 - ao) * Math.pow((pa[i * 3 + 1] - y0) / span, 0.8) : 1;
    col[i * 3] = color.r * k; col[i * 3 + 1] = color.g * k; col[i * 3 + 2] = color.b * k;
  }
  const vr = new Float32Array(n).fill(Math.random());   // ein Zufallswert je Teil (für Herbstfarben)
  list.push({ p: g.attributes.position.array, n: g.attributes.normal.array, c: col, v: vr });
}
function joinGeo(list){
  let len = 0; for (const x of list) len += x.p.length;
  const P = new Float32Array(len), N = new Float32Array(len), C = new Float32Array(len), V = new Float32Array(len / 3);
  let o = 0; for (const x of list) { P.set(x.p, o); N.set(x.n, o); C.set(x.c, o); V.set(x.v, o / 3); o += x.p.length; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('aVary', new THREE.BufferAttribute(V, 1));
  g.computeBoundingSphere(); return g;
}
function bake(src, shadow = true){
  src.updateMatrixWorld(true);
  const body = [], outl = [], lbody = [], lout = [], keep = [];
  for (const ch of src.children.slice()) {
    if (!ch.isMesh || ch.isInstancedMesh || ch.userData.keep || !ch.material.isMeshToonMaterial) { keep.push(ch); continue; }
    const isLeaf = !!(ch.children[0] && ch.children[0].material === OUT_G);
    ch.traverse(m => {
      if (!m.isMesh) return;
      if (m === ch) pushGeo(isLeaf ? lbody : body, m.geometry, m.matrixWorld, m.material.color, ch.userData.ao || (isLeaf ? 0.6 : 0.84));
      else pushGeo(isLeaf ? lout : outl, m.geometry, m.matrixWorld, m.material.color);
    });
  }
  const g = new THREE.Group();
  if (body.length) { const b = new THREE.Mesh(joinGeo(body), bakeMat); b.castShadow = shadow; g.add(b); }
  if (lbody.length) { const b = new THREE.Mesh(joinGeo(lbody), leafMat); b.castShadow = shadow; g.add(b); }
  if (outl.length) g.add(new THREE.Mesh(joinGeo(outl), bakeOut));
  if (lout.length) g.add(new THREE.Mesh(joinGeo(lout), leafOut));
  for (const k of keep) g.add(k);
  return g;
}
const G = {
  sph: (r, w = 16, h = 12) => new THREE.SphereGeometry(r, w, h),
  cap: (r, l) => new THREE.CapsuleGeometry(r, l, 6, 14),
  cyl: (a, b, h, s = 14) => new THREE.CylinderGeometry(a, b, h, s),
  box: (x, y, z) => new THREE.BoxGeometry(x, y, z)
};

/* ============================================================
   Texturen (werden einmal gezeichnet)
   ============================================================ */
function canvasTex(w, h, draw, rep){
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (rep) t.repeat.set(rep[0], rep[1]);
  t.anisotropy = 4;
  return t;
}
const rnd = (a, b) => a + Math.random() * (b - a);
const grassTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#69b83c'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 1600; i++) {
    const x = Math.random() * w, y = Math.random() * h, l = rnd(3, 9);
    g.strokeStyle = ['#5aa832', '#7fcb4a', '#4f9a2b', '#8fd65a'][i % 4]; g.lineWidth = rnd(1, 2);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd(-2, 2), y - l); g.stroke();
  }
}, [36, 30]);
const pathTex = canvasTex(256, 128, (g, w, h) => {
  g.fillStyle = '#d2ac72'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) { g.fillStyle = ['#c39a5e', '#ddb983', '#b98d52', '#e6c796'][i % 4]; g.fillRect(Math.random() * w, Math.random() * h, rnd(1, 3), rnd(1, 3)); }
  for (let i = 0; i < 26; i++) { g.fillStyle = 'rgba(120,90,60,.35)'; g.beginPath(); g.ellipse(Math.random() * w, Math.random() * h, rnd(2, 5), rnd(1.5, 3), 0, 0, 6.28); g.fill(); }
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(90,140,50,.45)'); gr.addColorStop(.12, 'rgba(0,0,0,0)'); gr.addColorStop(.88, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(90,140,50,.45)');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}, [60, 1]);
const glowTex = canvasTex(64, 64, (g, w) => {
  const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  r.addColorStop(0, 'rgba(255,236,150,1)'); r.addColorStop(.35, 'rgba(255,205,70,.55)'); r.addColorStop(1, 'rgba(255,190,40,0)');
  g.fillStyle = r; g.fillRect(0, 0, w, w);
});

/* ============================================================
   Boden, Weg, Steine, Zaun
   ============================================================ */
const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 200), new THREE.MeshLambertMaterial({ map: grassTex }));
ground.rotation.x = -Math.PI / 2; ground.position.set(20, 0, -60); ground.receiveShadow = true; scene.add(ground);
grassTex.repeat.set(36, 30);
const path = new THREE.Mesh(new THREE.PlaneGeometry(240, 2.7), new THREE.MeshLambertMaterial({ map: pathTex, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
path.rotation.x = -Math.PI / 2; path.position.set(20, 0.02, 0); path.receiveShadow = true; scene.add(path);
const texLoader = new THREE.TextureLoader();
function paintTex(url, rx, ry){
  const t = texLoader.load(url); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.wrapT = ry ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.repeat.set(rx, ry || 1); return t;
}
const groundPaint = paintTex('park-grass.webp', 240 / 6, 200 / 6);
ground.material.map = groundPaint; ground.material.needsUpdate = true;
const pathPaint = paintTex('park-path.webp', 240 / (2.7 * 1024 / 160));
path.material.map = pathPaint; path.material.needsUpdate = true;

const XMIN = -16, SPAN = 64; // Bereich, in dem Deko wiederverwendet wird
const dummy = new THREE.Object3D();
function instRow(geo, mat, count, spacing, place){
  const im = new THREE.InstancedMesh(geo, mat, count);
  im.castShadow = true; im.receiveShadow = true;
  const items = [];
  for (let i = 0; i < count; i++) items.push(place(i, XMIN + i * spacing));
  im.userData = { items, span: count * spacing, place };
  scene.add(im);
  return im;
}
function updRow(im, d, recolor){
  const { items, span } = im.userData;
  for (let i = 0; i < items.length; i++) {
    const it = items[i]; it.x -= d;
    if (it.x < XMIN) { it.x += span; if (it.re) it.re(it); }
    dummy.position.set(it.x, it.y, it.z); dummy.rotation.set(it.rx || 0, it.ry || 0, it.rz || 0); dummy.scale.set(it.sx, it.sy, it.sz);
    dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix);
  }
  im.instanceMatrix.needsUpdate = true;
}
const stoneGeo = new THREE.DodecahedronGeometry(0.24, 0);
const stonesF = instRow(stoneGeo, toon(0x9aa0a6), 120, 0.55, (i, x) => ({ x: x + rnd(-.1, .1), y: 0.03, z: 1.42 + rnd(-.06, .06), ry: rnd(0, 6), sx: rnd(1, 1.4), sy: .32, sz: rnd(.8, 1.1) }));
const stonesB = instRow(stoneGeo, toon(0x8f959b), 120, 0.55, (i, x) => ({ x: x + rnd(-.1, .1), y: 0.03, z: -1.42 + rnd(-.06, .06), ry: rnd(0, 6), sx: rnd(1, 1.4), sy: .32, sz: rnd(.8, 1.1) }));
// Steinplatten im Weg (wie im Titelbild)
const slabs = instRow(G.box(0.62, 0.05, 0.42), toon(0xa9adb0), 30, SPAN / 30, (i, x) => {
  const it = { x: x + rnd(0, 1), y: 0.03, z: rnd(.55, 1.05), ry: rnd(-.25, .25), sx: rnd(.8, 1.2), sy: 1, sz: rnd(.8, 1.2) };
  it.re = o => { o.z = rnd(.55, 1.05); o.ry = rnd(-.25, .25); };
  return it;
});
// Holzzaun hinter dem Weg
const WOOD = toon(0x9b6a3d), WOOD_D = toon(0x7d5230);
const FSEG = 1.7, FN = Math.ceil(SPAN / FSEG);
const posts = instRow(G.box(0.15, 1.05, 0.15), WOOD_D, FN, FSEG, (i, x) => ({ x, y: 0.52, z: -2.05, sx: 1, sy: rnd(.95, 1.05), sz: 1 }));
const rails1 = instRow(G.box(FSEG - 0.06, 0.11, 0.06), WOOD, FN, FSEG, (i, x) => ({ x: x + FSEG / 2, y: 0.45, z: -1.93, rz: rnd(-.02, .02), sx: 1, sy: 1, sz: 1 }));
const rails2 = instRow(G.box(FSEG - 0.06, 0.11, 0.06), WOOD, FN, FSEG, (i, x) => ({ x: x + FSEG / 2, y: 0.82, z: -1.93, rz: rnd(-.02, .02), sx: 1, sy: 1, sz: 1 }));
// Gras-Büschel und Blumen im Vordergrund und am Zaun
const tuftGeo = new THREE.ConeGeometry(0.06, 0.42, 4); tuftGeo.translate(0, 0.21, 0);
const tufts = instRow(tuftGeo, toon(0xffffff), 480, SPAN / 480, (i, x) => {
  const front = i % 3 !== 0;
  const it = { x: x + rnd(0, .3), y: 0, z: front ? rnd(1.6, 3.0) : rnd(-1.6, -1.95), rx: rnd(-.25, .25), rz: rnd(-.3, .3), sx: .8, sy: front ? rnd(.5, 1.0) : rnd(.7, 1.3), sz: .8 };
  return it;
});
const tuftCol = new THREE.Color();
for (let i = 0; i < 480; i++) { tuftCol.setHex([0x4f9e2c, 0x67b83a, 0x7fcf4c, 0x3f8a24][i % 4]); tufts.setColorAt(i, tuftCol); }
const flowerGeo = new THREE.IcosahedronGeometry(0.075, 0);
const flowers = instRow(flowerGeo, toon(0xffffff), 150, SPAN / 150, (i, x) => ({ x: x + rnd(0, .6), y: rnd(.12, .22), z: i % 4 ? rnd(1.7, 3.0) : rnd(-2.3, -2.9), sx: .8, sy: .6, sz: .8 }));
for (let i = 0; i < 150; i++) { tuftCol.setHex([0xff7aa8, 0xffe14d, 0xffffff, 0xe94b4b, 0xc58cff][i % 5]); flowers.setColorAt(i, tuftCol); }
// Gänseblümchen und Löwenzahn: Blüte + gelbe Mitte, gleiche Positionen
const petalGeo = new THREE.CylinderGeometry(.11, .11, .02, 10), heartGeo = new THREE.SphereGeometry(.045, 6, 4);
const daisyPos = [];
const daisies = instRow(petalGeo, toon(0xffffff), 46, SPAN / 46, (i, x) => { const it = { x: x + rnd(0, .8), y: .2, z: rnd(1.75, 3.1), rx: .95, sx: 1, sy: 1, sz: 1 }; daisyPos.push(it); return it; });
const hearts = instRow(heartGeo, toon(0xffc21a), 46, SPAN / 46, (i, x) => ({ x: daisyPos[i].x, y: .214, z: daisyPos[i].z + .016, rx: .95, sx: 1, sy: .6, sz: 1 }));
for (let i = 0; i < 46; i++) { daisies.setColorAt(i, tuftCol.setHex(i % 3 === 0 ? 0xffd21f : 0xffffff)); hearts.setColorAt(i, tuftCol.setHex(i % 3 === 0 ? 0xe8a400 : 0xffc21a)); }
const clover = instRow(new THREE.SphereGeometry(.16, 7, 5), toon(0x3f8f2c), 60, SPAN / 60, (i, x) => ({ x: x + rnd(0, .8), y: .03, z: rnd(1.9, 3.2), sx: rnd(.6, 1.1), sy: .35, sz: rnd(.6, 1.0) }));

/* ============================================================
   Bäume, Büsche, Hügel, Wolken, Deko
   ============================================================ */
const LEAF = [0x58a83a, 0x4d9b31, 0x67b845, 0x3f8a2a];
// Obstsorten: Farbe, Größe, Streckung (Birne), Anzahl
const FRUITS = [
  { c: 0xe63b2e, r: .14, sy: 1.0, n: 22 },   // Apfel rot
  { c: 0x9ccc2c, r: .14, sy: 1.0, n: 20 },   // Apfel grün
  { c: 0xff9a1f, r: .14, sy: 1.0, n: 20 },   // Orange
  { c: 0xe8d43a, r: .12, sy: 1.3, n: 18 },   // Birne
  { c: 0xb0122e, r: .08, sy: 1.0, n: 36 },   // Kirschen
  { c: 0x7a3fa0, r: .1, sy: 1.15, n: 24 },   // Pflaumen
];
const fruitGeo = new THREE.SphereGeometry(1, 10, 8);
const FRUIT_MESHES = [];
const leafTmp = new THREE.Color();
function makeBirdhouse(){
  const g = new THREE.Group(), w = toon(0xb5753f), roof = toon(0xb83a2a);
  g.add(mesh(G.box(.3, .32, .28), w, { out: 1.08 }));
  const r = new THREE.ConeGeometry(.28, .2, 4); r.rotateY(Math.PI / 4);
  g.add(mesh(r, roof, { p: [0, .26, 0], s: [1.15, 1, 1.05], out: 1.08 }));
  g.add(mesh(G.cyl(.055, .055, .02, 10), toon(0x2a1a10), { p: [0, .02, .145], r: [Math.PI / 2, 0, 0] }));
  g.add(mesh(G.cyl(.012, .012, .1, 5), toon(0x6b4a2a), { p: [0, -.08, .18], r: [Math.PI / 2, 0, 0] }));
  return g;
}
function makeBirch(big){
  const g = new THREE.Group();
  const h = big ? rnd(3.0, 3.6) : rnd(2.4, 2.9);
  g.add(mesh(G.cyl(0.11, 0.17, h, 8), toon(0xf2efe6), { p: [0, h / 2, 0], out: 1.07 }));
  for (let i = 0; i < 6; i++) g.add(mesh(G.box(rnd(.08, .16), .035, .04), toon(0x2b2a28), { p: [rnd(-.04, .04), rnd(.3, h - .2), .13], r: [0, rnd(-.6, .6), rnd(-.2, .2)], shadow: false }));
  const leaf = [0xb7cf3a, 0xd9c23a, 0x9cc43a][Math.floor(Math.random() * 3)];
  [[0, h + .3, 0, .75], [.4, h - .2, .15, .6], [-.4, h, -.1, .62], [.1, h + .8, 0, .55], [-.2, h - .6, .3, .5]].forEach(([x, y, z, r], i) =>
    g.add(mesh(G.sph(r, 12, 9), toon(leafTmp.setHex(leaf).offsetHSL(0, 0, (i % 2) * .04).getHex()), { p: [x, y, z], s: [1, 1.25, 1], out: 1.05, outMat: OUT_G })));
  addClumps(g, [[0, h + .3, 0, .75], [.4, h - .2, .15, .6], [-.4, h, -.1, .62], [.1, h + .8, 0, .55]], leaf, big ? 5 : 3, 8);
  return g;
}
function makeWillow(big){
  const g = new THREE.Group();
  const h = big ? rnd(1.8, 2.2) : 1.6;
  g.add(mesh(G.cyl(0.2, 0.32, h, 9), toon(0x6e4a2a), { p: [0, h / 2, 0], out: 1.06 }));
  const c = toon(0x8cbf45), c2 = toon(0x7aae3a);
  g.add(mesh(G.sph(1.3, 14, 10), c, { p: [0, h + .7, 0], s: [1.15, .8, 1.15], out: 1.04, outMat: OUT_G }));
  const drop = new THREE.ConeGeometry(.28, 1.9, 6); drop.rotateX(Math.PI); drop.translate(0, -.95, 0);
  for (let i = 0; i < 16; i++) { const a = i / 16 * 6.283; g.add(mesh(drop, i % 2 ? c : c2, { p: [Math.cos(a) * 1.25, h + .75, Math.sin(a) * 1.25], s: [1, rnd(.8, 1.15), 1], out: 1.06, outMat: OUT_G })); }
  return g;
}
const AUTUMN = [0xf4a6c8, 0xf7c2d8, 0xe88ab8];   // Kirschblüten (färben sich im Herbst mit, im Winter verschneit)
// kleine, hellere Laubbüschel auf der Oberfläche der großen Laubkugeln → wirkt wie einzelne Blattgruppen
const clumpV = new THREE.Vector3();
function addClumps(g, blobs, baseCol, per, seg = 9){
  for (const [x, y, z, r] of blobs) for (let k = 0; k < per; k++) {
    clumpV.set(rnd(-1, 1), rnd(-.25, 1), rnd(-1, 1)).normalize();
    const cr = r * rnd(.26, .4), col = leafTmp.setHex(baseCol).offsetHSL(rnd(-.02, .02), rnd(0, .05), rnd(.03, .1)).getHex();
    g.add(mesh(G.sph(cr, seg, seg - 2), toon(col), { p: [x + clumpV.x * r * .86, y + clumpV.y * r * .86, z + clumpV.z * r * .86], out: 1.07, outMat: OUT_G, shadow: false }));
  }
}
function makeTree(big, kind = 'oak'){
  if (kind === 'birch') return bake(makeBirch(big), big);
  if (kind === 'willow') return bake(makeWillow(big), big);
  const g = new THREE.Group();
  const h = big ? rnd(2.2, 2.8) : rnd(1.6, 2.1);
  const bark = toon(0x80552f);
  g.add(mesh(G.cyl(0.17, 0.27, h, 9), bark, { p: [0, h / 2, 0], out: 1.06 }));
  // Wurzelansatz und zwei Äste
  g.add(mesh(G.cyl(0.26, 0.42, .28, 9), bark, { p: [0, .14, 0], out: 1.05 }));
  g.add(mesh(G.cyl(0.06, 0.11, 1.0, 7), bark, { p: [.32, h + .05, .05], r: [0, 0, -0.85], out: 1.08 }));
  g.add(mesh(G.cyl(0.05, 0.1, .9, 7), bark, { p: [-.3, h + .15, -.05], r: [0, 0, 0.8], out: 1.08 }));
  const c = kind === 'autumn' ? AUTUMN[Math.floor(Math.random() * AUTUMN.length)] : LEAF[Math.floor(Math.random() * LEAF.length)];
  const blobs = [[0, h + .75, 0, 1.25], [.85, h + .35, .25, .95], [-.85, h + .45, -.15, 1.0], [.25, h + 1.45, -.2, .95], [-.45, h + 1.15, .45, .85], [.6, h + 1.1, -.45, .8]];
  blobs.forEach(([x, y, z, r], i) => {
    // jede Laubkugel leicht anders getönt → lebendigere Krone
    const shade = leafTmp.setHex(c).offsetHSL(rnd(-.015, .015), 0, (i % 3 - 1) * .035).getHex();
    g.add(mesh(G.sph(r, 14, 10), toon(shade), { p: [x, y, z], out: 1.045, outMat: OUT_G }));
  });
  addClumps(g, blobs, c, big ? 7 : 4);
  // Wurzeln
  if (big) for (let k = 0; k < 4; k++) { const a = k * 1.57 + rnd(-.3, .3); g.add(mesh(new THREE.ConeGeometry(.12, .5, 6), bark, { p: [Math.cos(a) * .3, .12, Math.sin(a) * .3], r: [Math.sin(a) * 1.1, 0, -Math.cos(a) * 1.1], out: 1.08 })); }
  // Vogelhäuschen an manchen nahen Bäumen
  if (big && Math.random() < 0.35) { const b = makeBirdhouse(); b.position.set(0, h * .78, .3); b.updateMatrix(); for (const m of b.children.slice()) { m.applyMatrix4(b.matrix); g.add(m); } g.remove(b); }
  // ca. zwei Drittel der Laubbäume tragen Obst
  if (kind === 'oak' && Math.random() < 0.68) {
    const f = FRUITS[Math.floor(Math.random() * FRUITS.length)];
    const n = big ? f.n : Math.round(f.n * .7);
    const im = new THREE.InstancedMesh(fruitGeo, toon(f.c), n);
    const d = new THREE.Object3D(), v = new THREE.Vector3();
    for (let k = 0; k < n; k++) {
      const [bx, by, bz, br] = blobs[k % blobs.length];
      v.set(rnd(-1, 1), rnd(-.55, 1), rnd(-1, 1)).normalize();
      d.position.set(bx + v.x * br * .97, by + v.y * br * .97, bz + v.z * br * .97);
      d.scale.set(f.r, f.r * f.sy, f.r); d.rotation.set(rnd(-.3, .3), 0, rnd(-.3, .3));
      d.updateMatrix(); im.setMatrixAt(k, d.matrix);
    }
    im.castShadow = false;
    g.add(im); FRUIT_MESHES.push(im);
  }
  return bake(g, big);
}
const trees = [];
function placeTree(t, x){
  t.x = x; const far = t.far;
  t.g.position.set(x, 0, far ? rnd(-20, -32) : rnd(-6.5, -13));
  const s = far ? rnd(1.2, 1.6) : rnd(.8, 1.1); t.g.scale.setScalar(s); t.g.rotation.y = rnd(0, 6);
}
for (let i = 0; i < 12; i++) {
  const far = false;
  const kinds = ['oak', 'oak', 'oak', 'birch', 'oak', 'autumn', 'oak', 'willow', 'birch', 'oak'];
  const t = { g: makeTree(!far, kinds[i % 10]), far, x: 0 };
  t.g.traverse(o => { if (o.isMesh && far) o.castShadow = false; });
  placeTree(t, XMIN + i * (SPAN / 12) + rnd(0, 2.5));
  scene.add(t.g); trees.push(t);
}
// Waldkulisse: je Abschnitt viele kleine Bäume zu einem Objekt zusammengefasst (2 Zeichenaufrufe pro Abschnitt)
const OUT_PINE = OUT_G.clone();
function makeForestTree(g, x, z, s, kind){
  const h = rnd(1.4, 2.2) * s;
  if (kind === 'pine') {
    g.add(mesh(G.cyl(.08 * s, .12 * s, h * .5, 6), toon(0x6e4a2a), { p: [x, h * .25, z] }));
    const pc = [0x2f7a3a, 0x3a8a42, 0x2a6e36][Math.floor(Math.random() * 3)];
    for (let k = 0; k < 3; k++) g.add(mesh(new THREE.ConeGeometry((1.1 - k * .28) * s, 1.3 * s, 8), toon(pc), { p: [x, h * .45 + k * .62 * s, z], out: 1.05, outMat: OUT_PINE }));   // Tannen bleiben grün
    return;
  }
  g.add(mesh(G.cyl(.09 * s, .15 * s, h, 6), toon(kind === 'birch' ? 0xefece2 : 0x7a5030), { p: [x, h / 2, z], out: 1.08 }));
  const base = kind === 'autumn' ? AUTUMN[Math.floor(Math.random() * 3)] : kind === 'birch' ? 0xb7cf3a : LEAF[Math.floor(Math.random() * LEAF.length)];
  const bl = [[x, h + .55 * s, z, .9 * s], [x + .6 * s, h + .25 * s, z + .1, .7 * s], [x - .6 * s, h + .3 * s, z - .1, .72 * s], [x + .1 * s, h + 1.05 * s, z, .66 * s]];
  for (const [bx, by, bz, br] of bl) g.add(mesh(G.sph(br, 10, 8), toon(leafTmp.setHex(base).offsetHSL(0, 0, rnd(-.03, .03)).getHex()), { p: [bx, by, bz], out: 1.05, outMat: OUT_G }));
  addClumps(g, bl, base, 2, 7);
}
const forest = [];
const FCH = 6, FW = SPAN / FCH;
for (let row = 0; row < 2; row++) for (let i = 0; i < FCH; i++) {
  const g = new THREE.Group();
  const n = row ? 9 : 7;
  for (let k = 0; k < n; k++) {
    const kinds = ['oak', 'oak', 'pine', 'birch', 'oak', 'autumn', 'pine', 'oak'];
    makeForestTree(g, rnd(0, FW), row ? rnd(-30, -40) : rnd(-15, -24), row ? rnd(1.5, 2.1) : rnd(1.0, 1.4), kinds[Math.floor(Math.random() * kinds.length)]);
  }
  const b = bake(g, false); b.traverse(o => { if (o.isMesh) o.castShadow = false; });
  const d = { g: b, x: XMIN + i * FW + (row ? FW / 2 : 0) }; b.position.x = d.x; scene.add(b); forest.push(d);
}
// Steine im Gras hinter dem Zaun
const rocks = instRow(new THREE.DodecahedronGeometry(.3, 0), toon(0x9a9a92), 26, SPAN / 26, (i, x) => ({ x: x + rnd(0, 2), y: .05, z: rnd(-2.6, -6.5), ry: rnd(0, 6), sx: rnd(.6, 1.4), sy: rnd(.35, .6), sz: rnd(.6, 1.2) }));
function makeBush(){
  const g = new THREE.Group();
  const c = toon([0x4a9a2e, 0x3f8c28, 0x5aad38][Math.floor(Math.random() * 3)]);
  const bb = [[0, .38, 0, .5], [.45, .3, .1, .4], [-.45, .32, -.05, .42], [.1, .62, -.1, .38]];
  bb.forEach(([x, y, z, r]) => g.add(mesh(G.sph(r, 12, 9), c, { p: [x, y, z], out: 1.06, outMat: OUT_G })));
  addClumps(g, bb, c.color.getHex(), 3, 7);
  const fc = [0xff7aa8, 0xffffff, 0xffe14d, 0xe94b4b][Math.floor(Math.random() * 4)];
  for (let i = 0; i < 9; i++) { const a = rnd(0, 6.28), b = rnd(.2, 1.2); g.add(mesh(flowerGeo, toon(fc), { p: [Math.cos(a) * .55, .35 + Math.sin(b) * .35, Math.sin(a) * .35 + .2], s: 1.25, shadow: false })); }
  return bake(g);
}
const bushes = [];
for (let i = 0; i < 14; i++) {
  const b = { g: makeBush(), x: XMIN + i * (SPAN / 10) + rnd(0, 3) };
  b.g.position.set(b.x, 0, rnd(-2.7, -3.6)); b.g.scale.setScalar(rnd(.8, 1.3)); scene.add(b.g); bushes.push(b);
}
// Bank und Laterne als Deko hinter dem Zaun
function makeBench(){
  const g = new THREE.Group(), w = toon(0x8a5a32), m = toon(0x3b3b44);
  for (let i = 0; i < 3; i++) g.add(mesh(G.box(1.6, .06, .14), w, { p: [0, .48, -.2 + i * .17], out: 1.05 }));
  for (let i = 0; i < 2; i++) g.add(mesh(G.box(1.6, .06, .12), w, { p: [0, .72 + i * .17, -.36], r: [-.15, 0, 0], out: 1.05 }));
  for (const x of [-.65, .65]) {
    g.add(mesh(G.box(.07, .5, .5), m, { p: [x, .25, -.05] })); g.add(mesh(G.box(.07, .5, .07), m, { p: [x, .7, -.38] }));
    g.add(mesh(new THREE.TorusGeometry(.12, .025, 6, 14), m, { p: [x, .62, .12], r: [0, Math.PI / 2, 0] }));
  }
  return bake(g);
}
const lampMat = new THREE.MeshToonMaterial({ color: 0xfff3b0, gradientMap: grad, emissive: 0x6b5a10 });
// Licht der Laternen (nur nachts sichtbar): Leuchten um die Lampe, Lichtkegel und Lichtfleck auf dem Weg
const lampGlowTex = canvasTex(128, 128, (g, w) => {
  const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  r.addColorStop(0, 'rgba(255,245,200,1)'); r.addColorStop(.18, 'rgba(255,214,120,.85)'); r.addColorStop(.5, 'rgba(255,180,80,.25)'); r.addColorStop(1, 'rgba(255,170,60,0)');
  g.fillStyle = r; g.fillRect(0, 0, w, w);
});
const poolTex = canvasTex(128, 128, (g, w) => {
  const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  r.addColorStop(0, 'rgba(255,214,140,1)'); r.addColorStop(.45, 'rgba(255,196,110,.55)'); r.addColorStop(1, 'rgba(255,180,90,0)');
  g.fillStyle = r; g.fillRect(0, 0, w, w);
});
const beamTex = canvasTex(8, 128, (g, w, h) => {
  const r = g.createLinearGradient(0, 0, 0, h);
  r.addColorStop(0, 'rgba(255,220,150,.9)'); r.addColorStop(.7, 'rgba(255,220,150,.3)'); r.addColorStop(1, 'rgba(255,220,150,0)');
  g.fillStyle = r; g.fillRect(0, 0, w, h);
});
const lightMat = o => new THREE.MeshBasicMaterial(Object.assign({ transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }, o));
const glowMat = new THREE.SpriteMaterial({ map: lampGlowTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
const poolMat = lightMat({ map: poolTex, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
const beamMat = lightMat({ map: beamTex, side: THREE.DoubleSide });
const poolGeo = new THREE.PlaneGeometry(1, 1); poolGeo.rotateX(-Math.PI / 2);
const beamGeo = new THREE.ConeGeometry(1.35, 2.7, 20, 1, true);
function makeLamp(){
  const g = new THREE.Group(), m = toon(0x24483a), m2 = toon(0x1c3a2e);
  g.add(mesh(G.cyl(.2, .26, .32, 10), m2, { p: [0, .16, 0], out: 1.06 }));
  g.add(mesh(G.cyl(.065, .1, 2.3, 10), m, { p: [0, 1.45, 0], out: 1.08 }));
  g.add(mesh(G.cyl(.13, .09, .12, 10), m2, { p: [0, .55, 0] }));
  g.add(mesh(G.cyl(.09, .14, .1, 10), m2, { p: [0, 2.6, 0] }));
  for (const [x, z] of [[-.13, -.13], [.13, -.13], [-.13, .13], [.13, .13]]) g.add(mesh(G.box(.03, .38, .03), m2, { p: [x, 2.84, z] }));
  const cap = new THREE.ConeGeometry(.27, .26, 4); cap.rotateY(Math.PI / 4);
  g.add(mesh(cap, m, { p: [0, 3.16, 0], out: 1.06 }));
  g.add(mesh(G.sph(.05, 8, 6), m2, { p: [0, 3.32, 0] }));
  const glass = mesh(G.box(.24, .34, .24), lampMat, { p: [0, 2.84, 0], shadow: false }); glass.userData.keep = true; g.add(glass);
  const glow = new THREE.Sprite(glowMat); glow.position.set(0, 2.84, 0); glow.scale.setScalar(1.7); glow.renderOrder = 5; g.add(glow);
  const beam = new THREE.Mesh(beamGeo, beamMat); beam.position.set(0, 1.55, 0); beam.renderOrder = 4; g.add(beam);
  // Lichtfleck: reicht vom Fuß der Laterne über den Zaun bis auf den Weg
  const pool = new THREE.Mesh(poolGeo, poolMat); pool.position.set(0, 0.075, 1.7); pool.scale.set(5.6, 1, 5.2); pool.renderOrder = 3; g.add(pool);
  g.traverse(o => { if (o === glow || o === beam || o === pool) o.castShadow = false; });
  return bake(g);
}
const decos = [];
// 5 Laternen gleichmäßig verteilt, dazwischen 2 Bänke
for (let i = 0; i < 5; i++) { const g = makeLamp(), d = { g, x: XMIN + 3 + i * (SPAN / 5) }; g.position.set(d.x, 0, -2.45); scene.add(g); decos.push(d); }
for (let i = 0; i < 2; i++) { const g = makeBench(), d = { g, x: XMIN + 9.4 + i * (SPAN / 2) }; g.position.set(d.x, 0, -3.1); scene.add(g); decos.push(d); }
// Kulissen aus dem Park-Bild
const WATER = toon(0x4fb6e6), STONE = toon(0xa7a29a), STONE_D = toon(0x8c877f);
function makePond(){
  const g = new THREE.Group();
  g.add(mesh(G.cyl(3.4, 3.4, .06, 28), WATER, { p: [0, .03, 0], s: [1, 1, .55], shadow: false }));
  for (let i = 0; i < 26; i++) { const a = i / 26 * 6.283; g.add(mesh(stoneGeo, i % 2 ? STONE : STONE_D, { p: [Math.cos(a) * 3.45, .06, Math.sin(a) * 3.45 * .55], s: [rnd(1, 1.5), .5, 1], shadow: false })); }
  g.add(mesh(G.cyl(.55, .7, .3, 14), STONE, { p: [0, .15, 0], out: 1.05 }));
  g.add(mesh(G.cyl(.08, .12, .7, 8), STONE, { p: [0, .5, 0] }));
  g.add(mesh(G.cyl(.4, .25, .12, 14), STONE, { p: [0, .86, 0], out: 1.05 }));
  const spray = new THREE.MeshBasicMaterial({ color: 0xd8f4ff, transparent: true, opacity: .55, depthWrite: false });
  const jet = new THREE.Mesh(new THREE.ConeGeometry(.12, 1.1, 8, 1, true), spray); jet.position.set(0, 1.45, 0); jet.rotation.x = Math.PI; g.add(jet);
  const fall = new THREE.Mesh(new THREE.CylinderGeometry(.45, .75, .8, 14, 1, true), spray); fall.position.set(0, .55, 0); g.add(fall);
  return bake(g, false);
}
function makeBridge(){
  const g = new THREE.Group();
  // Bach quer durch die Wiese
  g.add(mesh(G.box(2.2, .05, 12), WATER, { p: [0, .025, 0], shadow: false }));
  for (const x of [-1.15, 1.15]) for (let i = 0; i < 14; i++) g.add(mesh(stoneGeo, i % 2 ? STONE : STONE_D, { p: [x, .05, -6 + i * .9 + rnd(-.2, .2)], s: [1.2, .5, rnd(1, 1.5)], shadow: false }));
  // Steinbogen
  const arc = new THREE.TorusGeometry(1.5, .32, 6, 18, Math.PI); arc.scale(1, .55, 1);
  g.add(mesh(arc, STONE, { s: [1, 1, 3.6], out: 1.03 }));
  for (const z of [-.6, .6]) g.add(mesh(G.box(3.4, .22, .12), STONE_D, { p: [0, .98, z], out: 1.05 }));
  return bake(g, false);
}
function makeGazebo(){
  const g = new THREE.Group(), w = toon(0xf1e6d0), roof = toon(0xb0613a);
  g.add(mesh(G.cyl(1.5, 1.6, .25, 8), toon(0xc9bba3), { p: [0, .12, 0], out: 1.04 }));
  for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283 + .39; g.add(mesh(G.cyl(.07, .07, 1.7, 6), w, { p: [Math.cos(a) * 1.3, 1.1, Math.sin(a) * 1.3], out: 1.1 })); }
  g.add(mesh(G.cyl(1.55, 1.55, .14, 8), w, { p: [0, 1.98, 0], out: 1.04 }));
  g.add(mesh(new THREE.ConeGeometry(1.85, 1.0, 8), roof, { p: [0, 2.55, 0], out: 1.04 }));
  g.add(mesh(G.sph(.12, 8, 6), w, { p: [0, 3.1, 0] }));
  return bake(g, false);
}
function makeLogs(){
  const g = new THREE.Group(), bark = toon(0x8a5a32), cut = toon(0xd9b27a);
  for (const [x, z, ry, l] of [[0, 0, .2, 1.4], [1.1, .5, -.4, 1.0]]) {
    g.add(mesh(G.cyl(.24, .24, l, 12), bark, { p: [x, .24, z], r: [Math.PI / 2, ry, 0], out: 1.05 }));
  }
  return bake(g);
}
function makeHoops(){
  const g = new THREE.Group(), post = toon(0x3a5fb0);
  [0xe23b3b, 0xf2c230, 0x3a8ce6, 0x48b04a].forEach((c, i) => {
    g.add(mesh(new THREE.TorusGeometry(.42, .05, 8, 22), toon(c), { p: [i * 1.05, .78, 0], out: 1.08 }));
    for (const x of [-.47, .47]) g.add(mesh(G.cyl(.035, .035, .8, 6), post, { p: [i * 1.05 + x, .4, 0] }));
  });
  return bake(g);
}
function makeSign(){
  const g = new THREE.Group(), w = toon(0x9b6a3d);
  g.add(mesh(G.box(.12, 1.4, .12), w, { p: [0, .7, 0], out: 1.08 }));
  g.add(mesh(G.box(1.0, .4, .06), toon(0xb07c48), { p: [.25, 1.15, .07], r: [0, 0, .04], out: 1.06 }));
  g.add(mesh(G.box(.7, .05, .02), toon(0x6e4a2a), { p: [.25, 1.18, .11] }));
  g.add(mesh(G.box(.5, .05, .02), toon(0x6e4a2a), { p: [.2, 1.08, .11] }));
  return bake(g);
}
function makeRoses(){
  const g = new THREE.Group();
  [[0, .42, 0, .55], [.5, .34, .1, .45], [-.48, .36, -.05, .46]].forEach(([x, y, z, r]) => g.add(mesh(G.sph(r, 12, 9), toon(0x3f7d2a), { p: [x, y, z], out: 1.06, outMat: OUT_G })));
  const fc = [0xd8233a, 0xc77dd8, 0xff8fb6][Math.floor(Math.random() * 3)];
  for (let i = 0; i < 14; i++) { const a = rnd(0, 6.28), b = rnd(.1, 1.3); g.add(mesh(G.sph(.08, 7, 5), toon(fc), { p: [Math.cos(a) * .6, .3 + Math.sin(b) * .4, Math.sin(a) * .35 + .22], shadow: false })); }
  return bake(g);
}
// Kulissen laufen mit dem Weg mit; jede hat ihren festen Abstand zum Weg
const props = [];
function addProp(g, x, z, ry = 0){ g.position.set(x, 0, z); g.rotation.y = ry; scene.add(g); props.push({ g, x }); }
addProp(makeBridge(), XMIN + 6, -15, 0);
addProp(makePond(), XMIN + 27, -17);
addProp(makeGazebo(), XMIN + 47, -19, .3);
addProp(makeLogs(), XMIN + 15, -4.3, .1);
addProp(makeHoops(), XMIN + 36, -4.6, -.08);
addProp(makeSign(), XMIN + 22.5, -2.6, -.15);
addProp(makeSign(), XMIN + 56, -2.6, .1);
addProp(makeRoses(), XMIN + 12, -3.4);
addProp(makeRoses(), XMIN + 30, -3.3);
addProp(makeRoses(), XMIN + 52, -3.5);
// Stadt-Silhouette ganz hinten
{
  const g = new THREE.Group(), cols = [0x8aa6c8, 0x9bb4d2, 0x7f9cc0];
  let x = -70;
  while (x < 110) {
    const w = rnd(3, 7), h = rnd(5, 17);
    g.add(mesh(G.box(w, h, 3), toon(cols[Math.floor(Math.random() * 3)]), { p: [x, h / 2 - 1, rnd(-2, 2)], shadow: false }));
    x += w + (Math.random() < .25 ? rnd(8, 20) : rnd(0, 1.5));
  }
  var skyline = bake(g, false); skyline.position.set(0, 0, -78); scene.add(skyline);
}
// Jahreszeiten-Deko hinter dem Zaun: Sommer Strand, Herbst Kürbisse und Laubhaufen, Winter Schneemänner
const SAND = toon(0xf0d79a), SAND_D = toon(0xe2c27a);
function makeStrandkorb(){
  const g = new THREE.Group(), wick = toon(0xe8d6a8), stripe = [toon(0x2f7fd8), toon(0xffffff)];
  g.add(mesh(G.box(1.3, .55, .8), wick, { p: [0, .3, 0], out: 1.04 }));
  g.add(mesh(G.box(1.36, .1, .86), toon(0x2f7fd8), { p: [0, .6, 0] }));
  g.add(mesh(G.box(1.3, 1.1, .12), wick, { p: [0, 1.1, -.36], out: 1.04 }));
  for (const x of [-.63, .63]) g.add(mesh(G.box(.1, .9, .7), wick, { p: [x, 1.05, -.05], out: 1.05 }));
  // gestreiftes Dach (halber Zylinder, blau-weiß)
  for (let i = 0; i < 6; i++) {
    const seg = new THREE.CylinderGeometry(.68, .68, .22, 14, 1, true, 0, Math.PI); seg.rotateZ(Math.PI / 2);
    g.add(mesh(seg, stripe[i % 2], { p: [-.55 + i * .22, 1.6, -.05], s: [1, .62, 1] }));
  }
  g.add(mesh(G.box(1.1, .1, .5), toon(0xffffff), { p: [0, .66, .05] }));
  return bake(g);
}
function makeParasol(col){
  const g = new THREE.Group();
  g.add(mesh(G.cyl(.04, .04, 2.0, 6), toon(0xffffff), { p: [0, 1.0, 0], r: [0, 0, .08] }));
  const c = [toon(col), toon(0xffffff)];
  for (let i = 0; i < 8; i++) g.add(mesh(new THREE.ConeGeometry(1.1, .45, 8, 1, true, i * Math.PI / 4, Math.PI / 4), c[i % 2], { p: [.08, 2.05, 0] }));
  return bake(g, false);
}
function makeBeach(){
  const g = new THREE.Group();
  const sand = new THREE.Mesh(new THREE.CircleGeometry(3.6, 32), new THREE.MeshLambertMaterial({ color: 0xf0d79a }));
  sand.rotation.x = -Math.PI / 2; sand.scale.set(1.6, .8, 1); sand.position.y = .03; sand.receiveShadow = true; g.add(sand);
  for (let i = 0; i < 18; i++) g.add(mesh(G.sph(.12, 6, 4), SAND_D, { p: [rnd(-4.5, 4.5), .04, rnd(-2, 2)], s: [rnd(1, 2.5), .25, 1], shadow: false }));
  const k1 = makeStrandkorb(); k1.position.set(-1.6, 0, -.4); k1.rotation.y = .25; g.add(k1);
  const k2 = makeStrandkorb(); k2.position.set(1.4, 0, -.9); k2.rotation.y = -.2; g.add(k2);
  const p1 = makeParasol(0xe84a3a); p1.position.set(3.4, 0, .2); g.add(p1);
  const p2 = makeParasol(0xffb020); p2.position.set(-3.6, 0, .4); g.add(p2);
  g.add(mesh(G.box(1.0, .02, .5), toon(0xff6fa8), { p: [3.2, .06, .9], r: [0, .2, 0], shadow: false }));
  const ball = new THREE.Group();
  [0xff4a4a, 0xffffff, 0x2f7fd8, 0xffe14d].forEach((c, i) => ball.add(mesh(new THREE.SphereGeometry(.22, 12, 8, i * Math.PI / 2, Math.PI / 2), toon(c))));
  ball.position.set(.2, .22, 1.0); g.add(ball);
  return g;
}
function makePumpkins(){
  const g = new THREE.Group(), O = toon(0xf08a1e), O2 = toon(0xd96f12);
  [[0, 0, .42], [.65, .2, .3], [-.55, -.1, .34]].forEach(([x, z, r]) => {
    for (let i = 0; i < 6; i++) { const a = i / 6 * 6.283; g.add(mesh(G.sph(r * .62, 10, 8), i % 2 ? O : O2, { p: [x + Math.cos(a) * r * .38, r * .62, z + Math.sin(a) * r * .38], s: [.8, 1, .8], out: 1.05 })); }
    g.add(mesh(G.cyl(.04, .06, .2, 6), toon(0x5a7a2a), { p: [x, r * 1.25, z], r: [.2, 0, .2] }));
  });
  return bake(g);
}
function makeLeafPile(){
  const g = new THREE.Group(), cols = [0xd9782a, 0xe8a23a, 0xb8541e, 0xc99a3a];
  for (let i = 0; i < 26; i++) g.add(mesh(G.sph(rnd(.18, .32), 7, 5), toon(cols[i % 4]), { p: [rnd(-.8, .8), rnd(.05, .35), rnd(-.5, .5)], s: [1, .45, 1], shadow: false }));
  return bake(g, false);
}
function makeSnowman(){
  const g = new THREE.Group(), Wh = toon(0xf4f8ff), K = toon(0x1e1e24);
  g.add(mesh(G.sph(.5, 16, 12), Wh, { p: [0, .45, 0], out: 1.04 }));
  g.add(mesh(G.sph(.36, 16, 12), Wh, { p: [0, 1.12, 0], out: 1.04 }));
  g.add(mesh(G.sph(.26, 16, 12), Wh, { p: [0, 1.62, 0], out: 1.04 }));
  g.add(mesh(new THREE.ConeGeometry(.05, .3, 8), toon(0xff7a1a), { p: [0, 1.62, .34], r: [Math.PI / 2, 0, 0] }));
  for (const x of [-.09, .09]) g.add(mesh(G.sph(.035, 6, 4), K, { p: [x, 1.7, .23] }));
  for (const y of [1.0, 1.15, 1.3]) g.add(mesh(G.sph(.04, 6, 4), K, { p: [0, y, .35] }));
  g.add(mesh(G.cyl(.2, .2, .28, 12), K, { p: [0, 1.95, 0], out: 1.05 }));
  g.add(mesh(G.cyl(.3, .3, .04, 12), K, { p: [0, 1.82, 0] }));
  g.add(mesh(G.cyl(.28, .3, .1, 12), toon(0xd8233a), { p: [0, 1.4, 0] }));
  for (const sgn of [-1, 1]) g.add(mesh(G.cyl(.025, .03, .7, 5), toon(0x6e4a2a), { p: [sgn * .55, 1.25, 0], r: [0, 0, sgn * -1.0] }));
  return bake(g);
}
const seasonProps = [];   // { g, x, season }  0 Frühling, 1 Sommer, 2 Herbst, 3 Winter
function addSeason(season, g, x, z, ry = 0){ g.position.set(x, 0, z); g.rotation.y = ry; g.visible = false; scene.add(g); seasonProps.push({ g, x, season }); }
addSeason(1, makeBeach(), XMIN + 12, -5.4); addSeason(1, makeBeach(), XMIN + 44, -5.6, .1);
addSeason(2, makePumpkins(), XMIN + 8, -3.3, .2); addSeason(2, makeLeafPile(), XMIN + 19, -3.4); addSeason(2, makePumpkins(), XMIN + 33, -3.2, -.3); addSeason(2, makeLeafPile(), XMIN + 47, -3.5); addSeason(2, makeLeafPile(), XMIN + 58, -3.0);
addSeason(3, makeSnowman(), XMIN + 10, -3.6, .3); addSeason(3, makeSnowman(), XMIN + 31, -3.8, -.2); addSeason(3, makeSnowman(), XMIN + 52, -3.5, .1);
// Herbstlaub auf Weg und Wiese
const groundLeaves = instRow(new THREE.CircleGeometry(.1, 6), toon(0xffffff), 140, SPAN / 140, (i, x) => ({ x: x + rnd(0, .45), y: .06, z: i % 3 ? rnd(-1.3, 1.3) : rnd(1.5, 3), rx: -Math.PI / 2, ry: 0, sx: rnd(.8, 1.4), sy: rnd(.5, .8), sz: 1 }));
for (let i = 0; i < 140; i++) groundLeaves.setColorAt(i, new THREE.Color([0xd9782a, 0xe8a23a, 0xb8541e, 0xc99a3a, 0x9a5a2a][i % 5]));
groundLeaves.visible = false;

// Hügel
const hills = [];
for (let i = 0; i < 7; i++) {
  const h = mesh(G.sph(1, 20, 12), toon([0x7cc457, 0x6ab84a, 0x8fd065][i % 3]), { s: [rnd(16, 24), rnd(4, 7), 9], shadow: false });
  h.position.set(-40 + i * 26, -1, rnd(-48, -60)); scene.add(h); hills.push(h);
}
// Wolken
const clouds = [];
for (let i = 0; i < 7; i++) {
  const g = new THREE.Group();
  for (let k = 0; k < 5; k++) g.add(mesh(G.sph(rnd(1.1, 1.8), 12, 8), toon(0xffffff, 0x445566), { p: [k * 1.3 - 2.6, rnd(-.3, .5), rnd(-.5, .5)], shadow: false }));
  g.position.set(-30 + i * 17, rnd(11, 16), rnd(-38, -50)); scene.add(g); clouds.push(g);
}
// Tag & Nacht: Sonne und Mond wandern über den Himmel (Wechsel alle 1000 Punkte)
scene.add(camera); // Himmelskörper hängen an der Kamera, damit sie immer im Bild sind
const NIGHT = { top: new THREE.Color(0x0a1036), bot: new THREE.Color(0x2c3478) };
const SUNSET = { top: new THREE.Color(0x5a4bb0), bot: new THREE.Color(0xffa679) };
const sunTex = canvasTex(256, 256, (g, w) => {
  const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  r.addColorStop(0, 'rgba(255,252,225,1)'); r.addColorStop(.2, 'rgba(255,238,150,1)'); r.addColorStop(.27, 'rgba(255,214,95,.6)'); r.addColorStop(1, 'rgba(255,190,60,0)');
  g.fillStyle = r; g.fillRect(0, 0, w, w);
});
const moonTex = canvasTex(256, 256, (g, w) => {
  const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  r.addColorStop(.2, 'rgba(210,222,255,.55)'); r.addColorStop(1, 'rgba(160,180,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, w, w);
  g.fillStyle = '#f6f2dc'; g.beginPath(); g.arc(w / 2, w / 2, w * .19, 0, 6.28); g.fill();
  g.fillStyle = 'rgba(175,170,145,.55)';
  for (const [x, y, rr] of [[.45, .45, .04], [.56, .54, .03], [.49, .6, .024], [.58, .42, .02], [.42, .56, .016]]) { g.beginPath(); g.arc(x * w, y * w, rr * w, 0, 6.28); g.fill(); }
});
const sunSpr = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex, fog: false, depthWrite: false, transparent: true }));
const moonSpr = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTex, fog: false, depthWrite: false, transparent: true }));
camera.add(sunSpr, moonSpr);
const starGeo = new THREE.BufferGeometry();
{ const a = new Float32Array(260 * 3); for (let i = 0; i < 260; i++) { a[i * 3] = rnd(-1, 1); a[i * 3 + 1] = rnd(0.05, 1); a[i * 3 + 2] = 0; } starGeo.setAttribute('position', new THREE.BufferAttribute(a, 3)); }
const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
const stars = new THREE.Points(starGeo, starMat); stars.frustumCulled = false; camera.add(stars);
const cloudMat = toon(0xffffff, 0x445566);
const cyc = { blk: 0, dog: new THREE.Color(1, 1, 1) };
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const tmpC = new THREE.Color();
function setLampLight(k){
  lampMat.emissive.setHex(0x6b5a10).lerp(tmpC.setHex(0xffd27a), k);
  glowMat.opacity = k; poolMat.opacity = 0.85 * k; beamMat.opacity = 0.14 * k;
}
const W = { rain: 0, storm: 0, chaos: 0, lastNight: 0, flash: 0, next: 6, boltT: 0 };
const STORM_TOP = new THREE.Color(0x141826), STORM_BOT = new THREE.Color(0x2c3346);
// Jahreszeiten: Tag 1 Frühling, Tag 2 Sommer, Tag 3 Herbst, Tag 4 Winter, dann von vorn. Wechsel immer mitten in der Nacht.
const SEASONS = [
  { name: 'Frühling 🌸', leaf: [1, 1, 1], leaf2: [1, 1, 1], leafAmt: 0,   skyT: 0x2f86ea, skyB: 0xc4e8ff, sun: 1.0,  snow: 0, tint: [1, 1, 1],    flowers: 1, fall: .25, fallCols: [0x6fbf3f, 0xffb6d0, 0xc9e04a] },
  { name: 'Sommer ☀️',   leaf: [.26, .66, .12], leaf2: [.36, .78, .16], leafAmt: .22, skyT: 0x1d6fe6, skyB: 0xa6dcff, sun: 1.25, snow: 0, tint: [1, 1, .93],  flowers: 1, fall: .1,  fallCols: [0x6fbf3f, 0x8fd04a, 0x6fbf3f] },
  { name: 'Herbst 🍂',   leaf: [.9, .26, .05], leaf2: [1, .66, .08], leafAmt: .92, skyT: 0x4a82c4, skyB: 0xf0dcc0, sun: 0.95, snow: 0, tint: [1, .86, .62], flowers: 0, fall: 1,   fallCols: [0xd9782a, 0xe8a23a, 0xb8541e] },
  { name: 'Winter ❄️',   leaf: [1.05, 1.08, 1.15], leaf2: [1.1, 1.12, 1.18], leafAmt: .8, skyT: 0x7aa2d6, skyB: 0xe4edf7, sun: 0.85, snow: 1, tint: [.55, .58, .64], flowers: 0, fall: 0, fallCols: [0xffffff, 0xffffff, 0xffffff] }
];
const SEA = { cur: -1, snowAmt: 0, sun: 1, skyT: new THREE.Color(0x2f86ea), skyB: new THREE.Color(0xc4e8ff) };
const _ca = new THREE.Color(), _cb = new THREE.Color();
const lerpArr = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function applySeason(blk, night, u){
  const day = night ? (blk - 1) / 2 : blk / 2;
  const sa = ((day % 4) + 4) % 4, sb = night ? (sa + 1) % 4 : sa, t = night ? sm(0.38, 0.62, u) : 0;
  const A = SEASONS[sa], B = SEASONS[sb];
  const lc = lerpArr(A.leaf, B.leaf, t), la = A.leafAmt + (B.leafAmt - A.leafAmt) * t;
  const lc2 = lerpArr(A.leaf2, B.leaf2, t);
  SEASON_U.uLeafCol.value.setRGB(lc[0], lc[1], lc[2]); SEASON_U.uLeafCol2.value.setRGB(lc2[0], lc2[1], lc2[2]); SEASON_U.uLeafAmt.value = la;
  leafOut.color.setRGB(1, 1, 1).lerp(_ca.setRGB(lc[0] * .75, lc[1] * .75, lc[2] * .75), la * .7);
  const snow = A.snow + (B.snow - A.snow) * t, tint = lerpArr(A.tint, B.tint, t);
  ground.material.color.setRGB(tint[0], tint[1], tint[2]); ground.material.emissive.setRGB(.6, .64, .7).multiplyScalar(snow * .62);
  path.material.color.setRGB(1 - .25 * snow, 1 - .22 * snow, 1 - .18 * snow); path.material.emissive.setRGB(.55, .58, .64).multiplyScalar(snow * .4);
  SEA.snowAmt = snow; SEA.sun = A.sun + (B.sun - A.sun) * t;
  SEA.skyT.setHex(A.skyT).lerp(_cb.setHex(B.skyT), t); SEA.skyB.setHex(A.skyB).lerp(_cb.setHex(B.skyB), t);
  const cur = t < .5 ? sa : sb;
  if (cur !== SEA.cur) {
    SEA.cur = cur; const C = SEASONS[cur];
    for (const d of seasonProps) d.g.visible = d.season === cur;
    groundLeaves.visible = cur === 2; flowers.visible = !!C.flowers;
    tufts.visible = cur !== 3; daisies.visible = hearts.visible = cur < 2; clover.visible = cur !== 3;
    for (const f of FRUIT_MESHES) f.visible = cur === 1 || cur === 2;
    leaves.forEach((l, i) => { l.visible = i < Math.round(leaves.length * C.fall); l.material.color.setHex(C.fallCols[i % 3]); });
  }
  return cur;
}
function updateCycle(){
  const blk = Math.floor(S.score / 1000), night = blk % 2 === 1;
  const u = 0.06 + 0.88 * ((S.score % 1000) / 1000);   // Fortschritt im aktuellen 1000er-Block: links → rechts
  const season = applySeason(blk, night, u);
  if (blk !== cyc.blk) { if (S.mode === 'play' && blk > cyc.blk) showPop(night ? 'Gute Nacht! 🌙' : 'Guten Morgen! ' + SEASONS[season].name); cyc.blk = blk; }
  const h = Math.sin(Math.PI * u);                      // Höhe am Himmel
  const lit = sm(0.2, 0.62, h);                         // 0 = Dämmerung, 1 = voller Tag / volle Nacht
  // Position von Sonne/Mond im Bild
  const D = 150, halfH = D * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), halfW = halfH * camera.aspect;
  const body = night ? moonSpr : sunSpr, other = night ? sunSpr : moonSpr;
  body.visible = true; other.visible = false;
  body.position.set((u * 2 - 1) * halfW * 0.88, halfH * (0.28 + 0.52 * h), -D);
  body.scale.setScalar(halfH * (night ? 0.4 : 0.55));
  body.material.opacity = sm(0.15, 0.35, h);
  stars.position.set(0, 0, -D * 1.05); stars.scale.set(halfW * 1.05, halfH, 1);
  starMat.opacity = night ? 0.25 + 0.75 * lit : 0;
  // Wetter: 1. Nacht ruhig, 2. Nacht leichter Regen, ab der 3. Nacht Sturm mit Blitzen
  const nightNo = night ? (blk + 1) / 2 : 0, ramp = sm(0.06, 0.2, u) * (1 - sm(0.84, 0.94, u));
  W.rain = nightNo >= 3 ? ramp : nightNo === 2 ? 0.45 * ramp : 0;
  W.storm = nightNo >= 3 ? ramp : 0;
  // jede weitere Sturmnacht wird heftiger: 3. Nacht = 0, ab der 7. Nacht volles Chaos
  W.chaos = nightNo >= 3 ? Math.min(1, (nightNo - 3) / 4) * ramp : 0;
  if (nightNo !== W.lastNight) { if (S.mode === 'play' && nightNo === 2) setTimeout(() => showPop('Es fängt an zu regnen … 🌧️'), 2200); if (S.mode === 'play' && nightNo === 3) setTimeout(() => showPop('Ein Sturm zieht auf! ⛈️'), 2200); if (S.mode === 'play' && nightNo > 3) setTimeout(() => showPop(nightNo >= 7 ? 'Unwetter! Halt dich fest! 🌪️' : 'Der Sturm wird stärker! ⛈️'), 2200); W.lastNight = nightNo; }
  // Himmel & Licht
  SKY.top.copy(SEA.skyT); SKY.bot.copy(SEA.skyB);
  const tgt = night ? NIGHT : SKY;
  skyMat.uniforms.top.value.copy(SUNSET.top).lerp(tgt.top, lit).lerp(STORM_TOP, Math.min(1, 0.55 * W.storm + 0.2 * W.rain + 0.3 * W.chaos));
  skyMat.uniforms.bot.value.copy(SUNSET.bot).lerp(tgt.bot, lit).lerp(STORM_BOT, 0.5 * W.storm + 0.25 * W.rain);
  scene.fog.color.copy(skyMat.uniforms.bot.value);
  // Nebel: Regen nimmt Sicht, jede weitere Sturmnacht noch mehr (bleibt aber spielbar)
  scene.fog.near = 34 - 16 * W.rain - 10 * W.chaos; scene.fog.far = 120 - 62 * W.rain - 30 * W.chaos;
  starMat.opacity *= 1 - 0.92 * Math.min(1, W.rain * 1.6);
  body.material.opacity *= 1 - 0.75 * Math.min(1, W.rain * 1.6);
  sun.position.set(-10 + 20 * u, 6 + 9 * h, 10);
  if (night) {
    sun.color.setHex(0xffb070).lerp(tmpC.setHex(0x8ea4ff), lit); sun.intensity = 1.3 - 0.6 * lit;
    hemi.color.setHex(0xe2f4ff).lerp(tmpC.setHex(0x6b7ad0), lit); hemi.intensity = 1.0 - 0.42 * lit;
    cloudMat.color.setHex(0xffd2c4).lerp(tmpC.setHex(0x6f76ad), lit).lerp(tmpC.setHex(0x3a3f55), W.storm * 0.8);
    hemi.intensity *= 1 - 0.22 * W.rain - 0.12 * W.chaos;
    setLampLight(1);
    cyc.dog.setRGB(1, 0.9, 0.82).lerp(tmpC.setRGB(0.74, 0.8, 1.0), lit);
  } else {
    sun.color.setHex(0xffb070).lerp(tmpC.setHex(0xfff0d2), lit); sun.intensity = (1.4 + 1.1 * lit) * SEA.sun;
    hemi.color.setHex(0xe2f4ff); hemi.intensity = 1.0 + 0.35 * lit;
    cloudMat.color.setHex(0xffd2c4).lerp(tmpC.setHex(0xffffff), lit);
    // Laternen gehen schon in der Abenddämmerung an (Ende des Tages) und morgens erst langsam aus
    const dusk = sm(0.66, 0.86, u), dawn = blk > 0 ? 1 - sm(0.12, 0.34, u) : 0;
    setLampLight(Math.max(dusk, dawn));
    cyc.dog.setRGB(1, 0.9, 0.82).lerp(tmpC.setRGB(1, 1, 1), lit);
  }
}

// Regen: viele kurze Striche, die mit der Kamera mitwandern
const RAIN_N = 2000;
const rainPos = new Float32Array(RAIN_N * 6), rainSeed = new Float32Array(RAIN_N * 3);
for (let i = 0; i < RAIN_N; i++) { rainSeed[i * 3] = Math.random() * 30 - 12; rainSeed[i * 3 + 1] = Math.random() * 10; rainSeed[i * 3 + 2] = Math.random() * 12 - 7; }
const rainGeo = new THREE.BufferGeometry(); rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rainMat = new THREE.LineBasicMaterial({ color: 0xbcd0ff, transparent: true, opacity: 0, depthWrite: false, fog: false });
const rain = new THREE.LineSegments(rainGeo, rainMat); rain.frustumCulled = false; rain.visible = false; scene.add(rain);
// Blitz: gezackte Linie am Himmel
const boltMat = new THREE.LineBasicMaterial({ color: 0xf2f6ff, transparent: true, opacity: 0, fog: false });
const bolt = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]), boltMat); bolt.frustumCulled = false; bolt.visible = false; scene.add(bolt);
const bolt2 = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]), boltMat); bolt2.frustumCulled = false; bolt2.visible = false; scene.add(bolt2);
function makeBolt(){
  // gezackter Blitz im sichtbaren Himmel über dem Wald, mit Seitenast
  const pts = [], pts2 = []; let x = camera.position.x + (Math.random() < .5 ? -1 : 1) * rnd(10, 17), y = 15; const z = rnd(-46, -36);
  while (y > 4) { pts.push(new THREE.Vector3(x, y, z)); pts2.push(new THREE.Vector3(x + 0.12, y, z)); x += rnd(-1.6, 1.6); y -= rnd(0.8, 2); }
  bolt.geometry.setFromPoints(pts);
  const k = Math.floor(pts.length / 2), br = [pts[k].clone()]; let bx = pts[k].x, by = pts[k].y;
  for (let i = 0; i < 4; i++) { bx += rnd(0.6, 1.6) * (Math.random() < .5 ? -1 : 1); by -= rnd(0.7, 1.4); br.push(new THREE.Vector3(bx, by, z)); }
  bolt2.geometry.setFromPoints(pts2.concat([pts2[pts2.length - 1]]).slice(0, pts2.length).concat([]));
  bolt2.geometry.setFromPoints(br.length > 1 ? br : pts2);
}
// Regen-Rauschen und Donner (zählen zu den Soundeffekten)
let rainSnd = null;
function noiseBuf(sec){ const c = audioCtx(), b = c.createBuffer(1, c.sampleRate * sec, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; }
function rainSound(level){
  if (!actx || (!rainSnd && level < 0.01)) return;
  try {
    if (!rainSnd) {
      const src = actx.createBufferSource(); src.buffer = noiseBuf(2); src.loop = true;
      const f = actx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 0.6;
      const g = actx.createGain(); g.gain.value = 0; src.connect(f).connect(g).connect(actx.destination); src.start();
      rainSnd = { src, g };
    }
    rainSnd.g.gain.setTargetAtTime(level, actx.currentTime, 0.4);
  } catch (e) {}
}
function thunder(){
  if (muted || !actx) return;
  try {
    const src = actx.createBufferSource(); src.buffer = noiseBuf(3);
    const f = actx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 180;
    const g = actx.createGain(), t = actx.currentTime;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 2.8);
    src.connect(f).connect(g).connect(actx.destination); src.start(t); src.stop(t + 3);
  } catch (e) {}
}
function weatherStep(dt){
  const snowing = W.rain < 0.02 && SEA.snowAmt > 0.3;
  const amt = snowing ? 0.5 * SEA.snowAmt : W.rain * (0.7 + 0.3 * W.chaos), n = Math.floor(RAIN_N * amt * (gfxLow ? 0.5 : 1));
  rain.visible = n > 0;
  if (n > 0) {
    const cx = camera.position.x, vy = snowing ? 1.4 : 17 + 6 * W.storm + 5 * W.chaos, vx = snowing ? -0.8 : -(2 + 7 * W.storm + 8 * W.chaos), len = snowing ? 0.07 : 0.32 + 0.3 * W.storm + 0.2 * W.chaos;
    const lx = vx / vy * len;
    for (let i = 0; i < n; i++) {
      let y = rainSeed[i * 3 + 1] - vy * dt; let x = rainSeed[i * 3] + (vx + (snowing ? Math.sin(performance.now() * .001 + i) * .6 : 0) + S.speed * (S.mode === 'play' ? -0.15 : 0)) * dt;
      if (y < 0) { y += 10; x = Math.random() * 30 - 12; }
      if (x < -14) x += 30;
      rainSeed[i * 3] = x; rainSeed[i * 3 + 1] = y;
      const o = i * 6, wx = cx + x, z = rainSeed[i * 3 + 2];
      rainPos[o] = wx; rainPos[o + 1] = y; rainPos[o + 2] = z;
      rainPos[o + 3] = wx - lx; rainPos[o + 4] = y + len; rainPos[o + 5] = z;
    }
    rainGeo.setDrawRange(0, n * 2); rainGeo.attributes.position.needsUpdate = true;
    rainMat.opacity = snowing ? 0.9 : 0.28 + 0.27 * W.storm; rainMat.color.setHex(snowing ? 0xffffff : 0xbcd0ff);
  }
  rainSound(S.mode === 'play' && !muted && !snowing ? 0.035 * amt + 0.03 * W.storm : 0);
  // Blitze nur im Sturm
  if (W.storm > 0.4 && S.mode === 'play') {
    W.next -= dt;
    if (W.next <= 0) {
      W.next = rnd(4, 9) / (1 + 1.6 * W.chaos); W.flash = 1; W.boltT = 0.22; makeBolt();
      setTimeout(thunder, rnd(350, 1400));
      if (Math.random() < 0.4 * W.chaos) setTimeout(() => { W.flash = 1; W.boltT = 0.18; makeBolt(); }, rnd(250, 500));
    }
  }
  W.flash = Math.max(0, W.flash - dt * 3.2);
  W.boltT = Math.max(0, W.boltT - dt);
  const fl = W.flash > 0 ? W.flash * (0.6 + 0.4 * Math.abs(Math.sin(W.flash * 40))) : 0;
  boltMat.opacity = 1; bolt.visible = bolt2.visible = W.boltT > 0;
  if (fl > 0) {
    hemi.intensity += 3.0 * fl; sun.intensity += 1.5 * fl;
    skyMat.uniforms.top.value.lerp(tmpC.setHex(0xb8c4ff), 0.6 * fl); skyMat.uniforms.bot.value.lerp(tmpC.setHex(0xdfe6ff), 0.6 * fl);
  }

}

// Schmetterlinge
const butterflies = [];
for (let i = 0; i < 3; i++) {
  const g = new THREE.Group(), c = toon([0xff9d3a, 0xffd23f, 0x7ec8ff][i]);
  const wl = mesh(G.box(.16, .01, .12), c, { p: [0, 0, .07], shadow: false }), wr = mesh(G.box(.16, .01, .12), c, { p: [0, 0, -.07], shadow: false });
  g.add(wl, wr, mesh(G.cap(.015, .1), toon(0x2a1c12), { r: [0, 0, Math.PI / 2], shadow: false }));
  g.userData = { wl, wr, ph: rnd(0, 6), bx: rnd(0, 20), z: rnd(-1.8, -3.2), y: rnd(1, 2) };
  scene.add(g); butterflies.push(g);
}
// fallende Blätter
const leaves = [];
const leafGeo = new THREE.PlaneGeometry(0.16, 0.09);
for (let i = 0; i < 60; i++) {
  const l = new THREE.Mesh(leafGeo, new THREE.MeshLambertMaterial({ color: [0x6fbf3f, 0xe0902f, 0xc9b13a][i % 3], side: THREE.DoubleSide }));
  l.position.set(rnd(-6, 18), rnd(0, 6), rnd(-4, 2)); l.userData = { v: rnd(.4, .9), s: rnd(1, 3) }; scene.add(l); leaves.push(l);
}

/* ============================================================
   Slush – die gezeichnete Figur aus dem Titelbild
   (2D-Bild in der 3D-Welt, Beine/Schwanz/Kopf/Ohren werden weich gebogen)
   ============================================================ */
const DOGC = { gold: 0xffcf3a };
const dog = { root: new THREE.Group(), ph: 0, t: 0, deadT: 0, land: 0, wasGround: true, ready: false, a: { rear: 0, front: 0, tail: 0, head: 0, earL: 0, earR: 0 } };
scene.add(dog.root);
const DOG_H = 1.3, DOG_LEFT = -0.66, DOG_Z = 0.35;
// runder Schatten am Boden
const blob = new THREE.Mesh(new THREE.CircleGeometry(0.5, 32), new THREE.MeshBasicMaterial({ color: 0x1d2a10, transparent: true, opacity: 0.3, depthWrite: false }));
blob.rotation.x = -Math.PI / 2; blob.position.set(0.1, 0.035, DOG_Z * 0.6); scene.add(blob);
// Sternchen beim Zusammenstoß
dog.stars = new THREE.Group(); dog.stars.visible = false; dog.root.add(dog.stars);
for (let i = 0; i < 3; i++) dog.stars.add(mesh(new THREE.OctahedronGeometry(0.07), toon(0xffe14d, 0x806000), { p: [Math.cos(i * 2.09) * .25, 0, Math.sin(i * 2.09) * .25], shadow: false }));
const dogMat = new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.06, side: THREE.DoubleSide });
let rig = null, dogGeo = null, dogBase = null;
Promise.all([
  fetch('slush-rig.json').then(r => r.json()),
  new THREE.TextureLoader().loadAsync('slush-dog.png')
]).then(([r, tex]) => {
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.generateMipmaps = true;
  dogMat.map = tex; dogMat.needsUpdate = true;
  rig = r;
  const w = DOG_H * r.img[0] / r.img[1];
  dogGeo = new THREE.PlaneGeometry(w, DOG_H, r.grid[0], r.grid[1]);
  dogGeo.translate(DOG_LEFT + w / 2, DOG_H / 2, 0);
  dogBase = Float32Array.from(dogGeo.attributes.position.array);
  const m = new THREE.Mesh(dogGeo, dogMat); m.position.z = DOG_Z; m.frustumCulled = false; m.renderOrder = 2;
  dog.root.add(m); dog.mesh = m;
  dog.piv = {};
  for (const [k, [u, v]] of Object.entries(r.pivots)) dog.piv[k] = [DOG_LEFT + u * w, DOG_H * (1 - v)];
  dog.stars.position.set(dog.piv.head[0] + 0.05, DOG_H + 0.12, DOG_Z);
  dog.ready = true;
}).catch(() => {});

// Gitter verbiegen: jedes Teil dreht sich um seinen Drehpunkt, gewichtet und weich auslaufend
function deformDog(){
  const pos = dogGeo.attributes.position.array, n = dogBase.length / 3, A = dog.a;
  const parts = [];
  for (const k in A) if (Math.abs(A[k]) > 1e-4) parts.push([Math.cos(A[k]), Math.sin(A[k]), dog.piv[k][0], dog.piv[k][1], rig.w[k]]);
  for (let i = 0; i < n; i++) {
    const x = dogBase[i * 3], y = dogBase[i * 3 + 1]; let dx = 0, dy = 0;
    for (let p = 0; p < parts.length; p++) {
      const q = parts[p], wi = q[4][i]; if (wi < 0.003) continue;
      const rx = x - q[2], ry = y - q[3];
      dx += wi * (rx * q[0] - ry * q[1] - rx); dy += wi * (rx * q[1] + ry * q[0] - ry);
    }
    pos[i * 3] = x + dx; pos[i * 3 + 1] = y + dy;
  }
  dogGeo.attributes.position.needsUpdate = true;
}

function animateDog(dt, pose, speed){
  dog.t += dt;
  const t = dog.t, k = Math.min(1, dt * 14);
  if (P.ground && !dog.wasGround) dog.land = 1;
  dog.wasGround = P.ground; dog.land = Math.max(0, dog.land - dt * 4.5);
  if (pose !== 'dead') dog.deadT = 0; else dog.deadT += dt;
  const T = { rear: 0, front: 0, tail: 0, head: 0, earL: 0, earR: 0 };
  let bob = 0, rot = 0, sy = 1, sx = 1, direct = false;
  if (pose === 'run' || pose === 'duck') {
    const duck = pose === 'duck';
    dog.ph += dt * (2.3 + speed * 0.07) * Math.PI * 2;
    const p = dog.ph, amp = duck ? 0.6 : 1;
    T.rear = 0.3 * amp * Math.sin(p); T.front = -0.32 * amp * Math.sin(p + 0.5);
    T.tail = 0.28 * Math.sin(t * 11); T.head = 0.045 * Math.sin(p * 2);
    T.earL = 0.13 * Math.sin(p * 2 + 1); T.earR = 0.1 * Math.sin(p * 2 + 1.4);
    bob = duck ? 0.015 * Math.abs(Math.sin(p)) : 0.055 * Math.abs(Math.sin(p));
    rot = 0.045 * Math.sin(p + 1.2);
    sy = 1 + 0.025 * Math.sin(p * 2); sx = 1 - 0.015 * Math.sin(p * 2);
    if (duck) { sy *= 0.58; sx *= 1.12; T.head = -0.12; T.earL = T.earR = -0.15; }
    direct = true;
  } else if (pose === 'jump') {
    const kv = Math.max(-1, Math.min(1, P.vy / 8.4)), up = (kv + 1) / 2;
    T.rear = -0.35 * up + 0.22 * (1 - up); T.front = 0.3 * up + 0.12 * (1 - up);
    T.tail = 0.3 * up + 0.1 * Math.sin(t * 10); T.earL = 0.25 * kv; T.earR = 0.2 * kv; T.head = 0.06 * kv;
    rot = kv * 0.16; sy = 1 + 0.06 * Math.abs(kv); sx = 1 - 0.03 * Math.abs(kv);
  } else if (pose === 'dead') {
    const d = dog.deadT;
    rot = 0.22 + Math.sin(d * 11) * 0.07 * Math.max(0, 1 - d * 0.8);
    T.tail = 0.15 * Math.sin(t * 3); T.head = 0.1 * Math.sin(d * 7) * Math.max(0, 1 - d * 0.6); T.earL = -0.2; T.earR = -0.15;
    sy = 0.96;
  } else { // idle
    T.tail = 0.3 * Math.sin(t * 8); T.head = 0.05 * Math.sin(t * 1.3); T.earL = 0.06 * Math.sin(t * 2.1); T.earR = 0.05 * Math.sin(t * 2.4 + 1);
    sy = 1 + 0.012 * Math.sin(t * 2.5);
  }
  for (const n in T) dog.a[n] = direct ? T[n] : dog.a[n] + (T[n] - dog.a[n]) * k;
  // Landung: kurz zusammenstauchen
  sy *= 1 - 0.13 * dog.land; sx *= 1 + 0.08 * dog.land;
  const sp = dog.stars; sp.visible = pose === 'dead'; if (sp.visible) sp.rotation.y += dt * 5;
  // Schatten
  const sh = Math.max(0.35, 1 - P.y * 0.18);
  blob.scale.set(1.45 * sh * (pose === 'duck' ? 1.12 : 1), 0.5 * sh, 1); blob.material.opacity = 0.3 * sh;
  if (!dog.ready) return;
  const m = dog.mesh;
  m.position.y = m.position.y + (bob - m.position.y) * Math.min(1, dt * 20);
  m.rotation.z = m.rotation.z + (rot - m.rotation.z) * k;
  m.scale.y = m.scale.y + (sy - m.scale.y) * Math.min(1, dt * 18);
  m.scale.x = m.scale.x + (sx - m.scale.x) * Math.min(1, dt * 18);
  deformDog();
  // abends leicht wärmer einfärben
  dogMat.color.copy(cyc.dog);
}

/* ============================================================
   Hindernisse & Knochen
   ============================================================ */
function makeObstacle(type){
  const g = new THREE.Group();
  let w, h, y0 = 0;
  if (type === 'hydrant') {
    const R = toon(0xd9302c), Rd = toon(0xa81f1d);
    g.add(mesh(G.cyl(.24, .26, .12), Rd, { p: [0, .06, 0], out: 1.06 }));
    g.add(mesh(G.cyl(.17, .19, .5), R, { p: [0, .37, 0], out: 1.06 }));
    g.add(mesh(G.cyl(.21, .21, .07), Rd, { p: [0, .62, 0], out: 1.06 }));
    g.add(mesh(G.sph(.17, 14, 10), R, { p: [0, .66, 0], s: [1, .85, 1], out: 1.06 }));
    g.add(mesh(G.cyl(.05, .05, .1), Rd, { p: [0, .83, 0] }));
    for (const z of [.2, -.2]) g.add(mesh(G.cyl(.07, .07, .12), Rd, { p: [0, .42, z], r: [Math.PI / 2, 0, 0], out: 1.1 }));
    g.add(mesh(G.cyl(.08, .08, .12), Rd, { p: [.2, .42, 0], r: [0, 0, Math.PI / 2], out: 1.1 }));
    w = .48; h = .86;
  } else if (type === 'bush') {
    const c = toon(0x3f9a2a);
    [[0, .34, 0, .4], [.32, .28, .05, .32], [-.32, .3, -.04, .33], [.05, .56, 0, .3]].forEach(([x, y, z, r]) => g.add(mesh(G.sph(r, 12, 9), c, { p: [x, y, z], out: 1.06, outMat: OUT_G })));
    for (let i = 0; i < 6; i++) g.add(mesh(flowerGeo, toon([0xff7aa8, 0xffe14d, 0xffffff][i % 3]), { p: [rnd(-.4, .4), rnd(.3, .7), .3], shadow: false }));
    w = 1.0; h = .78;
  } else if (type === 'log') {
    const bark = toon(0x7a4c27);
    // liegt QUER über dem Weg – Slush springt darüber wie über einen echten Baumstamm
    g.add(mesh(G.cyl(.32, .34, 1.6, 16), bark, { p: [0, .33, 0], r: [Math.PI / 2, 0, 0], out: 1.05 }));
    for (const z of [.81, -.81]) g.add(mesh(G.cyl(.28, .28, .02, 16), toon(0xe2b77a), { p: [0, .33, z], r: [Math.PI / 2, 0, 0] }));
    g.add(mesh(G.cyl(.06, .08, .3, 7), bark, { p: [.05, .62, -.3], r: [0, 0, .5], out: 1.08 }));
    g.add(mesh(G.sph(.09, 10, 6), toon(0xe84a3a), { p: [0, .66, .25], s: [1, .5, 1] }));
    g.add(mesh(G.cyl(.025, .03, .08), toon(0xfff3dc), { p: [0, .61, .25] }));
    w = .62; h = .66;
  } else if (type === 'bin') {
    const c = toon(0x3e8a5c), d = toon(0x2d6a45);
    g.add(mesh(G.cyl(.25, .21, .85, 16), c, { p: [0, .425, 0], out: 1.05 }));
    g.add(mesh(G.cyl(.28, .28, .07, 16), d, { p: [0, .88, 0], out: 1.06 }));
    for (let i = 0; i < 3; i++) g.add(mesh(G.cyl(.255, .235, .03, 16), d, { p: [0, .2 + i * .25, 0] }));
    w = .56; h = .92;
  } else if (type === 'fence') {
    // steht QUER über dem Weg – Slush springt darüber wie über einen echten Zaun
    for (const z of [-.75, 0, .75]) g.add(mesh(G.box(.14, .92, .14), WOOD_D, { p: [0, .46, z], out: 1.06 }));
    for (const y of [.36, .72]) g.add(mesh(G.box(.08, .12, 1.7), WOOD, { p: [.1, y, 0], out: 1.05 }));
    w = .34; h = .92;
  } else if (type === 'hurdle') {
    // Hunde-Agility-Hürde: rot-weiß gestreifte Stange zwischen zwei Pfosten
    const Wt = toon(0xffffff), Rd = toon(0xe23b3b), Bl = toon(0x3a6fd8);
    for (const z of [-.75, .75]) { g.add(mesh(G.box(.1, 1.0, .1), Bl, { p: [0, .5, z], out: 1.07 })); g.add(mesh(G.box(.3, .05, .3), Bl, { p: [0, .025, z], out: 1.06 })); }
    for (let i = 0; i < 6; i++) g.add(mesh(G.cyl(.045, .045, .25, 10), i % 2 ? Wt : Rd, { p: [0, .76, -.625 + i * .25], r: [Math.PI / 2, 0, 0], out: 1.12 }));
    w = .28; h = .8;
  } else if (type === 'cone') {
    const O = toon(0xff7a1a), Wt = toon(0xffffff);
    g.add(mesh(G.box(.5, .05, .5), O, { p: [0, .025, 0], out: 1.06 }));
    g.add(mesh(new THREE.ConeGeometry(.2, .7, 16), O, { p: [0, .4, 0], out: 1.05 }));
    g.add(mesh(G.cyl(.125, .145, .1, 16), Wt, { p: [0, .45, 0] }));
    w = .46; h = .74;
  } else if (type === 'planter') {
    // Blumenkasten quer über dem Weg
    g.add(mesh(G.box(.6, .5, 1.5), WOOD, { p: [0, .25, 0], out: 1.04 }));
    for (const y of [.12, .38]) g.add(mesh(G.box(.62, .03, 1.52), WOOD_D, { p: [0, y, 0] }));
    g.add(mesh(G.box(.5, .06, 1.4), toon(0x5a3a22), { p: [0, .5, 0] }));
    for (let i = 0; i < 9; i++) { const z = -.6 + i * .15; g.add(mesh(G.sph(.12, 8, 6), toon(0x3f9a2a), { p: [rnd(-.12, .12), .58, z], out: 1.08, outMat: OUT_G })); g.add(mesh(flowerGeo, toon([0xff7aa8, 0xffe14d, 0xffffff, 0xc58cff][i % 4]), { p: [rnd(-.15, .15), .7, z], s: 1.3, shadow: false })); }
    w = .66; h = .76;
  } else if (type.startsWith('bird')) {
    const B = toon(0x3d7fd8), Wh = toon(0xffffff);
    g.add(mesh(G.sph(.2, 14, 10), B, { s: [1.35, .9, .9], out: 1.06 }));
    g.add(mesh(G.sph(.14, 12, 8), Wh, { p: [.04, -.07, 0], s: [1.3, .7, .9] }));
    g.add(mesh(G.sph(.13, 12, 10), B, { p: [.25, .1, 0], out: 1.07 }));
    g.add(mesh(new THREE.ConeGeometry(.045, .13, 8), toon(0xffa22b), { p: [.39, .08, 0], r: [0, 0, -Math.PI / 2] }));
    for (const z of [.07, -.07]) g.add(mesh(G.sph(.022, 8, 6), new THREE.MeshBasicMaterial({ color: 0x111111 }), { p: [.32, .14, z * 1.3], shadow: false }));
    g.add(mesh(G.box(.18, .03, .14), B, { p: [-.3, .03, 0], r: [0, 0, .3] }));
    const wings = [];
    for (const s of [1, -1]) { const pv = new THREE.Group(); pv.position.set(0, .08, .1 * s); const wg = mesh(G.box(.26, .025, .36), B, { p: [0, 0, .18 * s], out: 1.08 }); pv.add(wg); g.add(pv); wings.push({ pv, s }); }
    g.userData.wings = wings;
    g.rotation.y = Math.PI; // fliegt auf Slush zu
    w = .7; h = .45;
    y0 = type === 'birdLow' ? 0.2 : type === 'birdMid' ? 0.8 : 1.65;
  }
  return { g, w, h, y0, type };
}
const obstacles = [], bones = [];
const boneGeoBar = G.cyl(.055, .055, .4, 10), boneGeoEnd = G.sph(.085, 12, 8);
const BONE = toon(DOGC.gold, 0x6b4a00);
function makeBone(){
  const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
  inner.add(mesh(boneGeoBar, BONE, { r: [0, 0, Math.PI / 2], out: 1.12 }));
  for (const x of [.21, -.21]) for (const y of [.06, -.06]) inner.add(mesh(boneGeoEnd, BONE, { p: [x, y, 0], out: 1.1 }));
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: .8 }));
  glow.scale.set(1.1, 1.1, 1); g.add(glow);
  inner.rotation.z = 0.5;
  return { g, inner, glow };
}
const bonePool = [];
function spawnBone(x, y){
  const b = bonePool.pop() || makeBone();
  b.x = x; b.y = y; b.t = rnd(0, 6); b.g.visible = true; b.g.position.set(x, y, 0);
  scene.add(b.g); bones.push(b); return b;
}
const obsPool = {};
function getObstacle(type){
  const pool = obsPool[type] || (obsPool[type] = []);
  const o = pool.pop() || makeObstacle(type);
  scene.add(o.g); return o;
}
function freeObstacle(o){ scene.remove(o.g); obsPool[o.type].push(o); }

// Staubwölkchen an den Pfoten
const dustMat = new THREE.MeshLambertMaterial({ color: 0xe2c79a, transparent: true, opacity: .5, depthWrite: false });
const dust = [];
for (let i = 0; i < 18; i++) { const d = new THREE.Mesh(G.sph(.09, 8, 6), dustMat.clone()); d.visible = false; d.userData.life = 0; scene.add(d); dust.push(d); }
let dustT = 0;
function puff(x, y, n = 1, power = 1){
  for (let k = 0; k < n; k++) {
    const d = dust.find(o => !o.visible); if (!d) return;
    d.visible = true; d.position.set(x + rnd(-.1, .1), y + .05, rnd(-.15, .15)); d.userData.life = 1; d.userData.v = rnd(.3, .8) * power; d.scale.setScalar(rnd(.35, .6));
  }
}

/* ============================================================
   Spiellogik
   ============================================================ */
const S = { mode: 'start', dist: 0, score: 0, bonus: 0, bones: 0, speed: 8, gap: 8, lastMile: 0, overAt: 0, dusk: 0, shake: 0, flash: 0 };
const P = { y: 0, vy: 0, ground: true, held: false, duck: false, dead: false };
renderer.domElement.addEventListener('webglcontextlost', e => {
  e.preventDefault(); $('glErr').style.display = 'grid';
  // kommt die Grafik nicht von selbst zurück, Seite neu laden (Einstellungen und Rekorde bleiben gespeichert)
  setTimeout(() => { if ($('glErr').style.display === 'grid') location.reload(); }, 2500);
});
renderer.domElement.addEventListener('webglcontextrestored', () => { $('glErr').style.display = 'none'; });
window.__S = S; window.__R = renderer; window.__P = P; window.__cam = camera; window.__dbg = { obstacles, bones, spawnBone, getObstacle, dog, W, bolt, sim: () => sim, rec: () => rec };

// Regel-Zustand der laufenden Runde + Aufzeichnung der Eingaben (für die Prüfung auf dem Server)
let sim = SIM.createSim(), simAcc = 0, lastRD = 0, inputQ = [], rec = [], pendingSeed = null, gameNo = 0;
const meshById = new Map();
function reset(){
  Object.assign(S, { dist: 0, score: 0, bonus: 0, bones: 0, speed: 8, gap: 9, lastMile: 0, dusk: 0, shake: 0, flash: 0 });
  Object.assign(P, { y: 0, vy: 0, ground: true, held: false, duck: false, dead: false });
  sim = SIM.createSim(); simAcc = 0; lastRD = 0; inputQ = []; rec = []; pendingSeed = null;
  meshById.clear();
  while (obstacles.length) freeObstacle(obstacles.pop());
  while (bones.length) { const b = bones.pop(); scene.remove(b.g); bonePool.push(b); }
}
function start(){
  if (S.mode === 'play') return;
  if (S.mode === 'over' && performance.now() - S.overAt < 450) return;
  reset(); S.mode = 'play'; stage.classList.remove('atstart'); stage.classList.add('playing');
  inPlay = true; startMusic();
  $('overlay').classList.add('hide'); $('hud').classList.remove('hide');
  if (actx && actx.state === 'suspended') actx.resume();
  currentRun = null; const my = ++gameNo;
  // Der Server schickt eine Runden-ID und einen Startwert, aus dem sich alle Hindernisse und Snacks ergeben
  if (ONLINE && session) sb.rpc('start_run').then(({ data, error }) => {
    if (error && /gesperrt/.test(error.message || '')) { myStatus.banned = true; showBan(); }
    if (error || !data || my !== gameNo || S.mode !== 'play') return;
    if (sim.step > SIM.SEED_LIMIT - 30) return;   // kam zu spät an – diese Runde wird nicht gewertet
    currentRun = data.id; pendingSeed = data.seed;
  });
}
function jump(){
  if (S.mode !== 'play') { start(); return; }
  inputQ.push(1);
}
const release = () => { if (S.mode === 'play') inputQ.push(2); };
const setDuck = () => { P.duck = false; }; // Ducken gibt es nicht mehr

// Eingabe
window.addEventListener('keydown', e => {
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (['Space', 'ArrowUp', 'KeyW'].includes(e.code)) { e.preventDefault(); if (!e.repeat) jump(); }
  else if (e.code === 'Enter') { e.preventDefault(); if (S.mode !== 'play') start(); }
});
window.addEventListener('keyup', e => {
  if (['Space', 'ArrowUp', 'KeyW'].includes(e.code)) release();
});
let touchY = null, touchDucked = false;
stage.addEventListener('pointerdown', e => {
  if (e.target.closest('button, a, input')) return;
  e.preventDefault(); touchY = e.clientY; touchDucked = false;
  try { stage.setPointerCapture(e.pointerId); } catch (_) {}
  jump();
});
const endTouch = () => { touchY = null; release(); if (touchDucked) setDuck(false); touchDucked = false; };
stage.addEventListener('pointerup', endTouch);
stage.addEventListener('pointercancel', endTouch);

function syncS(){ S.dist = sim.dist; S.score = sim.score; S.bonus = sim.bonus; S.bones = sim.bones; S.speed = sim.speed; }
// ein fester Rechenschritt: Eingaben anwenden (und aufzeichnen), Regeln rechnen, Ton/Effekte auslösen
function simTick(){
  if (pendingSeed !== null && !sim.seeded) SIM.setSeed(sim, pendingSeed);
  while (inputQ.length) { const k = inputQ.shift(); rec.push(sim.step, k); if (k === 1) SIM.press(sim); else SIM.release(sim); }
  SIM.step(sim);
  for (const e of sim.ev) {
    if (e[0] === 'jump') { sfx.jump(); puff(0.2, 0, 3, 1.4); }
    else if (e[0] === 'land') puff(0.1, 0, 4, 1.6);
    else if (e[0] === 'snack') { S.bonus = sim.bonus; S.bones = sim.bones; sfx.bone(); showPop('+10'); }
    else if (e[0] === 'die') { syncS(); P.y = sim.y; P.vy = sim.vy; gameOver(); }
  }
  sim.ev.length = 0;
}
const FLAT_ROT = ['hydrant', 'bin', 'bush', 'cone'];
// 3D-Modelle an den Regel-Zustand anpassen (weich zwischen zwei Rechenschritten)
function syncWorld(a, dt){
  const ids = new Set();
  for (const o of sim.obs) {
    ids.add(o.id);
    let m = meshById.get(o.id);
    if (!m) {
      m = getObstacle(o.type); m.sid = o.id; meshById.set(o.id, m); obstacles.push(m);
      m.g.rotation.y = o.type.startsWith('bird') ? Math.PI : FLAT_ROT.includes(o.type) ? rnd(-.4, .4) : 0;   // Zaun, Stamm, Hürde, Kasten stehen exakt quer
      m.g.position.set(o.x, m.y0, 0);
    }
    m.x = o.px + (o.x - o.px) * a; m.g.position.x = m.x;
    if (m.g.userData.wings) { const f = Math.sin(performance.now() / 70) * 0.7; m.g.userData.wings.forEach(w => w.pv.rotation.x = f * w.s); m.g.position.y = m.y0 + Math.sin(performance.now() / 160) * 0.04; }
  }
  for (const b of sim.snacks) {
    ids.add(b.id);
    let m = meshById.get(b.id);
    if (!m) { m = spawnBone(b.x, b.y); m.sid = b.id; meshById.set(b.id, m); }
    m.x = b.px + (b.x - b.px) * a; m.t += dt;
    m.g.position.set(m.x, m.y + Math.sin(m.t * 3) * 0.06, 0); m.inner.rotation.y += dt * 3;
  }
  for (let i = obstacles.length - 1; i >= 0; i--) if (!ids.has(obstacles[i].sid)) { meshById.delete(obstacles[i].sid); freeObstacle(obstacles[i]); obstacles.splice(i, 1); }
  for (let i = bones.length - 1; i >= 0; i--) if (!ids.has(bones[i].sid)) { const m = bones[i]; meshById.delete(m.sid); scene.remove(m.g); bonePool.push(m); bones.splice(i, 1); }
}

function showPop(text){
  const p = $('pop'); p.textContent = text;
  const v = new THREE.Vector3(0.3, P.y + 1.5, 0).project(camera);
  p.style.left = ((v.x + 1) / 2 * stage.clientWidth) + 'px'; p.style.top = ((1 - v.y) / 2 * stage.clientHeight) + 'px';
  p.classList.remove('go'); void p.offsetWidth; p.classList.add('go');
}

function update(dt){
  let move = 0;
  if (S.mode === 'play') {
    simAcc += dt;
    while (simAcc >= SIM.DT && S.mode === 'play') { simAcc -= SIM.DT; simTick(); }
    const a = S.mode === 'play' ? Math.min(1, simAcc / SIM.DT) : 1;
    const rd = sim.pdist + (sim.dist - sim.pdist) * a;
    move = rd - lastRD; lastRD = rd;
    syncS();
    if (S.mode === 'play') { P.y = sim.py + (sim.y - sim.py) * a; P.vy = sim.vy; P.ground = sim.ground; }
    const mile = Math.floor(S.score / 100);
    if (mile > S.lastMile) { S.lastMile = mile; S.flash = 1; sfx.point(); const h = $('hudScore'); h.classList.remove('blink'); void h.offsetWidth; h.classList.add('blink'); }
    syncWorld(a, dt);
    // Staub beim Rennen
    dustT -= dt; if (P.ground && dustT <= 0) { dustT = 0.09; puff(-0.35, 0, 1); }
  } else if (S.mode === 'start') {
    move = 0;
  }
  // Deko bewegen
  groundPaint.offset.x += move * groundPaint.repeat.x / 240; pathPaint.offset.x += move * pathPaint.repeat.x / 240;
  for (const r of [stonesF, stonesB, slabs, posts, rails1, rails2, tufts, flowers, clover, rocks]) updRow(r, move);
  // Blüten und Herzen müssen exakt zusammen laufen
  updRow(daisies, move); { const a = daisies.userData.items, b = hearts.userData.items; for (let i = 0; i < a.length; i++) { b[i].x = a[i].x; b[i].z = a[i].z + .016; } updRow(hearts, 0); }
  for (const t of trees) { t.x -= move; if (t.x < XMIN - 4) placeTree(t, t.x + SPAN + 8); t.g.position.x = t.x; }
  for (const b of bushes) { b.x -= move; if (b.x < XMIN) b.x += SPAN + rnd(0, 2); b.g.position.x = b.x; }
  for (const d of decos) { d.x -= move; if (d.x < XMIN) d.x += SPAN; d.g.position.x = d.x; }
  for (const d of forest) { d.x -= move; if (d.x < XMIN - FW - 2) d.x += SPAN; d.g.position.x = d.x; }
  for (const d of props) { d.x -= move; if (d.x < XMIN - 6) d.x += SPAN + 6; d.g.position.x = d.x; }
  for (const d of seasonProps) { d.x -= move; if (d.x < XMIN - 6) d.x += SPAN + 6; d.g.position.x = d.x; }
  if (groundLeaves.visible) updRow(groundLeaves, move);
  skyline.position.x -= move * 0.04; if (skyline.position.x < -60) skyline.position.x += 60;
  for (const h of hills) { h.position.x -= move * 0.12; if (h.position.x < -60) h.position.x += 182; }
  for (const c of clouds) { c.position.x -= move * 0.05 + dt * 0.25; if (c.position.x < -45) c.position.x += 119; }
  const now = performance.now() / 1000;
  for (const bf of butterflies) {
    const u = bf.userData; u.bx -= move + dt * 0.4; if (u.bx < XMIN) u.bx += SPAN;
    bf.position.set(u.bx + Math.sin(now * .7 + u.ph) * 1.2, u.y + Math.sin(now * 2.3 + u.ph) * 0.3, u.z);
    const f = Math.sin(now * 22 + u.ph) * 0.9; u.wl.rotation.x = f; u.wr.rotation.x = -f;
  }
  for (const l of leaves) {
    const u = l.userData; l.position.y -= u.v * dt * (1 + W.storm); l.position.x -= move * 0.9 + dt * (0.6 + 6 * W.storm + 6 * W.chaos);
    l.rotation.x += dt * u.s; l.rotation.y += dt * u.s * .7;
    if (l.position.y < 0.05 || l.position.x < -8) { l.position.set(rnd(-4, 22), rnd(3, 7), rnd(-4, 2.5)); }
  }
  for (const d of dust) {
    if (!d.visible) continue;
    d.userData.life -= dt * 1.8; d.position.x -= (move * 0.7) + dt * d.userData.v; d.position.y += dt * 0.35;
    d.scale.multiplyScalar(1 + dt * 1.6); d.material.opacity = Math.max(0, d.userData.life * 0.6);
    if (d.userData.life <= 0) d.visible = false;
  }
  // Slush
  let pose = 'run';
  if (S.mode === 'start') pose = 'idle';
  else if (P.dead) pose = 'dead';
  else if (!P.ground) pose = 'jump';
  else if (P.duck) pose = 'duck';
  dog.root.position.y = P.y;
  animateDog(dt, pose, S.speed);
  // Tag & Nacht, Wetter
  updateCycle();
  weatherStep(dt);
  // Kamera (leicht nachziehen + Wackeln beim Aufprall)
  S.shake = Math.max(0, S.shake - dt * 2.5);
  const sx = (Math.random() - .5) * S.shake * 0.35, sy = (Math.random() - .5) * S.shake * 0.35;
  const ov = window.__camOverride;
  if (ov) { camera.position.set(ov[0], ov[1], ov[2]); camera.lookAt(ov[3], ov[4], ov[5]); }
  else { camera.position.set(camBase.x + sx, camBase.y + P.y * 0.18 + sy, camBase.z); camera.lookAt(CAM_T.x, CAM_T.y + P.y * 0.25, 0); }
}

/* ============================================================
   Größe & Kamera
   ============================================================ */
const camBase = new THREE.Vector3();
let basePR = 1, dyn = 1, viewW = 1, viewH = 1;
// misst die Bildrate und senkt bei Ruckeln die interne Auflösung (hebt sie wieder, wenn Luft ist)
const perf = { ema: 16.7, best: 16.7, t: 0, good: 0 };
function perfStep(dtMs){
  if (dtMs <= 0 || dtMs > 100 || document.hidden) return;
  perf.ema += (dtMs - perf.ema) * 0.08;
  perf.best = Math.min(perf.best + 0.002, Math.max(6, dtMs));
  perf.t += dtMs; if (perf.t < 700) return; perf.t = 0;
  let nd = dyn;
  if (perf.ema > perf.best * 1.3 && dyn > 0.5) { nd = Math.max(0.5, dyn - 0.1); perf.good = 0; }
  else if (perf.ema < perf.best * 1.08) { if (++perf.good >= 4 && dyn < 1) { nd = Math.min(1, dyn + 0.05); perf.good = 0; } }
  else perf.good = 0;
  if (nd !== dyn) { dyn = nd; renderer.setPixelRatio(basePR * dyn); renderer.setSize(viewW, viewH, false); }
}
function resize(){
  const fs = isFs();
  let w, h;
  if (fs) { w = window.innerWidth; h = window.innerHeight; stage.style.height = ''; }
  else {
    w = stage.clientWidth;
    h = Math.round(Math.max(230, Math.min(w < 600 ? w * 0.66 : w * 0.5, window.innerHeight * 0.66, 600)));
    stage.style.height = h + 'px';
  }
  // Auflösung: bei großen Bildschirmen begrenzt, zusätzlich passt "dyn" sie automatisch an die Leistung an
  const maxPx = gfxLow ? 1.2e6 : fs ? 2.6e6 : 1.9e6;
  basePR = Math.min(window.devicePixelRatio || 1, gfxLow ? 1 : 2, Math.sqrt(maxPx / (w * h)));
  viewW = w; viewH = h;
  renderer.setPixelRatio(basePR * dyn);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // so weit zurück, dass man ca. 15 Einheiten des Wegs sieht
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const view = camera.aspect < 1 ? 8.5 : (w < 600 ? 10.5 : 12.5); // sichtbare Weglänge
  const d = Math.min(22, Math.max(7.5, view / (2 * tan * camera.aspect)));
  camBase.set(CAM_T.x - 0.9, 1.75 + d * 0.06, d);
  camera.updateProjectionMatrix();
}
/* ---------- Vollbild ---------- */
const fsBtn = $('fsBtn');
const ICON_FS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const ICON_EXIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>';
let nativeFs = false;
function isFs(){ return stage.classList.contains('isfs'); }
function updFsIcon(){ fsBtn.innerHTML = isFs() ? ICON_EXIT : ICON_FS; fsBtn.setAttribute('aria-label', isFs() ? 'Vollbild beenden' : 'Vollbild'); }
async function enterFs(){
  stage.classList.add('isfs'); document.body.classList.add('fslock');
  nativeFs = false; resize(); updFsIcon();
  try {
    if (stage.requestFullscreen) { await stage.requestFullscreen({ navigationUI: 'hide' }); nativeFs = true; }
    else if (stage.webkitRequestFullscreen) { stage.webkitRequestFullscreen(); nativeFs = true; }
  } catch (e) { nativeFs = false; } // z. B. iPhone: dann füllt das Spiel einfach die ganze Seite
  try { await screen.orientation.lock('landscape'); } catch (e) {}
  resize(); updFsIcon();
}
async function exitFs(){
  stage.classList.remove('isfs'); document.body.classList.remove('fslock');
  try { if (document.fullscreenElement) await document.exitFullscreen(); else if (document.webkitFullscreenElement) document.webkitExitFullscreen(); } catch (e) {}
  try { screen.orientation.unlock(); } catch (e) {}
  nativeFs = false; resize(); updFsIcon();
}
const toggleFs = () => isFs() ? exitFs() : enterFs();
fsBtn.addEventListener('pointerdown', e => e.stopPropagation());
fsBtn.addEventListener('click', e => { e.stopPropagation(); fsBtn.blur(); toggleFs(); });
// Leertaste/Enter sollen nie den Knopf auslösen, sondern das Spiel steuern
fsBtn.addEventListener('keydown', e => { if (['Space', 'Enter'].includes(e.code)) { e.preventDefault(); fsBtn.blur(); } });
const onFsChange = () => { if (nativeFs && !document.fullscreenElement && !document.webkitFullscreenElement) { stage.classList.remove('isfs'); document.body.classList.remove('fslock'); nativeFs = false; updFsIcon(); } setTimeout(resize, 50); };
document.addEventListener('fullscreenchange', onFsChange);
document.addEventListener('webkitfullscreenchange', onFsChange);
window.addEventListener('keydown', e => { if (e.code === 'KeyF' && !(e.target && /INPUT|TEXTAREA/.test(e.target.tagName))) toggleFs(); });
updFsIcon();
window.addEventListener('resize', resize);
resize();

/* ============================================================
   Schleife
   ============================================================ */
let last = performance.now(), hudCache = '';
function pad5(n){ return String(n).padStart(5, '0'); }
const fmtN = n => Number(n || 0).toLocaleString('de-DE');
function frame(now){
  perfStep(now - last);
  let dt = (now - last) / 1000; last = now;
  if (dt > 0.05) dt = 0.05; if (dt < 0) dt = 0;
  update(dt);
  const live = S.mode === 'play' ? S.bones : 0;
  const hs = S.bones + '|' + Math.max(monthBest(), S.score) + '|' + S.score + '|' + (monthBones() + live);
  if (hs !== hudCache) {
    hudCache = hs; const sc = fmtN(S.score);
    $('stScore').textContent = sc; $('stBones').textContent = S.bones;
    $('hudScore').textContent = sc; $('hudBones').textContent = S.bones; $('hudHi').textContent = fmtN(Math.max(monthBest(), S.score)); $('hudMonthBones').textContent = fmtN(monthBones() + live);
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/* ============================================================
   Overlay / Game Over
   ============================================================ */
const TWITCH_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 2 2 6v14h5v3h3l3-3h4l5-5V2zm16 12-3 3h-5l-3 3v-3H5V4h15zM15 7h2v5h-2zm-5 0h2v5h-2z"/></svg>';
function twitchButton(label){
  const b = document.createElement('button'); b.type = 'button'; b.className = 'btn-twitch';
  b.innerHTML = TWITCH_SVG; b.appendChild(document.createTextNode(label));
  b.addEventListener('pointerdown', ev => ev.stopPropagation());
  b.onclick = ev => { ev.stopPropagation(); login(); };
  return b;
}
function showOverlay(kind, newRec){
  const ov = $('overlay'); ov.classList.remove('hide'); ov.classList.toggle('over', kind !== 'start');
  stage.classList.toggle('atstart', kind === 'start'); stage.classList.remove('playing');
  const extra = $('ovExtra'); extra.textContent = '';
  if (kind === 'start') {
    $('ovTitle').hidden = true;
    $('ovScore').textContent = best ? 'Dein Rekord: ' + fmtN(best) : '';
    $('ovRec').hidden = true; $('ovPlayTxt').textContent = 'SPIELEN'; $('ovSub').textContent = 'oder Leertaste drücken';
  } else {
    $('ovTitle').hidden = false; $('ovTitle').textContent = 'AUTSCH!';
    $('ovScore').textContent = fmtN(S.score) + ' Punkte · ' + S.bones + ' Snacks';
    $('ovRec').hidden = !newRec; $('ovPlayTxt').textContent = 'NOCHMAL'; $('ovSub').textContent = 'oder Leertaste drücken';
    if (ONLINE && !session) { const b = twitchButton('Anmelden & in die Top 10'); b.style.width = 'auto'; extra.appendChild(b); }
  }
}
function gameOver(){
  S.mode = 'over'; S.overAt = performance.now(); P.dead = true; S.shake = 1; sfx.hit();
  inPlay = false; wantMusic = false; stopMusic();
  P.duck = false; stage.classList.remove('playing');
  if (navigator.vibrate) { try { navigator.vibrate(80); } catch (_) {} }
  const newRec = S.score > best;
  if (newRec) { best = S.score; LS.set('slush_best', best); }
  monthKeyCache = months().cur;
  { const lm = localMonth(); lm.best = Math.max(lm.best, S.score); lm.bones += S.bones; LS.set('slush_month', lm); }
  const loc = LS.get('slush_local', []); loc.push({ s: S.score, d: Date.now(), b: S.bones }); LS.set('slush_local', loc.slice(-300));
  const fall = () => { if (P.y > 0) { P.y = Math.max(0, P.y - 0.08); requestAnimationFrame(fall); } };
  fall();
  setTimeout(() => showOverlay('over', newRec), 350);
  renderAccount(); renderLocalBoard();
  submit(S.score, S.bones);
  setTimeout(nextWarning, 1200);
}
$('overlay').addEventListener('click', e => { if (!e.target.closest('button') || e.target.closest('#ovPlay')) start(); });

/* ---------- Touch-Knöpfe ---------- */
function holdBtn(el, down, up){
  el.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); el.classList.add('on'); try { el.setPointerCapture(e.pointerId); } catch (_) {} down(); });
  const end = e => { e.stopPropagation(); el.classList.remove('on'); up(); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('click', e => e.stopPropagation());
}
showOverlay('start');

/* ---------- Einstellungen & Navigation ---------- */
const dlg = $('settings');
function setGfx(low){
  gfxLow = low; LS.set('slush_gfx_low', low);
  forest.forEach((d, i) => { if (i >= FCH) d.g.visible = !low; });
  $('gfxHi').classList.toggle('on', !low); $('gfxLo').classList.toggle('on', low);
  if (renderer.shadowMap.enabled === low) {
    renderer.shadowMap.enabled = !low;
    scene.traverse(o => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.needsUpdate = true); });
  }
  resize();
}
$('gfxHi').onclick = () => setGfx(false);
$('gfxLo').onclick = () => setGfx(true);
setGfx(gfxLow);
$('setBtn').onclick = () => { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); };
$('setClose').onclick = () => dlg.close ? dlg.close() : dlg.removeAttribute('open');
$('setFs').onclick = () => { if (dlg.close) dlg.close(); toggleFs(); };
$('setLogout').onclick = () => { if (dlg.close) dlg.close(); logout(); };
const navs = { navPlay: 'secPlay', navBoard: 'secBoard', navProfile: 'secProfile' };
for (const [id, sec] of Object.entries(navs)) {
  $(id).onclick = () => {
    Object.keys(navs).forEach(k => $(k).classList.toggle('on', k === id));
    $(sec).scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
}

/* ============================================================
   Monate (deutsche Zeit) & Bestenliste
   ============================================================ */
function berlinParts(){
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });
  const o = {}; for (const p of f.formatToParts(new Date())) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day };
}
const monthKey = (y, m) => y + '-' + String(m).padStart(2, '0') + '-01';
function months(){
  const { y, m, d } = berlinParts();
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { cur: monthKey(y, m), prev: monthKey(py, pm), y, m, py, pm, daysLeft: dim - d };
}
const monthName = (y, m) => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
const monthShort = (y, m) => new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
function renderMonthHeads(){
  const M = months();
  $('curName').textContent = monthName(M.y, M.m);
  $('prevName').textContent = monthName(M.py, M.pm);
  $('resetIn').textContent = M.daysLeft === 0 ? 'Neustart heute Nacht' : M.daysLeft === 1 ? 'Neustart in 1 Tag' : 'Neustart in ' + M.daysLeft + ' Tagen';
  return M;
}
const slider = $('slider');
let curTab = 0;
function fitSlider(){ const sl = slider.children[curTab]; if (!sl) return; slider.style.height = ''; const h = sl.offsetHeight; slider.style.height = h + 'px'; }
function setTab(i){ curTab = i; for (let k = 0; k < 3; k++) { $('tab' + k).classList.toggle('on', k === i); $('dot' + k).classList.toggle('on', k === i); } fitSlider(); }
new ResizeObserver(fitSlider).observe(slider.children[0]);
for (const c of slider.children) new MutationObserver(fitSlider).observe(c, { childList: true, subtree: true });
function goSlide(i){ slider.scrollTo({ left: i * slider.clientWidth, behavior: 'smooth' }); setTab(i); }
for (let k = 0; k < 3; k++) $('tab' + k).onclick = () => goSlide(k);
slider.addEventListener('scroll', () => setTab(Math.round(slider.scrollLeft / Math.max(1, slider.clientWidth))), { passive: true });
slider.addEventListener('keydown', e => {
  const cur = Math.round(slider.scrollLeft / Math.max(1, slider.clientWidth));
  if (e.key === 'ArrowRight') goSlide(Math.min(2, cur + 1)); if (e.key === 'ArrowLeft') goSlide(Math.max(0, cur - 1));
});

const acc = $('accBody');
function el(tag, cls, text){ const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
async function login(){
  if (!sb) return;
  const { error } = await sb.auth.signInWithOAuth({ provider: 'twitch', options: { redirectTo: location.origin + location.pathname } });
  if (error) $('lbStatus').textContent = 'Anmeldung fehlgeschlagen: ' + error.message;
}
async function logout(){ if (sb) await sb.auth.signOut(); }
function row(label, value){ const r = el('div', 'row'); r.append(el('span', null, label), el('b', null, value)); return r; }
function renderAccount(){
  acc.textContent = '';
  const box = $('loginBox'); box.textContent = '';
  $('setLogout').hidden = !(ONLINE && session);
  if (!ONLINE) {
    acc.appendChild(el('p', 'muted', 'Die Online-Bestenliste ist gerade nicht verfügbar. Deine Rekorde werden auf diesem Gerät gespeichert.'));
    acc.appendChild(row('Rekord auf diesem Gerät', fmtN(best)));
    return;
  }
  if (!session) {
    box.appendChild(twitchButton('MIT TWITCH ANMELDEN'));
    acc.appendChild(el('p', 'muted', 'Melde dich mit Twitch an, damit deine Punkte in die monatliche Top 10 kommen. Spielen geht auch ohne Anmeldung.'));
    acc.appendChild(row('Rekord auf diesem Gerät', fmtN(best)));
    return;
  }
  const m = meta(session.user), M = months();
  const me = el('div', 'me');
  const img = el('img'); img.alt = ''; if (m.avatar) img.src = m.avatar; me.appendChild(img);
  const t = el('div'); t.append(el('div', 'nm', m.name), el('div', 'sub', 'angemeldet mit Twitch')); me.appendChild(t);
  acc.appendChild(me);
  acc.appendChild(row('Dein Rekord im ' + monthShort(M.y, M.m), fmtN(myServerBest)));
  acc.appendChild(row('Dein Rang (Punkte)', myRank ? '#' + myRank : '–'));
  acc.appendChild(row('Deine Snacks im ' + monthShort(M.y, M.m), fmtN(myBones)));
  acc.appendChild(row('Dein Rang (Snacks)', myBoneRank ? '#' + myBoneRank : '–'));
  acc.appendChild(row('Deine IRL-Schritte im ' + monthShort(M.y, M.m), myStepsOn() || mySteps ? fmtN(mySteps) : '–'));
  acc.appendChild(row('Rekord auf diesem Gerät', fmtN(best)));
  // IRL-Schritte (Health Connect, nur in der Android-App)
  const sbox = el('div', 'stepsbox');
  sbox.appendChild(el('h4', null, '👟 IRL-Schritte'));
  if (!hcPlugin()) {
    sbox.appendChild(el('p', 'muted', 'Deine echten Schritte aus dem Alltag kannst du in der Android-App verbinden. Dann zählen sie in der Monatswertung „IRL-Schritte“.'));
  } else {
    sbox.appendChild(el('p', 'muted', myStepsOn()
      ? 'Verbunden mit Health Connect. Deine Monatssumme wird beim Öffnen der App aktualisiert. Es wird nur die Summe deiner Schritte übertragen, keine anderen Gesundheitsdaten. Von Hand eingetragene Schritte zählen nicht.'
      : 'Verbinde Health Connect, damit deine echten Schritte in der Monatswertung zählen. Es wird nur die Monats-Summe deiner Schritte übertragen, keine anderen Gesundheitsdaten.'));
    const b = el('button', 'btn2', myStepsOn() ? 'Schritte jetzt aktualisieren' : 'IRL-Schritte verbinden'); b.type = 'button';
    b.onclick = () => syncSteps(true);
    sbox.appendChild(b);
    if (myStepsOn()) { const off = el('button', 'btn2 ghost', 'Verbindung trennen'); off.type = 'button'; off.onclick = stepsOff; sbox.appendChild(off); }
    sbox.appendChild(el('p', 'help', 'Samsung-Handy? In Samsung Health unter Einstellungen → Health Connect die Synchronisierung einschalten, sonst kommen dort keine Schritte an.'));
    const st = el('p', 'help'); st.id = 'stepsStatus'; st.textContent = stepsMsg; sbox.appendChild(st);
  }
  acc.appendChild(sbox);
}
/* ============================================================
   IRL-Schritte über Health Connect (Android-App)
   ============================================================ */
let mySteps = 0, stepsMsg = '', stepsBusy = false;
const myStepsOn = () => !!LS.get('slush_steps_on', false);
function hcPlugin(){ const C = window.Capacitor; return C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.HealthConnect ? C.Plugins.HealthConnect : null; }
function setStepsMsg(t){ stepsMsg = t; const e = document.getElementById('stepsStatus'); if (e) e.textContent = t; }
// Monatsanfang (00:00 deutsche Zeit) als Datum
function berlinMonthStart(y, m){
  const guess = new Date(Date.UTC(y, m - 1, 1, 0, 0));
  const off = (new Date(guess.toLocaleString('en-US', { timeZone: 'Europe/Berlin' })) - new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' })));
  return new Date(guess.getTime() - off);
}
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });
async function readSteps(from, to){
  const hc = hcPlugin(); let token, all = [];
  do {
    const res = await hc.readRecords({ type: 'Steps', timeRangeFilter: { type: 'between', startTime: from.toISOString(), endTime: to.toISOString() }, pageSize: 1000, pageToken: token });
    all = all.concat(res.records || []); token = res.pageToken;
  } while (token && all.length < 200000);
  // von Hand eingetragene Schritte zählen nicht (recordingMethod 3 = manuelle Eingabe)
  const days = {};
  for (const r of all) {
    if (r.metadata && +r.metadata.recordingMethod === 3) continue;
    const k = dayKey.format(new Date(r.startTime)), o = (r.metadata && r.metadata.dataOrigin) || '?';
    (days[k] = days[k] || {})[o] = (days[k][o] || 0) + (+r.count || 0);
  }
  // pro Tag nur die Quelle mit den meisten Schritten → Handy und Uhr werden nicht doppelt gezählt
  let total = 0; for (const k in days) total += Math.max(...Object.values(days[k]));
  return Math.round(total);
}
async function syncSteps(interactive){
  const hc = hcPlugin();
  if (!hc || !ONLINE || !session || stepsBusy) { if (interactive && !session) setStepsMsg('Bitte zuerst mit Twitch anmelden.'); return; }
  if (!interactive && !myStepsOn()) return;
  stepsBusy = true;
  try {
    const av = await hc.checkAvailability();
    if (av.availability !== 'Available') {
      setStepsMsg(av.availability === 'NotInstalled' ? 'Health Connect ist nicht installiert. Bitte im Play Store „Health Connect“ installieren und dann nochmal tippen.' : 'Health Connect wird auf diesem Handy nicht unterstützt.');
      if (av.availability === 'NotInstalled' && interactive) location.href = 'https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata';
      return;
    }
    const perm = interactive ? await hc.requestHealthPermissions({ read: ['Steps'], write: [] }) : await hc.checkHealthPermissions({ read: ['Steps'], write: [] });
    if (!perm.hasAllPermissions) { setStepsMsg(interactive ? 'Ohne Erlaubnis kann die App deine Schritte nicht lesen.' : ''); if (!interactive) LS.set('slush_steps_on', false); return; }
    LS.set('slush_steps_on', true);
    setStepsMsg('Schritte werden gelesen …');
    const M = months(), now = new Date();
    const steps = await readSteps(berlinMonthStart(M.y, M.m), now);
    const { data, error } = await sb.rpc('submit_steps', { p_month: M.cur, p_steps: steps });
    if (error) { setStepsMsg('Schritte konnten nicht gespeichert werden: ' + error.message); return; }
    mySteps = +data || steps;
    // in den ersten 3 Tagen eines Monats auch den Vormonat nachmelden
    if (+dayKey.format(new Date()).slice(8, 10) <= 3) {
      const py = M.m === 1 ? M.y - 1 : M.y, pm = M.m === 1 ? 12 : M.m - 1;
      try { const ps = await readSteps(berlinMonthStart(py, pm), berlinMonthStart(M.y, M.m)); await sb.rpc('submit_steps', { p_month: M.prev, p_steps: ps }); } catch (e) {}
    }
    setStepsMsg('Aktualisiert: ' + fmtN(mySteps) + ' Schritte in diesem Monat.');
    renderAccount(); if (cat === 'steps') { prevLoadedFor = null; loadBoard(); }
  } catch (e) {
    setStepsMsg('Schritte konnten nicht gelesen werden: ' + (e && e.message ? e.message : e));
  } finally { stepsBusy = false; }
}
async function stepsOff(){
  LS.set('slush_steps_on', false);
  try { const hc = hcPlugin(); if (hc) await hc.revokeHealthPermissions(); } catch (e) {}
  setStepsMsg('Verbindung getrennt. Deine bisherige Monatssumme bleibt in der Wertung stehen.');
  renderAccount();
}
// Jede Runde wird gemeldet: Punkte zählen als Bestwert, Snacks werden im Monat addiert
// Jede Runde wird gemeldet: Der Server spielt sie mit den aufgezeichneten Eingaben nach und wertet nur, was dabei herauskommt
async function submit(score, bonesN){
  const run = currentRun; currentRun = null;
  if (!ONLINE || !session || !run || !sim.seeded || (score <= 0 && bonesN <= 0)) return;
  const body = { run, v: SIM.VERSION, seedAt: sim.seedAt, steps: sim.step, inputs: rec.slice(), score, bones: bonesN };
  const { data, error } = await sb.functions.invoke('submit-run', { body });
  if (error) {
    let msg = error.message || 'Fehler';
    try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (_) {}
    $('lbStatus').textContent = 'Punkte konnten nicht gespeichert werden: ' + msg; return;
  }
  myServerBest = Math.max(myServerBest, +(data && data.best) || 0);
  await loadMyBest(); renderAccount(); loadBoard();
}
let myRank = 0, myBones = 0, myBoneRank = 0;
async function loadMyBest(){
  if (!ONLINE || !session) { myServerBest = 0; myBones = 0; myRank = 0; myBoneRank = 0; updRank(); return; }
  const { data } = await sb.from('monthly_scores').select('score,bones,steps').eq('user_id', session.user.id).eq('month', months().cur).maybeSingle();
  myServerBest = data ? data.score : 0; myBones = data ? (data.bones || 0) : 0; mySteps = data ? (data.steps || 0) : 0;
  await loadRank();
}
async function loadRank(){
  myRank = 0; myBoneRank = 0;
  if (ONLINE && session) {
    const cur = months().cur;
    if (myServerBest > 0) {
      const { count, error } = await sb.from('monthly_scores').select('user_id', { count: 'exact', head: true }).eq('month', cur).gt('score', myServerBest);
      if (!error) myRank = (count || 0) + 1;
    }
    if (myBones > 0) {
      const { count, error } = await sb.from('monthly_scores').select('user_id', { count: 'exact', head: true }).eq('month', cur).gt('bones', myBones);
      if (!error) myBoneRank = (count || 0) + 1;
    }
  }
  updRank();
}
function updRank(){ $('stRank').textContent = myRank ? '#' + myRank : '–'; }
const CROWN = '<svg viewBox="0 0 24 24"><path fill="#ffc83d" stroke="#8a5a00" stroke-width="1.2" d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/></svg>';
const MEDAL = c => '<svg viewBox="0 0 24 24"><path fill="#3f63c9" d="M8 2h3l2 6h-3zm5 0h3l-2 6h-3z"/><circle cx="12" cy="15" r="6.5" fill="' + c + '" stroke="rgba(0,0,0,.35)" stroke-width="1.2"/></svg>';
const BONE_ICO = '<svg class="bn" viewBox="0 0 26 16" aria-hidden="true"><path fill="#ffc83d" stroke="#8a5a00" stroke-width="1.6" d="M5 4.5a3 3 0 1 1 3-3.2h10a3 3 0 1 1 3 3.2 3 3 0 1 1-3 3.2H8a3 3 0 1 1-3-3.2z" transform="translate(0 4)"/></svg>';
const STEP_ICO = '<svg class="bn" viewBox="0 0 24 24" aria-hidden="true"><path fill="#7fe0a0" d="M8.5 2c1.9 0 3 2.2 2.6 5.2-.3 2.4-1.3 4-2.9 4-1.7 0-2.6-1.7-2.5-4.2C5.8 4.2 6.8 2 8.5 2zM6 13.2l4.6.6c.1 2.4-.6 4.6-2.6 4.4-1.6-.2-2.2-2.3-2-5zM15.5 6c1.7 0 2.7 1.8 2.5 4.6-.1 2.5-1.1 4-2.6 4-1.9 0-2.9-2.2-2.5-5.1.3-2.2 1.2-3.5 2.6-3.5zM13 16.4l4.6-.5c.3 2.6-.3 4.8-2 5-2 .3-2.7-1.9-2.6-4.5z"/></svg>';
let cat = 'score'; // 'score' = Punkte, 'bones' = Snacks, 'steps' = IRL-Schritte
function renderRows(olId, rows, myId, emptyText){
  const ol = $(olId); ol.textContent = '';
  if (!rows.length) { ol.appendChild(el('li', 'empty', emptyText)); return; }
  rows.forEach((r, i) => {
    const li = el('li', [i === 0 ? 'first' : '', r.user_id && r.user_id === myId ? 'mine' : ''].join(' ').trim());
    const rk = el('span', 'rk');
    if (i === 0) rk.innerHTML = CROWN; else if (i === 1) rk.innerHTML = MEDAL('#d9e1ec'); else if (i === 2) rk.innerHTML = MEDAL('#e08a4a'); else rk.textContent = String(i + 1);
    li.appendChild(rk);
    if (r.avatar !== undefined) {
      const u = safeUrl(r.avatar);
      if (u) { const a = el('img', 'av'); a.alt = ''; a.src = u; li.appendChild(a); }
      else li.appendChild(el('span', 'av', (r.name || '?').slice(0, 1).toUpperCase()));
    }
    li.appendChild(el('span', 'who', r.name));
    const sc = el('span', 'sc', fmtN(r.score));
    if (r.unit === 'bones') sc.insertAdjacentHTML('beforeend', BONE_ICO); else if (r.unit === 'steps') sc.insertAdjacentHTML('beforeend', STEP_ICO); else sc.appendChild(el('small', null, 'PTS'));
    li.appendChild(sc);
    ol.appendChild(li);
  });
}
const EMPTY = {
  score: ['Noch keine Einträge in diesem Monat – sei die oder der Erste!', 'Im letzten Monat gab es keine Einträge.'],
  bones: ['Noch keine Snacks gesammelt in diesem Monat – leg los!', 'Im letzten Monat wurden keine Snacks gesammelt.'],
  steps: ['Noch niemand hat diesen Monat IRL-Schritte verbunden. In der Android-App unter Profil verbinden!', 'Im letzten Monat wurden keine IRL-Schritte gemeldet.']
};
function renderLocalBoard(){
  const loc = LS.get('slush_local', []);
  const fmt = x => new Date(x.d).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' · ' + new Date(x.d).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  if (cat === 'steps') {
    $('localHead').textContent = 'IRL-Schritte gibt es nur online';
    renderRows('top2', [], null, 'Die IRL-Schritte kommen aus Health Connect und werden nur online in der Monatswertung gezählt.');
    return;
  }
  if (cat === 'bones') {
    const fk = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit' }), cm = months().cur.slice(0, 7);
    const total = loc.filter(x => fk.format(new Date(x.d)) === cm).reduce((a, x) => a + (x.b || 0), 0);
    $('localHead').textContent = 'Auf diesem Gerät diesen Monat gesammelt: ' + fmtN(total);
    renderRows('top2', loc.filter(x => x.b > 0).sort((a, b) => b.b - a.b).slice(0, 10).map(x => ({ name: fmt(x), score: x.b, unit: 'bones' })), null, 'Noch keine Snacks auf diesem Gerät gesammelt.');
  } else {
    $('localHead').textContent = 'Deine besten Läufe auf diesem Gerät';
    renderRows('top2', loc.slice().sort((a, b) => b.s - a.s).slice(0, 10).map(x => ({ name: fmt(x), score: x.s })), null, 'Noch keine Läufe auf diesem Gerät.');
  }
}
let loading = false, prevLoadedFor = null, reloadPending = false;
async function fetchMonth(month){
  let q = sb.from('monthly_scores').select('user_id,name,avatar_url,score,bones,steps').eq('month', month);
  q = cat === 'bones' ? q.gt('bones', 0).order('bones', { ascending: false }).order('name', { ascending: true })
    : cat === 'steps' ? q.gt('steps', 0).order('steps', { ascending: false }).order('name', { ascending: true })
    : q.gt('score', 0).order('score', { ascending: false }).order('updated_at', { ascending: true });
  const { data, error } = await q.limit(10);
  if (error) throw error;
  return (data || []).map(r => ({ user_id: r.user_id, name: r.name, avatar: r.avatar_url || '', score: cat === 'bones' ? r.bones : cat === 'steps' ? (r.steps || 0) : r.score, unit: cat }));
}
function setCat(c){
  cat = c; prevLoadedFor = null;
  $('catScore').classList.toggle('on', c === 'score'); $('catBones').classList.toggle('on', c === 'bones'); $('catSteps').classList.toggle('on', c === 'steps');
  if (c === 'steps') syncSteps(false);
  $('lbTitle').textContent = 'TOP 10';
  loadBoard();
}
async function loadBoard(){
  renderMonthHeads(); renderLocalBoard();
  if (!ONLINE) {
    $('lbTitle').textContent = 'TOP 10';
    renderRows('top0', [], null, 'Online-Bestenliste nicht verfügbar.');
    renderRows('top1', [], null, 'Online-Bestenliste nicht verfügbar.');
    return;
  }
  if (loading) { reloadPending = true; return; } loading = true;
  const M = months();
  const timer = setTimeout(() => { $('lbStatus').textContent = 'Bestenliste lädt gerade langsam …'; }, 8000);
  try {
    const myId = session && session.user.id;
    const c = cat;
    renderRows('top0', await fetchMonth(M.cur), myId, EMPTY[c][0]);
    if (prevLoadedFor !== M.prev + '|' + (myId || '') + '|' + c) {
      renderRows('top1', await fetchMonth(M.prev), myId, EMPTY[c][1]);
      prevLoadedFor = M.prev + '|' + (myId || '') + '|' + c;
    }
    $('lbStatus').textContent = '';
  } catch (e) {
    $('lbStatus').textContent = 'Bestenliste nicht erreichbar.';
  } finally { clearTimeout(timer); loading = false; if (reloadPending) { reloadPending = false; loadBoard(); } }
}

/* ============================================================
   Verwarnungen, Sperren und Admin-Bereich (Admin = nur Pakluma; der Server prüft jede Aktion)
   ============================================================ */
let myStatus = { admin: false, banned: false, open: 0, warnings: [] }, lastOpen = null, warnQueue = [], warnShown = new Set();
const openDlg = d => { if (d.open) return; if (d.showModal) d.showModal(); else d.setAttribute('open', ''); };
const closeDlg = d => { if (d.close) d.close(); else d.removeAttribute('open'); };
let toastT = 0;
function toast(text, onClick){
  const t = $('toast'); t.textContent = text; t.classList.add('show');
  t.onclick = () => { t.classList.remove('show'); if (onClick) onClick(); };
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 7000);
}
function showBan(){
  const n = $('banNote');
  n.hidden = !myStatus.banned;
  if (myStatus.banned) n.textContent = '⛔ Dein Konto ist für die Bestenliste gesperrt' + (myStatus.reason ? ' (Grund: ' + myStatus.reason + ')' : '') + '. Du kannst weiter spielen, aber deine Punkte werden nicht mehr gewertet.';
}
async function loadStatus(){
  if (!ONLINE || !session) { myStatus = { admin: false, banned: false, open: 0, warnings: [] }; lastOpen = null; $('adminBtn').hidden = true; showBan(); return; }
  const { data, error } = await sb.rpc('my_status');
  if (error || !data) return;
  myStatus = data; showBan();
  $('adminBtn').hidden = !data.admin;
  if (data.admin) {
    const b = $('adminBadge'); b.hidden = !data.open; b.textContent = data.open > 99 ? '99+' : data.open;
    if (lastOpen !== null && data.open > lastOpen) toast('🚩 Neuer Mogel-Verdacht (' + data.open + ' offen) – hier tippen zum Ansehen', openAdmin);
    lastOpen = data.open;
    if ($('admin').open && admTab === 'sus' && lastOpen !== null) {} // offene Liste wird über „Aktualisieren“ neu geladen
  }
  for (const w of data.warnings || []) if (!warnShown.has(w.id)) { warnShown.add(w.id); warnQueue.push(w); }
  nextWarning();
}
function nextWarning(){
  if ($('warnDlg').open || !warnQueue.length || S.mode === 'play') return;
  const w = warnQueue[0];
  $('warnMsg').textContent = w.text;
  openDlg($('warnDlg'));
}
$('warnOk').onclick = async () => {
  const w = warnQueue.shift(); closeDlg($('warnDlg'));
  if (w) await sb.rpc('ack_warning', { p_id: w.id });
  setTimeout(nextWarning, 300);
};

// kleines Eingabe-/Bestätigungsfenster (funktioniert auch in der App, wo prompt() nicht geht)
function ask(title, hint, text){
  return new Promise(res => {
    $('askTitle').textContent = title; $('askHint').textContent = hint || '';
    const ta = $('askText'); ta.hidden = text == null; ta.value = text || '';
    const done = v => { closeDlg($('askDlg')); $('askOk').onclick = $('askCancel').onclick = null; res(v); };
    $('askOk').onclick = () => done(text == null ? true : ta.value.trim());
    $('askCancel').onclick = () => done(null);
    $('askDlg').oncancel = () => done(null);
    openDlg($('askDlg'));
    if (text != null) setTimeout(() => ta.focus(), 50);
  });
}

const WARN_TEXT = 'Bei einer deiner Runden ist uns etwas Ungewöhnliches aufgefallen. Bitte spiel fair – wenn das noch einmal passiert, wird dein Konto für die Bestenliste gesperrt.';
let admTab = 'sus', admData = null, admFilter = '';
async function openAdmin(){ openDlg($('admin')); await loadAdmin(); }
async function loadAdmin(){
  const body = $('admBody'); body.textContent = ''; body.appendChild(el('p', 'adm-empty', 'Lädt …'));
  const { data, error } = await sb.rpc('admin_overview');
  if (error) { body.textContent = ''; body.appendChild(el('p', 'adm-empty', 'Fehler: ' + error.message)); return; }
  admData = data; renderAdmin();
  lastOpen = data.suspects.length; const b = $('adminBadge'); b.hidden = !lastOpen; b.textContent = lastOpen;
}
const fmtTime = t => new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function btn(label, cls, fn){ const b = el('button', cls, label); b.type = 'button'; b.onclick = fn; return b; }
async function admCall(fn, args, okText){
  const { error } = await sb.rpc(fn, args);
  if (error) { toast('Fehler: ' + error.message); return false; }
  if (okText) toast('✅ ' + okText);
  await loadAdmin(); loadBoard(); return true;
}
async function doWarn(uid, name, caseId){
  const t = await ask('Verwarnung an ' + name, 'Diesen Text sieht ' + name + ' beim nächsten Öffnen des Spiels.', WARN_TEXT);
  if (t) admCall('admin_warn', { p_user: uid, p_text: t, p_case: caseId || null }, name + ' wurde verwarnt');
}
async function doBan(uid, name, caseId){
  const r = await ask(name + ' sperren?', 'Gesperrte verschwinden aus allen Bestenlisten und können keine Punkte mehr eintragen. Entsperren geht jederzeit. Grund (sieht ' + name + '):', 'Mogeln');
  if (r !== null) admCall('admin_ban', { p_user: uid, p_reason: r || 'Mogeln', p_case: caseId || null }, name + ' ist gesperrt');
}
async function doReset(uid, name, what){
  const label = { score: 'die Punkte', bones: 'die Snacks', steps: 'die IRL-Schritte', all: 'Punkte, Snacks und IRL-Schritte' }[what];
  const ok = await ask('Zurücksetzen?', label.charAt(0).toUpperCase() + label.slice(1) + ' von ' + name + ' für diesen Monat auf 0 setzen? Das lässt sich nicht rückgängig machen.');
  if (ok) admCall('admin_reset', { p_user: uid, p_what: what }, label.charAt(0).toUpperCase() + label.slice(1) + ' von ' + name + ' zurückgesetzt');
}
function renderAdmin(){
  $('admTabSus').classList.toggle('on', admTab === 'sus'); $('admTabPl').classList.toggle('on', admTab === 'pl');
  $('admTabSus').textContent = 'Verdacht' + (admData && admData.suspects.length ? ' (' + admData.suspects.length + ')' : '');
  const body = $('admBody'); body.textContent = '';
  if (!admData) return;
  if (admTab === 'sus') {
    if (!admData.suspects.length) { body.appendChild(el('p', 'adm-empty', 'Keine offenen Verdachtsfälle. 👍')); return; }
    for (const c of admData.suspects) {
      const card = el('div', 'adm-card'), head = el('div', 'adm-head');
      head.appendChild(el('b', null, c.name || '?')); head.appendChild(el('small', null, fmtTime(c.at)));
      card.appendChild(head);
      const info = el('div', 'adm-info');
      info.appendChild(el('div', null, c.reason));
      if (c.claimed != null) info.appendChild(el('div', null, 'Gemeldet: ' + fmtN(c.claimed) + ' Punkte · ' + fmtN(c.cb) + ' Snacks'));
      if (c.verified != null) info.appendChild(el('div', null, 'Nachgespielt: ' + fmtN(c.verified) + ' Punkte · ' + fmtN(c.vb) + ' Snacks'));
      if (c.secs) info.appendChild(el('div', null, 'Angebliche Rundendauer: ' + Math.floor(c.secs / 60) + ':' + String(c.secs % 60).padStart(2, '0') + ' min'));
      card.appendChild(info);
      const chips = el('div');
      if (c.warns) chips.appendChild(el('span', 'chipr w', '⚠️ schon ' + c.warns + '× verwarnt'));
      if (c.banned) chips.appendChild(el('span', 'chipr b', 'gesperrt'));
      if (chips.childNodes.length) card.appendChild(chips);
      const bt = el('div', 'adm-btns'); bt.style.marginTop = '8px';
      bt.appendChild(btn('⚠️ Verwarnen', 'warn', () => doWarn(c.user_id, c.name, c.id)));
      if (!c.banned) bt.appendChild(btn('⛔ Sperren', 'ban', () => doBan(c.user_id, c.name, c.id)));
      bt.appendChild(btn('Ignorieren', '', () => admCall('admin_dismiss', { p_case: c.id }, 'Fall erledigt')));
      card.appendChild(bt); body.appendChild(card);
    }
  } else {
    const inp = el('input', 'adm-search'); inp.placeholder = 'Spieler suchen …'; inp.value = admFilter;
    inp.oninput = () => { admFilter = inp.value; renderPlayers(list); };
    body.appendChild(inp);
    const list = el('div'); body.appendChild(list); renderPlayers(list);
  }
}
function renderPlayers(list){
  list.textContent = '';
  const f = admFilter.trim().toLowerCase();
  const rows = admData.players.filter(p => !f || (p.name || '').toLowerCase().includes(f));
  if (!rows.length) { list.appendChild(el('p', 'adm-empty', 'Kein Spieler gefunden.')); return; }
  for (const p of rows) {
    const me = session && p.user_id === session.user.id;
    const card = el('div', 'adm-card' + (p.banned ? ' banned' : '')), head = el('div', 'adm-head');
    head.appendChild(el('b', null, p.name + (me ? ' (du)' : '')));
    card.appendChild(head);
    card.appendChild(el('div', 'adm-info', 'Diesen Monat: ' + fmtN(p.score) + ' Punkte · ' + fmtN(p.bones) + ' Snacks · ' + fmtN(p.steps) + ' IRL-Schritte'));
    const chips = el('div');
    if (p.warns) chips.appendChild(el('span', 'chipr w', '⚠️ ' + p.warns + '× verwarnt'));
    if (p.flags) chips.appendChild(el('span', 'chipr', '🚩 ' + p.flags + '× Verdacht'));
    if (p.banned) chips.appendChild(el('span', 'chipr b', '⛔ gesperrt' + (p.ban_reason ? ': ' + p.ban_reason : '')));
    if (chips.childNodes.length) { chips.style.marginBottom = '8px'; card.appendChild(chips); }
    const bt = el('div', 'adm-btns');
    bt.appendChild(btn('Punkte ↺', '', () => doReset(p.user_id, p.name, 'score')));
    bt.appendChild(btn('Snacks ↺', '', () => doReset(p.user_id, p.name, 'bones')));
    bt.appendChild(btn('Schritte ↺', '', () => doReset(p.user_id, p.name, 'steps')));
    bt.appendChild(btn('Alles ↺', '', () => doReset(p.user_id, p.name, 'all')));
    if (!me) {
      bt.appendChild(btn('⚠️ Verwarnen', 'warn', () => doWarn(p.user_id, p.name)));
      if (p.banned) bt.appendChild(btn('Entsperren', 'ok', async () => { if (await ask(p.name + ' entsperren?', p.name + ' erscheint wieder in der Bestenliste und kann wieder Punkte eintragen.')) admCall('admin_unban', { p_user: p.user_id }, p.name + ' ist entsperrt'); }));
      else bt.appendChild(btn('⛔ Sperren', 'ban', () => doBan(p.user_id, p.name)));
    }
    card.appendChild(bt); list.appendChild(card);
  }
}
$('adminBtn').onclick = openAdmin;
window.__adm = { show(d, tab){ admData = d; admTab = tab; openDlg($('admin')); renderAdmin(); }, warn(t){ warnQueue.push({ id: -1, text: t }); nextWarning(); } };
$('admClose').onclick = () => closeDlg($('admin'));
$('admReload').onclick = loadAdmin;
$('admTabSus').onclick = () => { admTab = 'sus'; renderAdmin(); };
$('admTabPl').onclick = () => { admTab = 'pl'; renderAdmin(); };

async function onSession(s){ session = s; await loadMyBest(); renderAccount(); loadBoard(); loadStatus(); if (s) syncSteps(false); }
$('catScore').onclick = () => setCat('score');
$('catBones').onclick = () => setCat('bones');
$('catSteps').onclick = () => setCat('steps');
renderMonthHeads();
if (ONLINE) {
  sb.auth.getSession().then(({ data }) => onSession(data.session));
  sb.auth.onAuthStateChange((evt, s) => { if (evt === 'SIGNED_IN' || evt === 'SIGNED_OUT') onSession(s); });
  let lastMonth = months().cur;
  setInterval(async () => {
    if (document.hidden || S.mode === 'play') return;
    const cur = months().cur;
    if (cur !== lastMonth) { lastMonth = cur; await loadMyBest(); renderAccount(); }
    loadBoard(); loadStatus();
  }, 30000);
} else { renderAccount(); loadBoard(); }

/* ============================================================
   App-Update (nur in der Android-App)
   ============================================================ */
const APK_URL = 'https://github.com/Pakluma/NoobMAIN_Slush-Run/releases/latest/download/Slush-Runner.apk';
const RELEASE_API = 'https://api.github.com/repos/Pakluma/NoobMAIN_Slush-Run/releases/latest';
const CAP = window.Capacitor;
const IS_APP = !!(CAP && typeof CAP.isNativePlatform === 'function' && CAP.isNativePlatform());
let latestBuild = 0;
function openApkDownload(){
  // github.com gehört nicht zur App → öffnet sich im Browser des Handys und lädt die neue APK
  location.href = APK_URL;
}
async function appBuild(){
  try { const info = await CAP.Plugins.App.getInfo(); $('appVer').textContent = info.version + ' (Build ' + info.build + ')'; return parseInt(info.build, 10) || 0; }
  catch (e) { $('appVer').textContent = 'ältere Version'; return 0; }
}
async function checkUpdate(manual){
  if (!IS_APP) return;
  const st = $('updStatus');
  if (manual) st.textContent = 'Suche nach Updates …';
  const mine = await appBuild();
  try {
    const r = await fetch(RELEASE_API, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    latestBuild = parseInt(String(d.tag_name || '').replace(/\D/g, ''), 10) || 0;
    if (latestBuild > mine) {
      $('updBar').hidden = false;
      $('updText').textContent = 'Neue App-Version 1.0.' + latestBuild + ' verfügbar!';
      $('updCheck').textContent = 'Update installieren';
      st.textContent = 'Version 1.0.' + latestBuild + ' ist verfügbar. Nach dem Herunterladen die Datei öffnen und „Aktualisieren“ tippen.' + (mine === 0 ? ' Falls Android meldet, dass die App nicht installiert werden kann: alte App einmal deinstallieren und neu installieren (nur dieses eine Mal nötig).' : '');
    } else if (manual) {
      st.textContent = 'Du hast schon die neueste Version. 👍';
    }
  } catch (e) {
    if (manual) st.textContent = 'Update-Prüfung gerade nicht möglich. Bitte später nochmal versuchen.';
  }
}
if (IS_APP) {
  $('appBox').hidden = false;
  $('updBtn').onclick = openApkDownload;
  $('updCheck').onclick = () => { if (latestBuild && $('updCheck').textContent === 'Update installieren') openApkDownload(); else checkUpdate(true); };
  setTimeout(() => checkUpdate(false), 1500);
}

/* ============================================================
   App (PWA)
   ============================================================ */
let topLevel = true; try { topLevel = window.top === window; } catch (_) { topLevel = false; }
// Neue Version sofort laden (GitHub Pages lässt Dateien sonst bis zu 10 Minuten zwischenspeichern)
const APP_VERSION = '20270101011653';
async function checkVersion(){
  if (location.protocol !== 'https:' || S.mode === 'play') return;
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) return;
    const v = (await r.json()).v;
    if (v && v !== APP_VERSION && sessionStorage.getItem('slush_reloaded') !== v) {
      sessionStorage.setItem('slush_reloaded', v);
      location.replace(location.pathname + '?v=' + encodeURIComponent(v) + location.hash);
    }
  } catch (e) {}
}
setTimeout(checkVersion, 1500);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });
if ('serviceWorker' in navigator && location.protocol === 'https:' && topLevel) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
// IRL-Schritte auch beim Zurückkehren in die App aktualisieren (höchstens alle 10 Minuten)
let lastStepSync = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - lastStepSync > 600000) { lastStepSync = Date.now(); syncSteps(false); }
});
