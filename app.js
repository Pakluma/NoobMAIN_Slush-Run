// NoobMAIN Slush Runner – 3D-Laufspiel mit Slush, dem Jack Russell
import * as THREE from './vendor/three.module.min.js';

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
let muted = !!LS.get('slush_muted', false);
let actx = null;
function beep(freq, dur, type = 'square', vol = 0.05, slide = 0){
  if (muted) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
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
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.insertBefore(renderer.domElement, stage.firstChild);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 2, 0.1, 260);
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
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03; sun.shadow.camera.updateProjectionMatrix();
sun.target.position.set(4, 0, -1);
scene.add(hemi, sun, sun.target);

// Realistische Materialien (physikalisch basiert, keine Cartoon-Umrandungen)
const matCache = {};
const toon = (c, em, opt) => {
  const k = c + '|' + (em || 0) + '|' + (opt ? JSON.stringify(opt) : '');
  return matCache[k] || (matCache[k] = new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.82, metalness: 0, emissive: em || 0 }, opt || {})));
};
function mesh(geo, mat, o = {}){
  const m = new THREE.Mesh(geo, mat);
  if (o.p) m.position.set(...o.p);
  if (o.r) m.rotation.set(...o.r);
  if (o.s) Array.isArray(o.s) ? m.scale.set(...o.s) : m.scale.setScalar(o.s);
  if (o.shadow !== false) m.castShadow = true;
  m.receiveShadow = !!o.recv;
  return m;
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
const grassTex = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = '#5c9a35'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 60; i++) { const r = rnd(20, 70); const gr = g.createRadialGradient(0, 0, 0, 0, 0, r); const c = Math.random() < .5 ? '80,140,40' : '110,170,60';
    gr.addColorStop(0, 'rgba(' + c + ',.35)'); gr.addColorStop(1, 'rgba(' + c + ',0)'); g.save(); g.translate(Math.random() * w, Math.random() * h); g.fillStyle = gr; g.fillRect(-r, -r, 2 * r, 2 * r); g.restore(); }
  for (let i = 0; i < 9000; i++) {
    const x = Math.random() * w, y = Math.random() * h, l = rnd(3, 10);
    g.strokeStyle = ['#4e8c2c', '#6fb043', '#3f7a24', '#82c055', '#9ccc66'][i % 5]; g.lineWidth = rnd(.6, 1.5);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd(-2.5, 2.5), y - l); g.stroke();
  }
}, [30, 25]);
const pathTex = canvasTex(512, 256, (g, w, h) => {
  g.fillStyle = '#c29a63'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 40; i++) { const r = rnd(15, 50); const gr = g.createRadialGradient(0, 0, 0, 0, 0, r); gr.addColorStop(0, Math.random() < .5 ? 'rgba(150,110,65,.35)' : 'rgba(215,180,130,.35)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.save(); g.translate(Math.random() * w, Math.random() * h); g.fillStyle = gr; g.fillRect(-r, -r, 2 * r, 2 * r); g.restore(); }
  for (let i = 0; i < 4000; i++) { g.fillStyle = ['#b18a55', '#d4b27f', '#9c7746', '#e2c697', '#8a6a40'][i % 5]; g.fillRect(Math.random() * w, Math.random() * h, rnd(.8, 2.2), rnd(.8, 2.2)); }
  for (let i = 0; i < 180; i++) { const x = Math.random() * w, y = Math.random() * h, r = rnd(1.5, 4.5);
    g.fillStyle = 'rgba(60,40,20,.35)'; g.beginPath(); g.ellipse(x + 1, y + 1.2, r, r * .75, 0, 0, 6.28); g.fill();
    g.fillStyle = ['#a39a8e', '#bdb3a5', '#8f877c', '#cfc5b6'][i % 4]; g.beginPath(); g.ellipse(x, y, r, r * .75, rnd(0, 3), 0, 6.28); g.fill(); }
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(80,130,45,.55)'); gr.addColorStop(.1, 'rgba(0,0,0,0)'); gr.addColorStop(.9, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(80,130,45,.55)');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}, [50, 1]);
// Fell (hell mit feinen Haarsträhnen) – wird mit der Fellfarbe eingefärbt
const furTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#f2f2f2'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 7000; i++) {
    const x = Math.random() * w, y = Math.random() * h, l = rnd(3, 8), v = Math.floor(rnd(150, 255));
    g.strokeStyle = 'rgba(' + v + ',' + v + ',' + v + ',.45)'; g.lineWidth = rnd(.5, 1.1);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + l, y + rnd(-1.5, 1.5)); g.stroke();
  }
}, [3, 2]);
// Blätter (graustufig, wird grün eingefärbt)
const leafTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#9a9a9a'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 1400; i++) { const v = Math.floor(rnd(90, 255)); g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
    g.save(); g.translate(Math.random() * w, Math.random() * h); g.rotate(rnd(0, 6.28)); g.beginPath(); g.ellipse(0, 0, rnd(3, 7), rnd(1.5, 3.2), 0, 0, 6.28); g.fill(); g.restore(); }
}, [2, 2]);
// Rinde
const barkTex = canvasTex(128, 256, (g, w, h) => {
  g.fillStyle = '#8a8a8a'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) { const v = Math.floor(rnd(60, 190)); g.strokeStyle = 'rgb(' + v + ',' + v + ',' + v + ')'; g.lineWidth = rnd(1, 3.5);
    const x = Math.random() * w; g.beginPath(); g.moveTo(x, Math.random() * h); g.lineTo(x + rnd(-3, 3), Math.random() * h); g.stroke(); }
}, [2, 2]);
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
const path = new THREE.Mesh(new THREE.PlaneGeometry(240, 2.7), new THREE.MeshLambertMaterial({ map: pathTex }));
path.rotation.x = -Math.PI / 2; path.position.set(20, 0.012, 0); path.receiveShadow = true; scene.add(path);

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
const rails1 = instRow(G.box(FSEG, 0.11, 0.06), WOOD, FN, FSEG, (i, x) => ({ x: x + FSEG / 2, y: 0.45, z: -2.0, rz: rnd(-.03, .03), sx: 1, sy: 1, sz: 1 }));
const rails2 = instRow(G.box(FSEG, 0.11, 0.06), WOOD, FN, FSEG, (i, x) => ({ x: x + FSEG / 2, y: 0.82, z: -2.0, rz: rnd(-.03, .03), sx: 1, sy: 1, sz: 1 }));
// Grashalme: tausende einzelne Halme, die im Wind wehen (Bewegung und Mitlaufen auf der Grafikkarte)
const BLADES = SMALL ? 1800 : 3600, BLADE_H = 0.38;
const bladeGeo = new THREE.PlaneGeometry(0.055, BLADE_H, 1, 4);
{ const pa = bladeGeo.attributes.position;
  for (let i = 0; i < pa.count; i++) { const y = pa.getY(i) + BLADE_H / 2, t = y / BLADE_H; pa.setXYZ(i, pa.getX(i) * (1 - t * 0.92), y, t * t * 0.06); }
  bladeGeo.computeVertexNormals(); }
const bladeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, side: THREE.DoubleSide });
const grassU = { uTime: { value: 0 }, uScroll: { value: 0 } };
bladeMat.onBeforeCompile = sh => {
  sh.uniforms.uTime = grassU.uTime; sh.uniforms.uScroll = grassU.uScroll;
  sh.vertexShader = 'uniform float uTime;\nuniform float uScroll;\n' + sh.vertexShader
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      float hh = position.y / ${BLADE_H.toFixed(2)};
      vec4 ip = instanceMatrix[3];
      float sw = sin(uTime * 2.1 + ip.x * 0.6 + ip.z * 1.7) + 0.5 * sin(uTime * 3.7 + ip.x * 1.3);
      transformed.x += sw * 0.05 * hh * hh;`)
    .replace('#include <project_vertex>', `vec4 mvPosition = vec4(transformed, 1.0);
      mvPosition = instanceMatrix * mvPosition;
      mvPosition.x = mod(mvPosition.x - uScroll - (${XMIN.toFixed(1)}), ${SPAN.toFixed(1)}) + (${XMIN.toFixed(1)});
      mvPosition = modelViewMatrix * mvPosition;
      gl_Position = projectionMatrix * mvPosition;`);
};
const blades = new THREE.InstancedMesh(bladeGeo, bladeMat, BLADES);
blades.frustumCulled = false;
{ const c = new THREE.Color();
  for (let i = 0; i < BLADES; i++) {
    const r = Math.random();
    const z = r < .55 ? rnd(1.5, 3.8) : r < .7 ? rnd(-1.55, -1.95) : rnd(-2.15, -6.5);
    dummy.position.set(XMIN + Math.random() * SPAN, 0, z); dummy.rotation.set(rnd(-.15, .15), rnd(0, 6.28), rnd(-.12, .12));
    const hs = rnd(.6, 1.45); dummy.scale.set(rnd(.8, 1.3), hs, 1); dummy.updateMatrix(); blades.setMatrixAt(i, dummy.matrix);
    c.setHSL(rnd(.22, .3), rnd(.45, .65), rnd(.26, .42)); blades.setColorAt(i, c);
  } }
scene.add(blades);
const flowerGeo = new THREE.IcosahedronGeometry(0.075, 0);
const flowers = instRow(flowerGeo, toon(0xffffff), 70, SPAN / 70, (i, x) => ({ x: x + rnd(0, .6), y: rnd(.12, .22), z: i % 4 ? rnd(1.7, 3.0) : rnd(-2.3, -2.9), sx: .8, sy: .6, sz: .8 }));
const tuftCol = new THREE.Color();
for (let i = 0; i < 70; i++) { tuftCol.setHex([0xff7aa8, 0xffe14d, 0xffffff, 0xe94b4b, 0xc58cff][i % 5]); flowers.setColorAt(i, tuftCol); }

/* ============================================================
   Bäume, Büsche, Hügel, Wolken, Deko
   ============================================================ */
const LEAF = [0x4f8f2e, 0x5a9a34, 0x467f28, 0x63a33c];
// unregelmäßige Laubkugeln (Verformung hängt nur von der Position ab → keine Risse)
const foliageGeos = [0, 1, 2, 3].map(v => {
  const g = new THREE.SphereGeometry(1, 22, 16), pa = g.attributes.position, p = new THREE.Vector3();
  for (let i = 0; i < pa.count; i++) {
    p.fromBufferAttribute(pa, i);
    const n = Math.sin(p.x * 5.1 + v) * Math.sin(p.y * 4.3 + 1 + v * 2) * Math.sin(p.z * 6.7 + 2) * 0.5 + Math.sin(p.x * 11 + p.z * 9 + v) * 0.12;
    p.multiplyScalar(1 + n * 0.22); pa.setXYZ(i, p.x, p.y, p.z);
  }
  g.computeVertexNormals(); return g;
});
const barkMat = new THREE.MeshStandardMaterial({ color: 0x6e4a2c, map: barkTex, bumpMap: barkTex, bumpScale: 1.2, roughness: 0.95 });
const leafMats = LEAF.map(c => new THREE.MeshStandardMaterial({ color: c, map: leafTex, bumpMap: leafTex, bumpScale: 1.5, roughness: 0.9 }));
function makeTree(big){
  const g = new THREE.Group();
  const h = big ? rnd(2.2, 2.8) : rnd(1.6, 2.1);
  g.add(mesh(G.cyl(0.13, 0.28, h, 10), barkMat, { p: [0, h / 2, 0] }));
  for (const [rz, ry] of [[0.7, 0], [-0.6, 2.2], [0.5, 4.1]]) g.add(mesh(G.cyl(0.04, 0.08, 1.0, 6), barkMat, { p: [Math.sin(rz) * .35, h - 0.2, 0], r: [0, ry, rz] }));
  const crown = new THREE.Group(); crown.position.y = h; g.add(crown);
  const lm = leafMats[Math.floor(Math.random() * leafMats.length)];
  const blobs = [[0, .8, 0, 1.25], [.85, .4, .25, .95], [-.85, .5, -.15, 1.0], [.25, 1.5, -.2, .95], [-.45, 1.2, .45, .85], [.6, 1.15, -.45, .8], [-.2, .3, .7, .75], [.1, .45, -.75, .8]];
  for (const [x, y, z, r] of blobs) crown.add(mesh(foliageGeos[Math.floor(Math.random() * 4)], lm, { p: [x, y, z], s: r, r: [rnd(0, 3), rnd(0, 3), 0] }));
  g.userData.crown = crown; g.userData.seed = rnd(0, 6);
  return g;
}
const trees = [];
function placeTree(t, x){
  t.x = x; const far = t.far;
  t.g.position.set(x, 0, far ? rnd(-20, -32) : rnd(-6.5, -13));
  const s = far ? rnd(1.2, 1.6) : rnd(.8, 1.1); t.g.scale.setScalar(s); t.g.rotation.y = rnd(0, 6);
}
for (let i = 0; i < 20; i++) {
  const far = i >= 10;
  const t = { g: makeTree(!far), far, x: 0 };
  t.g.traverse(o => { if (o.isMesh && far) o.castShadow = false; });
  placeTree(t, XMIN + (i % 10) * (SPAN / 10) + rnd(0, 4) + (far ? 3 : 0));
  scene.add(t.g); trees.push(t);
}
function makeBush(){
  const g = new THREE.Group();
  const c = leafMats[Math.floor(Math.random() * leafMats.length)];
  [[0, .38, 0, .5], [.45, .3, .1, .4], [-.45, .32, -.05, .42], [.1, .62, -.1, .38]].forEach(([x, y, z, r]) => g.add(mesh(foliageGeos[Math.floor(Math.random() * 4)], c, { p: [x, y, z], s: r })));
  const fc = [0xff7aa8, 0xffffff, 0xffe14d, 0xe94b4b][Math.floor(Math.random() * 4)];
  for (let i = 0; i < 7; i++) { const a = rnd(0, 6.28), b = rnd(.2, 1.2); g.add(mesh(flowerGeo, toon(fc), { p: [Math.cos(a) * .55, .35 + Math.sin(b) * .35, Math.sin(a) * .35 + .2], shadow: false })); }
  return g;
}
const bushes = [];
for (let i = 0; i < 10; i++) {
  const b = { g: makeBush(), x: XMIN + i * (SPAN / 10) + rnd(0, 3) };
  b.g.position.set(b.x, 0, rnd(-2.7, -3.6)); b.g.scale.setScalar(rnd(.8, 1.3)); scene.add(b.g); bushes.push(b);
}
// Bank und Laterne als Deko hinter dem Zaun
function makeBench(){
  const g = new THREE.Group(), w = toon(0x8a5a32), m = toon(0x3b3b44);
  for (let i = 0; i < 3; i++) g.add(mesh(G.box(1.6, .06, .14), w, { p: [0, .48, -.2 + i * .17], out: 1.05 }));
  for (let i = 0; i < 2; i++) g.add(mesh(G.box(1.6, .06, .12), w, { p: [0, .72 + i * .17, -.36], r: [-.15, 0, 0], out: 1.05 }));
  for (const x of [-.65, .65]) { g.add(mesh(G.box(.07, .5, .5), m, { p: [x, .25, -.05] })); g.add(mesh(G.box(.07, .5, .07), m, { p: [x, .7, -.38] })); }
  return g;
}
function makeLamp(){
  const g = new THREE.Group(), m = toon(0x2f3340);
  g.add(mesh(G.cyl(.06, .09, 2.6, 8), m, { p: [0, 1.3, 0], out: 1.08 }));
  g.add(mesh(G.cyl(.18, .12, .3, 8), m, { p: [0, 2.68, 0] }));
  g.add(mesh(G.sph(.13, 10, 8), toon(0xfff3b0, 0x6b5a10), { p: [0, 2.55, 0] }));
  return g;
}
const decos = [];
[makeBench(), makeLamp(), makeBench(), makeLamp()].forEach((g, i) => { const d = { g, x: XMIN + 8 + i * 16 }; g.position.set(d.x, 0, -3.1); scene.add(g); decos.push(d); });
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
for (let i = 0; i < 16; i++) {
  const l = new THREE.Mesh(leafGeo, new THREE.MeshLambertMaterial({ color: [0x6fbf3f, 0xe0902f, 0xc9b13a][i % 3], side: THREE.DoubleSide }));
  l.position.set(rnd(-6, 18), rnd(0, 6), rnd(-4, 2)); l.userData = { v: rnd(.4, .9), s: rnd(1, 3) }; scene.add(l); leaves.push(l);
}

/* ============================================================
   Slush – Jack Russell Terrier (realistischer, mit Gang-Animation)
   ============================================================ */
const DOGC = { white: 0xf4f1ea, tan: 0xa9581f, tanD: 0x7a3d14, nose: 0x141012, eye: 0x2a1609, pink: 0xe8798f, collar: 0xff5fa8, gold: 0xffcf3a };
const dog = { root: new THREE.Group(), ph: 0, t: 0, ear: [{ a: 0, v: 0 }, { a: 0, v: 0 }], tail: [], tailA: [0, 0, 0], prevY: 0.62, deadT: 0, land: 0, wasGround: true, legs: {} };
(function buildDog(){
  const fur = (c, b) => new THREE.MeshStandardMaterial({ color: c, map: furTex, bumpMap: furTex, bumpScale: b, roughness: 0.92 });
  const W = fur(DOGC.white, 0.6), T = fur(DOGC.tan, 0.6), TD = fur(DOGC.tanD, 0.5);
  const NOSE = new THREE.MeshStandardMaterial({ color: DOGC.nose, roughness: 0.35 });
  const EYE = new THREE.MeshStandardMaterial({ color: DOGC.eye, roughness: 0.12, metalness: 0.1 });
  const E = (sx, sy, sz) => { const g = new THREE.SphereGeometry(1, 26, 18); g.scale(sx, sy, sz); return g; };
  const add = (parent, geo, mat, p, r) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; if (p) m.position.set(...p); if (r) m.rotation.set(...r); parent.add(m); return m; };
  const root = dog.root; scene.add(root);
  const body = new THREE.Group(); body.position.y = 0.62; root.add(body); dog.body = body;
  // Rumpf (Mitte)
  add(body, E(0.3, 0.19, 0.175), W, [0, 0, 0]);
  add(body, E(0.28, 0.11, 0.183), T, [-0.06, 0.095, 0], [0, 0, 0.04]);          // brauner Sattel
  // Hinterteil (eigene Gruppe → Rücken kann sich beugen)
  const rear = new THREE.Group(); rear.position.set(-0.22, 0.01, 0); body.add(rear); dog.rear = rear;
  add(rear, E(0.21, 0.205, 0.185), W, [-0.04, 0, 0]);
  add(rear, E(0.16, 0.16, 0.191), T, [-0.08, 0.065, 0]);                        // brauner Fleck am Po
  // Brust / Schultern
  const front = new THREE.Group(); front.position.set(0.2, 0, 0); body.add(front); dog.front = front;
  add(front, E(0.21, 0.235, 0.18), W, [0.05, -0.01, 0]);
  add(front, E(0.12, 0.16, 0.12), W, [0.17, -0.06, 0], [0, 0, 0.3]);            // Vorbrust
  // Hals + Halsband
  add(front, new THREE.CylinderGeometry(0.105, 0.15, 0.26, 18), W, [0.19, 0.15, 0], [0, 0, -0.8]);
  add(front, new THREE.CylinderGeometry(0.128, 0.134, 0.05, 28, 1, true), new THREE.MeshStandardMaterial({ color: DOGC.collar, roughness: 0.5, side: THREE.DoubleSide }), [0.17, 0.11, 0], [0, 0, -0.8]);
  add(front, new THREE.CylinderGeometry(0.028, 0.028, 0.01, 18), new THREE.MeshStandardMaterial({ color: DOGC.gold, metalness: 0.85, roughness: 0.25 }), [0.25, 0.02, 0], [Math.PI / 2, 0, 0]);
  // Kopf
  const head = new THREE.Group(); head.position.set(0.31, 0.29, 0); front.add(head); dog.head = head;
  add(head, E(0.145, 0.13, 0.12), T, [0, 0, 0]);
  add(head, E(0.1, 0.07, 0.11), W, [0.07, -0.065, 0]);                          // helle Wangen / Kinn
  const muz = new THREE.CylinderGeometry(0.052, 0.078, 0.17, 20); muz.rotateZ(-Math.PI / 2);
  add(head, muz, W, [0.165, -0.045, 0]);
  add(head, E(0.058, 0.05, 0.057), W, [0.245, -0.04, 0]);
  add(head, E(0.034, 0.027, 0.04), NOSE, [0.298, -0.024, 0]);
  add(head, E(0.12, 0.022, 0.033), W, [0.075, 0.112, 0], [0, 0, -0.42]);       // weiße Blesse
  const jaw = new THREE.Group(); jaw.position.set(0.08, -0.095, 0); head.add(jaw); dog.jaw = jaw;
  add(jaw, E(0.1, 0.028, 0.055), W, [0.09, -0.004, 0]);
  dog.tongue = add(jaw, E(0.05, 0.012, 0.034), new THREE.MeshStandardMaterial({ color: DOGC.pink, roughness: 0.4 }), [0.12, -0.022, 0], [0, 0, -0.25]);
  dog.eyes = [];
  for (const z of [0.096, -0.096]) {
    const e = new THREE.Group(); e.position.set(0.1, 0.03, z); head.add(e);
    add(e, new THREE.SphereGeometry(0.025, 16, 12), EYE);
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.0075, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffffff })); hl.position.set(0.017, 0.011, z > 0 ? 0.012 : -0.012); e.add(hl);
    dog.eyes.push(e);
  }
  // Klappohren
  const es = new THREE.Shape();
  es.moveTo(0, 0); es.quadraticCurveTo(0.07, 0.05, 0.13, 0.0); es.quadraticCurveTo(0.115, -0.1, 0.045, -0.145); es.quadraticCurveTo(-0.02, -0.075, 0, 0);
  const eg = new THREE.ExtrudeGeometry(es, { depth: 0.016, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.008, bevelSegments: 2, curveSegments: 10 });
  eg.translate(-0.05, 0, -0.008);
  dog.ears = [];
  for (const z of [0.105, -0.105]) {
    const e = new THREE.Group(); e.position.set(-0.01, 0.105, z); e.rotation.set(z > 0 ? 0.42 : -0.42, 0, -0.6); head.add(e);
    const em = add(e, eg, TD); em.scale.setScalar(1.2); dog.ears.push(e);
  }
  // Beine mit Gelenken
  function limb(parent, x, y, z, segs, muscle){
    const joints = []; let p = new THREE.Group(); p.position.set(x, y, z); parent.add(p);
    for (const sg of segs) {
      const geo = new THREE.CylinderGeometry(sg.r1, sg.r0, sg.len, 14); geo.translate(0, -sg.len / 2, 0);
      add(p, geo, W); add(p, new THREE.SphereGeometry(sg.r0, 14, 10), W);
      if (!joints.length && muscle) add(p, E(...muscle.s), W, muscle.p);   // Oberschenkel-/Schultermuskel
      joints.push(p);
      const n = new THREE.Group(); n.position.y = -sg.len; p.add(n); p = n;
    }
    add(p, E(0.052, 0.03, 0.044), W, [0.024, -0.01, 0]);
    return joints;
  }
  const FL = [{ len: 0.25, r0: 0.056, r1: 0.036 }, { len: 0.17, r0: 0.036, r1: 0.03 }];
  const RL = [{ len: 0.2, r0: 0.08, r1: 0.046 }, { len: 0.2, r0: 0.046, r1: 0.034 }, { len: 0.13, r0: 0.034, r1: 0.028 }];
  const FM = { s: [0.075, 0.13, 0.062], p: [0.005, -0.05, 0] }, RM = { s: [0.11, 0.15, 0.072], p: [0.01, -0.06, 0] };
  dog.legs = {
    fl: limb(front, 0.06, -0.15, 0.09, FL, FM), fr: limb(front, 0.06, -0.15, -0.09, FL, FM),
    rl: limb(rear, -0.03, -0.1, 0.095, RL, RM), rr: limb(rear, -0.03, -0.1, -0.095, RL, RM)
  };
  // Schwanz aus 3 Gliedern
  let tp = new THREE.Group(); tp.position.set(-0.24, 0.1, 0); rear.add(tp);
  const tr = [0.034, 0.028, 0.021, 0.014];
  for (let i = 0; i < 3; i++) {
    const geo = new THREE.CylinderGeometry(tr[i + 1], tr[i], 0.11, 12); geo.translate(0, 0.055, 0);
    add(tp, geo, W); add(tp, new THREE.SphereGeometry(tr[i], 12, 8), W);
    dog.tail.push(tp);
    const n = new THREE.Group(); n.position.y = 0.11; tp.add(n); tp = n;
  }
  add(tp, new THREE.SphereGeometry(0.014, 8, 6), W);
})();

// Grundhaltung der Gelenke (Winkel um die Querachse; + = nach vorne)
const NEUTRAL = { f: [0.04, -0.04], r: [0.45, -0.95, 0.5] };
const GAIT = { rl: 0.0, rr: 0.1, fl: 0.45, fr: 0.55 }; // Vierschlag-Galopp
function gaitLeg(p, front, A, duck){
  const st = 0.38; let a, lift;
  if (p < st) { const u = p / st; a = A * (0.9 - 1.8 * u); lift = 0; }
  else { const u = (p - st) / (1 - st); a = A * (-0.9 + 1.8 * (0.5 - 0.5 * Math.cos(u * Math.PI))); lift = Math.sin(u * Math.PI); }
  if (front) {
    const base = duck ? [0.45, -1.5] : NEUTRAL.f;
    return [base[0] + a, base[1] - lift * (duck ? 0.6 : 1.7)];
  }
  const base = duck ? [1.0, -1.9, 1.2] : NEUTRAL.r;
  return [base[0] + a * 0.9, base[1] - lift * (duck ? 0.5 : 1.0) + Math.min(0, a) * 0.35, base[2] + lift * (duck ? 0.5 : 1.0)];
}
const lerpN = (a, b, k) => a + (b - a) * k;
function setLeg(j, ang, k){ for (let i = 0; i < j.length; i++) j[i].rotation.z = k >= 1 ? ang[i] : lerpN(j[i].rotation.z, ang[i], k); }

function animateDog(dt, pose, speed){
  dog.t += dt;
  const t = dog.t, L = dog.legs, b = dog.body;
  const kS = Math.min(1, dt * 14);            // weiches Überblenden
  // Landung erkennen → Einfedern
  if (P.ground && !dog.wasGround) dog.land = 1;
  dog.wasGround = P.ground; dog.land = Math.max(0, dog.land - dt * 5);
  if (pose !== 'dead') dog.deadT = 0; else dog.deadT += dt;

  let tgt = { by: 0.62, bp: 0, fr: 0, rr: 0, hx: 0.31, hy: 0.29, hp: 0, hyaw: 0, hroll: 0, earBase: -0.6, jaw: -0.25, tongue: true, squint: 0, tailUp: 0.5, wag: 9, wagAmp: 0.35 };
  if (pose === 'run' || pose === 'duck') {
    const duck = pose === 'duck';
    const freq = (duck ? 2.9 : 2.5) + speed * 0.1;
    dog.ph = (dog.ph + dt * freq) % 1;
    const ph = dog.ph, w = ph * Math.PI * 2;
    const A = duck ? 0.5 : 0.78;
    setLeg(L.rl, gaitLeg((ph + GAIT.rl) % 1, false, A, duck), 1);
    setLeg(L.rr, gaitLeg((ph + GAIT.rr) % 1, false, A, duck), 1);
    setLeg(L.fl, gaitLeg((ph + GAIT.fl) % 1, true, A, duck), 1);
    setLeg(L.fr, gaitLeg((ph + GAIT.fr) % 1, true, A, duck), 1);
    const flex = Math.cos(w);                  // Rücken zieht sich zusammen / streckt sich
    tgt.fr = -flex * (duck ? 0.04 : 0.09); tgt.rr = flex * (duck ? 0.04 : 0.1);
    tgt.bp = Math.sin(w + 0.6) * (duck ? 0.03 : 0.06);
    tgt.by = (duck ? 0.47 : 0.6) + (0.5 + 0.5 * Math.sin(w + 2.2)) * (duck ? 0.02 : 0.05);
    if (duck) { tgt.fr -= 0.32; tgt.hy = 0.19; tgt.hx = 0.34; tgt.earBase = -0.15; tgt.tailUp = 0.15; tgt.wagAmp = 0.15; }
    tgt.hp = -(tgt.bp + tgt.fr) * 0.85 + (duck ? 0.25 : 0) + Math.sin(w * 2) * 0.03;   // Kopf bleibt ruhig
    tgt.jaw = -0.38; tgt.wag = 14;
    b.position.y = tgt.by - dog.land * 0.08; b.rotation.z = tgt.bp;
    dog.front.rotation.z = tgt.fr; dog.rear.rotation.z = tgt.rr;
  } else {
    if (pose === 'jump') {
      const k = Math.max(-1, Math.min(1, P.vy / 8.4)), up = (k + 1) / 2;   // 1 = Absprung, 0 = Landeanflug
      setLeg(L.fl, [lerpN(1.05, 0.75, up), lerpN(-0.25, -1.75, up)], kS * 1.4);
      setLeg(L.fr, [lerpN(0.95, 0.65, up), lerpN(-0.35, -1.65, up)], kS * 1.4);
      setLeg(L.rl, [lerpN(1.0, -0.55, up), lerpN(-1.9, -0.55, up), lerpN(1.35, 0.25, up)], kS * 1.4);
      setLeg(L.rr, [lerpN(0.9, -0.45, up), lerpN(-1.8, -0.6, up), lerpN(1.3, 0.3, up)], kS * 1.4);
      tgt.bp = k * 0.22; tgt.fr = -0.05 * up; tgt.rr = 0.06 * up; tgt.by = 0.6;
      tgt.hp = -tgt.bp * 0.6; tgt.earBase = -0.6 + k * 0.45; tgt.jaw = -0.2; tgt.tailUp = 0.2 + up * 0.5;
    } else if (pose === 'dead') {
      // setzt sich benommen hin und schüttelt den Kopf
      const d = dog.deadT;
      setLeg(L.rl, [1.25, -2.35, 1.55], kS); setLeg(L.rr, [1.2, -2.3, 1.5], kS);
      setLeg(L.fl, [-0.5, 0.05], kS); setLeg(L.fr, [-0.45, 0.02], kS);
      tgt.by = 0.5; tgt.bp = 0.5; tgt.rr = 0.15; tgt.fr = -0.05; tgt.hp = -0.45;
      tgt.hroll = Math.sin(d * 26) * 0.4 * Math.max(0, 1 - d * 1.2);
      tgt.squint = d < 0.9 ? 1 : 0; tgt.earBase = -0.35; tgt.jaw = -0.12; tgt.tongue = d > 0.9;
      tgt.tailUp = 0.05; tgt.wag = 4; tgt.wagAmp = d > 1 ? 0.25 : 0.05;
    } else { // idle: steht, atmet, schaut sich um
      setLeg(L.fl, NEUTRAL.f, kS); setLeg(L.fr, NEUTRAL.f, kS); setLeg(L.rl, NEUTRAL.r, kS); setLeg(L.rr, NEUTRAL.r, kS);
      tgt.by = 0.62 + Math.sin(t * 2.6) * 0.004; tgt.hyaw = Math.sin(t * 0.6) * 0.35; tgt.hp = Math.sin(t * 0.9) * 0.05;
      tgt.hroll = Math.sin(t * 0.45) * 0.12; tgt.jaw = -0.3 + Math.sin(t * 5) * 0.04;
    }
    b.position.y = lerpN(b.position.y, tgt.by - dog.land * 0.08, kS); b.rotation.z = lerpN(b.rotation.z, tgt.bp, kS);
    dog.front.rotation.z = lerpN(dog.front.rotation.z, tgt.fr, kS); dog.rear.rotation.z = lerpN(dog.rear.rotation.z, tgt.rr, kS);
  }
  const h = dog.head;
  h.position.x = lerpN(h.position.x, tgt.hx, kS); h.position.y = lerpN(h.position.y, tgt.hy, kS);
  h.rotation.z = lerpN(h.rotation.z, tgt.hp, kS); h.rotation.y = lerpN(h.rotation.y, tgt.hyaw, kS * 0.5);
  h.rotation.x = pose === 'dead' ? tgt.hroll : lerpN(h.rotation.x, tgt.hroll, kS * 0.5);
  dog.jaw.rotation.z = lerpN(dog.jaw.rotation.z, tgt.jaw, kS); dog.tongue.visible = tgt.tongue;
  dog.eyes.forEach(e => e.scale.y = lerpN(e.scale.y, tgt.squint ? 0.15 : (Math.sin(t * 1.3) > 0.985 ? 0.2 : 1), Math.min(1, dt * 20)));
  // Ohren als Feder: hängen der Kopfbewegung nach
  const wy = b.position.y + P.y, vy = (wy - dog.prevY) / Math.max(dt, 1e-3); dog.prevY = wy;
  dog.ears.forEach((e, i) => {
    const s = dog.ear[i];
    const target = tgt.earBase + Math.max(-0.5, Math.min(0.5, vy * 0.05));
    s.v += ((target - s.a) * 160 - s.v * 10) * dt; s.a += s.v * dt;
    e.rotation.z = s.a; e.rotation.x = (i ? -1 : 1) * (0.42 + Math.max(0, -s.a - 0.6) * 0.3);
  });
  // Schwanz: wedelt, jedes Glied folgt dem vorherigen verzögert
  for (let i = 0; i < dog.tail.length; i++) {
    const seg = dog.tail[i];
    const wagNow = Math.sin(t * tgt.wag - i * 0.7) * tgt.wagAmp;
    const up = i === 0 ? -(0.55 - tgt.tailUp) : 0.12 + Math.sin(t * 3 - i) * 0.03;
    seg.rotation.z = lerpN(seg.rotation.z, up, Math.min(1, dt * (8 - i * 2)));
    seg.rotation.x = lerpN(seg.rotation.x, wagNow, Math.min(1, dt * 12));
  }
}

/* ============================================================
   Hindernisse & Knochen
   ============================================================ */
function makeObstacle(type){
  const g = new THREE.Group();
  let w, h, y0 = 0;
  if (type === 'hydrant') {
    const R = toon(0xd02a26, 0, { roughness: 0.42, metalness: 0.25 }), Rd = toon(0xa01c1a, 0, { roughness: 0.5, metalness: 0.3 });
    g.add(mesh(G.cyl(.24, .26, .12), Rd, { p: [0, .06, 0], out: 1.06 }));
    g.add(mesh(G.cyl(.17, .19, .5), R, { p: [0, .37, 0], out: 1.06 }));
    g.add(mesh(G.cyl(.21, .21, .07), Rd, { p: [0, .62, 0], out: 1.06 }));
    g.add(mesh(G.sph(.17, 14, 10), R, { p: [0, .66, 0], s: [1, .85, 1], out: 1.06 }));
    g.add(mesh(G.cyl(.05, .05, .1), Rd, { p: [0, .83, 0] }));
    for (const z of [.2, -.2]) g.add(mesh(G.cyl(.07, .07, .12), Rd, { p: [0, .42, z], r: [Math.PI / 2, 0, 0], out: 1.1 }));
    g.add(mesh(G.cyl(.08, .08, .12), Rd, { p: [.2, .42, 0], r: [0, 0, Math.PI / 2], out: 1.1 }));
    w = .48; h = .86;
  } else if (type === 'bush') {
    const c = leafMats[1];
    [[0, .34, 0, .4], [.32, .28, .05, .32], [-.32, .3, -.04, .33], [.05, .56, 0, .3]].forEach(([x, y, z, r]) => g.add(mesh(foliageGeos[(x * 10 | 0) & 3], c, { p: [x, y, z], s: r })));
    for (let i = 0; i < 6; i++) g.add(mesh(flowerGeo, toon([0xff7aa8, 0xffe14d, 0xffffff][i % 3]), { p: [rnd(-.4, .4), rnd(.3, .7), .3], shadow: false }));
    w = 1.0; h = .78;
  } else if (type === 'log') {
    const bark = barkMat;
    g.add(mesh(G.cyl(.27, .27, 1.3, 14), bark, { p: [0, .27, 0], r: [0, 0, Math.PI / 2], out: 1.05 }));
    for (const x of [.66, -.66]) g.add(mesh(G.cyl(.23, .23, .02, 14), toon(0xe2b77a), { p: [x, .27, 0], r: [0, 0, Math.PI / 2] }));
    g.add(mesh(G.sph(.08, 10, 6), toon(0xe84a3a), { p: [.2, .55, .1], s: [1, .5, 1] }));
    g.add(mesh(G.cyl(.025, .03, .07), toon(0xfff3dc), { p: [.2, .5, .1] }));
    w = 1.32; h = .56;
  } else if (type === 'bin') {
    const c = toon(0x3e7d58, 0, { roughness: 0.5, metalness: 0.45 }), d = toon(0x2d5f42, 0, { roughness: 0.45, metalness: 0.5 });
    g.add(mesh(G.cyl(.25, .21, .85, 16), c, { p: [0, .425, 0], out: 1.05 }));
    g.add(mesh(G.cyl(.28, .28, .07, 16), d, { p: [0, .88, 0], out: 1.06 }));
    for (let i = 0; i < 3; i++) g.add(mesh(G.cyl(.255, .235, .03, 16), d, { p: [0, .2 + i * .25, 0] }));
    w = .56; h = .92;
  } else if (type === 'fence') {
    for (const x of [-.65, .65]) g.add(mesh(G.box(.13, .82, .13), WOOD_D, { p: [x, .41, 0], out: 1.06 }));
    for (const y of [.35, .66]) g.add(mesh(G.box(1.45, .11, .07), WOOD, { p: [0, y, 0], out: 1.05 }));
    w = 1.45; h = .82;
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
const BONE = toon(DOGC.gold, 0x4a3000, { metalness: 0.75, roughness: 0.28 });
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
  scene.add(b.g); bones.push(b);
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
window.__S = S; window.__P = P; window.__cam = camera; window.__dbg = { obstacles, bones, spawnBone, getObstacle, dog };

function reset(){
  Object.assign(S, { dist: 0, score: 0, bonus: 0, bones: 0, speed: 8, gap: 9, lastMile: 0, dusk: 0, shake: 0, flash: 0 });
  Object.assign(P, { y: 0, vy: 0, ground: true, held: false, duck: false, dead: false });
  while (obstacles.length) freeObstacle(obstacles.pop());
  while (bones.length) { const b = bones.pop(); scene.remove(b.g); bonePool.push(b); }
}
function start(){
  if (S.mode === 'play') return;
  if (S.mode === 'over' && performance.now() - S.overAt < 450) return;
  reset(); S.mode = 'play'; stage.classList.remove('atstart'); stage.classList.add('playing');
  $('overlay').classList.add('hide'); $('hud').classList.remove('hide');
  if (actx && actx.state === 'suspended') actx.resume();
  currentRun = null;
  if (ONLINE && session) sb.rpc('start_run').then(({ data, error }) => { if (!error && S.mode === 'play') currentRun = data; });
}
function jump(){
  if (S.mode !== 'play') { start(); return; }
  if (P.ground && !P.duck) { P.vy = 8.4; P.ground = false; P.held = true; sfx.jump(); puff(0.2, 0, 3, 1.4); }
}
const release = () => { P.held = false; };
const setDuck = v => { P.duck = S.mode === 'play' ? v : false; };

// Eingabe
window.addEventListener('keydown', e => {
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (['Space', 'ArrowUp', 'KeyW'].includes(e.code)) { e.preventDefault(); if (!e.repeat) jump(); }
  else if (['ArrowDown', 'KeyS'].includes(e.code)) { e.preventDefault(); setDuck(true); }
  else if (e.code === 'Enter') { e.preventDefault(); if (S.mode !== 'play') start(); }
});
window.addEventListener('keyup', e => {
  if (['Space', 'ArrowUp', 'KeyW'].includes(e.code)) release();
  else if (['ArrowDown', 'KeyS'].includes(e.code)) setDuck(false);
});
let touchY = null, touchDucked = false;
stage.addEventListener('pointerdown', e => {
  if (e.target.closest('button, a, input')) return;
  e.preventDefault(); touchY = e.clientY; touchDucked = false;
  try { stage.setPointerCapture(e.pointerId); } catch (_) {}
  jump();
});
stage.addEventListener('pointermove', e => {
  if (touchY === null || S.mode !== 'play') return;
  if (e.clientY - touchY > 28) { touchDucked = true; setDuck(true); release(); }
});
const endTouch = () => { touchY = null; release(); if (touchDucked) setDuck(false); touchDucked = false; };
stage.addEventListener('pointerup', endTouch);
stage.addEventListener('pointercancel', endTouch);

function spawn(){
  const sc = S.score, types = ['hydrant', 'bush', 'log', 'hydrant', 'bin'];
  if (sc > 150) types.push('fence', 'bush');
  if (sc > 230) types.push('birdMid', 'birdLow', 'birdHigh', 'birdMid');
  const type = types[Math.floor(Math.random() * types.length)];
  const o = getObstacle(type);
  o.x = 19; o.g.position.set(o.x, o.y0, 0); o.g.rotation.y = type.startsWith('bird') ? Math.PI : rnd(-.2, .2);
  obstacles.push(o);
  // Knochen: Bogen über Bodenhindernisse, Reihe unter mittleren Vögeln
  const r = Math.random();
  if (!type.startsWith('bird') && r < 0.35) { [[-1.0, 1.25], [0, 1.85], [1.0, 1.25]].forEach(([dx, y]) => spawnBone(o.x + dx, y)); }
  else if (type === 'birdMid' && r < 0.6) { [-.7, 0, .7].forEach(dx => spawnBone(o.x + dx, 0.38)); }
  else if (r > 0.82) { [0, .8, 1.6].forEach(dx => spawnBone(o.x + 5.5 + dx, 0.55)); }
  S.gap = S.speed * 0.85 + 4 + rnd(0, S.speed * 0.65) + o.w;
}
function dogBoxes(){
  const pad = 0.07, y = P.y;
  if (P.duck && P.ground) return [[-0.5, y + 0.05, 0.62, y + 0.6], [0.5, y + 0.3, 0.98, y + 0.72]].map(b => [b[0] + pad, b[1] + pad, b[2] - pad, b[3] - pad]);
  return [[-0.5, y + 0.1, 0.56, y + 0.9], [0.42, y + 0.72, 0.9, y + 1.2]].map(b => [b[0] + pad, b[1] + pad, b[2] - pad, b[3] - pad]);
}
const hits = (a, x0, y0, x1, y1) => a[0] < x1 && a[2] > x0 && a[1] < y1 && a[3] > y0;

function showPop(text){
  const p = $('pop'); p.textContent = text;
  const v = new THREE.Vector3(0.3, P.y + 1.5, 0).project(camera);
  p.style.left = ((v.x + 1) / 2 * stage.clientWidth) + 'px'; p.style.top = ((1 - v.y) / 2 * stage.clientHeight) + 'px';
  p.classList.remove('go'); void p.offsetWidth; p.classList.add('go');
}

function update(dt){
  let move = 0;
  if (S.mode === 'play') {
    move = S.speed * dt; S.dist += move;
    const run = Math.floor(S.dist * 1.25);
    S.score = run + S.bonus;
    S.speed = Math.min(20, 8 + run / 110);
    const mile = Math.floor(S.score / 100);
    if (mile > S.lastMile) { S.lastMile = mile; S.flash = 1; sfx.point(); const h = $('hudScore'); h.classList.remove('blink'); void h.offsetWidth; h.classList.add('blink'); }
    // Physik
    if (!P.ground) {
      let g = (P.held && P.vy > 0) ? 17 : 34; if (P.duck) g += 45;
      P.vy -= g * dt; P.y += P.vy * dt;
      if (P.y <= 0) { P.y = 0; P.vy = 0; P.ground = true; puff(0.1, 0, 4, 1.6); }
    }
    S.gap -= move; if (S.gap <= 0) spawn();
    const boxes = dogBoxes();
    for (let i = obstacles.length - 1; i >= 0; i--) {
      const o = obstacles[i];
      o.x -= move * (o.type.startsWith('bird') ? 1.12 : 1);
      o.g.position.x = o.x;
      if (o.g.userData.wings) { const f = Math.sin(performance.now() / 70) * 0.7; o.g.userData.wings.forEach(w => w.pv.rotation.x = f * w.s); o.g.position.y = o.y0 + Math.sin(performance.now() / 160) * 0.04; }
      if (o.x < -8) { freeObstacle(o); obstacles.splice(i, 1); continue; }
      const x0 = o.x - o.w / 2, x1 = o.x + o.w / 2, y0 = o.y0, y1 = o.y0 + o.h;
      if (boxes.some(b => hits(b, x0, y0, x1, y1))) { gameOver(); break; }
    }
    for (let i = bones.length - 1; i >= 0; i--) {
      const b = bones[i]; b.x -= move; b.t += dt;
      b.g.position.set(b.x, b.y + Math.sin(b.t * 3) * 0.06, 0); b.inner.rotation.y += dt * 3;
      if (b.x < -8) { scene.remove(b.g); bonePool.push(b); bones.splice(i, 1); continue; }
      if (S.mode === 'play' && boxes.some(bx => hits(bx, b.x - .3, b.y - .2, b.x + .3, b.y + .2))) {
        S.bonus += 10; S.bones += 1; sfx.bone(); showPop('+10');
        scene.remove(b.g); bonePool.push(b); bones.splice(i, 1);
      }
    }
    // Staub beim Rennen
    dustT -= dt; if (P.ground && dustT <= 0) { dustT = 0.09; puff(-0.35, 0, 1); }
    // Abendstimmung ab 1000 Punkten (wechselt alle 1000)
    const tgt = Math.floor(S.score / 1000) % 2 ? 1 : 0;
    S.dusk += (tgt - S.dusk) * Math.min(1, dt * 0.6);
  } else if (S.mode === 'start') {
    move = 0;
  }
  // Deko bewegen
  grassTex.offset.x += move / (240 / 36); pathTex.offset.x += move / (240 / 60);
  for (const r of [stonesF, stonesB, slabs, posts, rails1, rails2, flowers]) updRow(r, move);
  grassU.uScroll.value += move; grassU.uTime.value += dt;
  for (const t of trees) { t.x -= move; if (t.x < XMIN - 4) placeTree(t, t.x + SPAN + 8); t.g.position.x = t.x;
    const cr = t.g.userData.crown; if (cr) { const sd = t.g.userData.seed, tt = grassU.uTime.value; cr.rotation.z = Math.sin(tt * 0.9 + sd) * 0.025; cr.rotation.x = Math.sin(tt * 0.7 + sd * 2) * 0.02; } }
  for (const b of bushes) { b.x -= move; if (b.x < XMIN) b.x += SPAN + rnd(0, 2); b.g.position.x = b.x; }
  for (const d of decos) { d.x -= move; if (d.x < XMIN) d.x += SPAN; d.g.position.x = d.x; }
  for (const h of hills) { h.position.x -= move * 0.12; if (h.position.x < -60) h.position.x += 182; }
  for (const c of clouds) { c.position.x -= move * 0.05 + dt * 0.25; if (c.position.x < -45) c.position.x += 119; }
  const now = performance.now() / 1000;
  for (const bf of butterflies) {
    const u = bf.userData; u.bx -= move + dt * 0.4; if (u.bx < XMIN) u.bx += SPAN;
    bf.position.set(u.bx + Math.sin(now * .7 + u.ph) * 1.2, u.y + Math.sin(now * 2.3 + u.ph) * 0.3, u.z);
    const f = Math.sin(now * 22 + u.ph) * 0.9; u.wl.rotation.x = f; u.wr.rotation.x = -f;
  }
  for (const l of leaves) {
    const u = l.userData; l.position.y -= u.v * dt; l.position.x -= move * 0.9 + dt * 0.6;
    l.rotation.x += dt * u.s; l.rotation.y += dt * u.s * .7;
    if (l.position.y < 0.05 || l.position.x < -8) { l.position.set(rnd(0, 20), rnd(3, 6), rnd(-4, 2)); }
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
  // Stimmung
  const k = S.dusk;
  skyMat.uniforms.top.value.copy(SKY.top).lerp(DUSK.top, k);
  skyMat.uniforms.bot.value.copy(SKY.bot).lerp(DUSK.bot, k);
  scene.fog.color.copy(skyMat.uniforms.bot.value);
  sun.color.setHex(0xfff0d2).lerp(new THREE.Color(0xffb070), k); sun.intensity = 2.5 - k * 0.7;
  hemi.intensity = 1.35 - k * 0.35;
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
function resize(){
  const fs = isFs();
  let w, h;
  if (fs) { w = window.innerWidth; h = window.innerHeight; stage.style.height = ''; }
  else {
    w = stage.clientWidth;
    h = Math.round(Math.max(230, Math.min(w < 600 ? w * 0.66 : w * 0.5, window.innerHeight * 0.66, 600)));
    stage.style.height = h + 'px';
  }
  // volle Auflösung, bei sehr großen Bildschirmen begrenzt, damit es flüssig bleibt
  const maxPx = fs ? 4.2e6 : 2.4e6;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, gfxLow ? 1 : 2, Math.sqrt(maxPx / (w * h))));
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
  let dt = (now - last) / 1000; last = now;
  if (dt > 0.05) dt = 0.05; if (dt < 0) dt = 0;
  update(dt);
  const hs = S.bones + '|' + Math.max(best, S.score) + '|' + S.score;
  if (hs !== hudCache) {
    hudCache = hs; const sc = fmtN(S.score);
    $('stScore').textContent = sc; $('stBones').textContent = S.bones;
    $('hudScore').textContent = sc; $('hudBones').textContent = S.bones; $('hudHi').textContent = fmtN(Math.max(best, S.score));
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
    $('ovScore').textContent = fmtN(S.score) + ' Punkte · ' + S.bones + ' Knochen';
    $('ovRec').hidden = !newRec; $('ovPlayTxt').textContent = 'NOCHMAL'; $('ovSub').textContent = 'oder Leertaste drücken';
    if (ONLINE && !session) { const b = twitchButton('Anmelden & in die Top 10'); b.style.width = 'auto'; extra.appendChild(b); }
  }
}
function gameOver(){
  S.mode = 'over'; S.overAt = performance.now(); P.dead = true; S.shake = 1; sfx.hit();
  P.duck = false; stage.classList.remove('playing');
  if (navigator.vibrate) { try { navigator.vibrate(80); } catch (_) {} }
  const newRec = S.score > best;
  if (newRec) { best = S.score; LS.set('slush_best', best); }
  const loc = LS.get('slush_local', []); loc.push({ s: S.score, d: Date.now(), b: S.bones }); LS.set('slush_local', loc.slice(-300));
  const fall = () => { if (P.y > 0) { P.y = Math.max(0, P.y - 0.08); requestAnimationFrame(fall); } };
  fall();
  setTimeout(() => showOverlay('over', newRec), 350);
  renderAccount(); renderLocalBoard();
  submit(S.score);
}
$('overlay').addEventListener('click', e => { if (!e.target.closest('button') || e.target.closest('#ovPlay')) start(); });

/* ---------- Touch-Knöpfe ---------- */
function holdBtn(el, down, up){
  el.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); el.classList.add('on'); try { el.setPointerCapture(e.pointerId); } catch (_) {} down(); });
  const end = e => { e.stopPropagation(); el.classList.remove('on'); up(); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('click', e => e.stopPropagation());
}
holdBtn($('btnJump'), jump, release);
holdBtn($('btnDuck'), () => { setDuck(true); release(); }, () => setDuck(false));
showOverlay('start');

/* ---------- Einstellungen & Navigation ---------- */
const dlg = $('settings');
function setGfx(low){
  gfxLow = low; LS.set('slush_gfx_low', low);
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
  $('resetIn').textContent = M.daysLeft === 0 ? 'Reset heute Nacht' : M.daysLeft === 1 ? 'Reset in 1 Tag' : 'Reset in ' + M.daysLeft + ' Tagen';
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
  acc.appendChild(row('Dein Rang', myRank ? '#' + myRank : '–'));
  acc.appendChild(row('Rekord auf diesem Gerät', fmtN(best)));
}
async function submit(score){
  const run = currentRun; currentRun = null;
  if (!ONLINE || !session || !run || score <= myServerBest) return;
  const { data, error } = await sb.rpc('submit_score', { p_run: run, p_score: score });
  if (error) { $('lbStatus').textContent = 'Punkte konnten nicht gespeichert werden: ' + error.message; return; }
  myServerBest = Math.max(myServerBest, +data || 0);
  await loadRank(); renderAccount(); loadBoard();
}
let myRank = 0;
async function loadMyBest(){
  if (!ONLINE || !session) { myServerBest = 0; myRank = 0; updRank(); return; }
  const { data } = await sb.from('monthly_scores').select('score').eq('user_id', session.user.id).eq('month', months().cur).maybeSingle();
  myServerBest = data ? data.score : 0;
  await loadRank();
}
async function loadRank(){
  myRank = 0;
  if (ONLINE && session && myServerBest > 0) {
    const { count, error } = await sb.from('monthly_scores').select('user_id', { count: 'exact', head: true }).eq('month', months().cur).gt('score', myServerBest);
    if (!error) myRank = (count || 0) + 1;
  }
  updRank();
}
function updRank(){ $('stRank').textContent = myRank ? '#' + myRank : '–'; }
const CROWN = '<svg viewBox="0 0 24 24"><path fill="#ffc83d" stroke="#8a5a00" stroke-width="1.2" d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/></svg>';
const MEDAL = c => '<svg viewBox="0 0 24 24"><path fill="#3f63c9" d="M8 2h3l2 6h-3zm5 0h3l-2 6h-3z"/><circle cx="12" cy="15" r="6.5" fill="' + c + '" stroke="rgba(0,0,0,.35)" stroke-width="1.2"/></svg>';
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
    const sc = el('span', 'sc', fmtN(r.score)); sc.appendChild(el('small', null, 'PTS')); li.appendChild(sc);
    ol.appendChild(li);
  });
}
const EMPTY_CUR = 'Noch keine Einträge in diesem Monat – sei die oder der Erste!';
const EMPTY_PREV = 'Im letzten Monat gab es keine Einträge.';
function renderLocalBoard(){
  const loc = LS.get('slush_local', []);
  const fmt = x => new Date(x.d).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' · ' + new Date(x.d).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  renderRows('top2', loc.slice().sort((a, b) => b.s - a.s).slice(0, 10).map(x => ({ name: fmt(x), score: x.s })), null, 'Noch keine Läufe auf diesem Gerät.');
}
let loading = false, prevLoadedFor = null;
async function fetchMonth(month){
  const { data, error } = await sb.from('monthly_scores').select('user_id,name,avatar_url,score')
    .eq('month', month).order('score', { ascending: false }).order('updated_at', { ascending: true }).limit(10);
  if (error) throw error;
  return (data || []).map(r => ({ user_id: r.user_id, name: r.name, avatar: r.avatar_url || '', score: r.score }));
}
async function loadBoard(){
  renderMonthHeads(); renderLocalBoard();
  if (!ONLINE) {
    renderRows('top0', [], null, 'Online-Bestenliste nicht verfügbar.');
    renderRows('top1', [], null, 'Online-Bestenliste nicht verfügbar.');
    return;
  }
  if (loading) return; loading = true;
  const M = months();
  const timer = setTimeout(() => { $('lbStatus').textContent = 'Bestenliste lädt gerade langsam …'; }, 8000);
  try {
    const myId = session && session.user.id;
    renderRows('top0', await fetchMonth(M.cur), myId, EMPTY_CUR);
    if (prevLoadedFor !== M.prev + '|' + (myId || '')) {
      renderRows('top1', await fetchMonth(M.prev), myId, EMPTY_PREV);
      prevLoadedFor = M.prev + '|' + (myId || '');
    }
    $('lbStatus').textContent = '';
  } catch (e) {
    $('lbStatus').textContent = 'Bestenliste nicht erreichbar.';
  } finally { clearTimeout(timer); loading = false; }
}
async function onSession(s){ session = s; await loadMyBest(); renderAccount(); loadBoard(); }
renderMonthHeads();
if (ONLINE) {
  sb.auth.getSession().then(({ data }) => onSession(data.session));
  sb.auth.onAuthStateChange((evt, s) => { if (evt === 'SIGNED_IN' || evt === 'SIGNED_OUT') onSession(s); });
  let lastMonth = months().cur;
  setInterval(async () => {
    if (document.hidden || S.mode === 'play') return;
    const cur = months().cur;
    if (cur !== lastMonth) { lastMonth = cur; await loadMyBest(); renderAccount(); }
    loadBoard();
  }, 30000);
} else { renderAccount(); loadBoard(); }

/* ============================================================
   App (PWA)
   ============================================================ */
let topLevel = true; try { topLevel = window.top === window; } catch (_) { topLevel = false; }
if ('serviceWorker' in navigator && location.protocol === 'https:' && topLevel) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
