// Spielregeln von NoobMAIN Slush Runner.
// Diese Datei läuft identisch im Browser (Spiel) und auf dem Server (Prüfung jeder Runde).
// Alles, was über Punkte, Snacks und Tod entscheidet, steht NUR hier.
// WICHTIG: Nach jeder Änderung hier VERSION erhöhen und die Edge Function „submit-run“
// mit dieser Datei neu hochladen, sonst werden Runden abgelehnt.

export const VERSION = 1;
export const DT = 1 / 120;                // fester Rechentakt: 120 Schritte pro Sekunde
export const MAX_STEPS = 45 * 60 * 120;   // längstens 45 Minuten pro Runde
export const SEED_LIMIT = 600;            // Startwert muss in den ersten 5 Sekunden ankommen

const SIZES = {
  hydrant: [.48, .86], bush: [1.0, .78], log: [.62, .66], bin: [.56, .92], fence: [.34, .92],
  hurdle: [.28, .8], cone: [.46, .74], planter: [.66, .76],
  birdLow: [.7, .45], birdMid: [.7, .45], birdHigh: [.7, .45],
};
const BIRD_Y = { birdLow: 0.2, birdMid: 0.8, birdHigh: 1.65 };

// kleiner, exakt reproduzierbarer Zufallsgenerator (mulberry32)
function rng32(seed){
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Tempo auf 6 Nachkommastellen runden, damit alle Browser exakt gleich rechnen
const q6 = v => Math.round(v * 1e6) / 1e6;

export function createSim(){
  return {
    step: 0, dist: 0, pdist: 0, score: 0, bonus: 0, bones: 0, speed: 8, gap: 9,
    y: 0, py: 0, vy: 0, ground: true, held: false, dead: false,
    obs: [], snacks: [], nextId: 1,
    rand: rng32(0x5EED5EED),   // bis der Startwert vom Server da ist (nur die ersten Sekunden)
    seeded: false, seedAt: -1,
    ev: [],                    // Ereignisse für Ton und Effekte (auf dem Server null)
  };
}
export function setSeed(s, seed){
  if (s.seeded) return;
  s.rand = rng32(Number(seed)); s.seeded = true; s.seedAt = s.step;
}
const emit = (s, e) => { if (s.ev) s.ev.push(e); };

export function press(s){
  if (!s.dead && s.ground) { s.vy = 8.4; s.ground = false; s.held = true; emit(s, ['jump']); }
}
export function release(s){ s.held = false; }

function addSnack(s, x, y){ s.snacks.push({ id: s.nextId++, x, px: x, y }); }

function spawn(s){
  const sc = s.score, types = ['hydrant', 'bush', 'log', 'hydrant', 'bin', 'cone'];
  if (sc > 120) types.push('hurdle', 'planter');
  if (sc > 150) types.push('fence', 'bush', 'log');
  if (sc > 230) types.push('birdMid', 'birdLow', 'birdHigh', 'birdMid');
  const type = types[Math.floor(s.rand() * types.length)];
  const [w, h] = SIZES[type];
  const o = { id: s.nextId++, type, x: 19, px: 19, w, h, y0: BIRD_Y[type] || 0 };
  s.obs.push(o);
  // Snacks: Bogen über Bodenhindernisse und mittlere Vögel, Reihe unter hohen Vögeln
  const r = s.rand(), bird = type.startsWith('bird');
  if (!bird && r < 0.35) { for (const [dx, y] of [[-1.0, 1.25], [0, 1.85], [1.0, 1.25]]) addSnack(s, o.x + dx, y); }
  else if (type === 'birdMid' && r < 0.4) { for (const [dx, y] of [[-1.0, 1.7], [0, 2.05], [1.0, 1.7]]) addSnack(s, o.x + dx, y); }
  else if (type === 'birdHigh' && r < 0.6) { for (const dx of [-.7, 0, .7]) addSnack(s, o.x + dx, 0.45); }
  else if (r > 0.82) { for (const dx of [0, .8, 1.6]) addSnack(s, o.x + 5.5 + dx, 0.55); }
  s.gap = s.speed * 0.85 + 4 + s.rand() * (s.speed * 0.65) + w;
}

const hits = (a, x0, y0, x1, y1) => a[0] < x1 && a[2] > x0 && a[1] < y1 && a[3] > y0;

// ein Rechenschritt (1/120 Sekunde)
export function step(s){
  if (s.dead) return;
  s.step++;
  s.pdist = s.dist; s.py = s.y;
  const move = s.speed * DT; s.dist += move;
  const run = Math.floor(s.dist * 1.25);
  s.score = run + s.bonus;
  s.speed = q6(8 + 9 * (1 - Math.exp(-run / 1800)));   // wird langsam schneller, aber nie zu schnell
  if (!s.ground) {
    const g = (s.held && s.vy > 0) ? 17 : 34;          // länger halten = höher springen
    s.vy -= g * DT; s.y += s.vy * DT;
    if (s.y <= 0) { s.y = 0; s.vy = 0; s.ground = true; emit(s, ['land']); }
  }
  s.gap -= move; if (s.gap <= 0) spawn(s);
  const y = s.y;
  const boxes = [[-0.43, y + 0.17, 0.49, y + 0.83], [0.49, y + 0.79, 0.83, y + 1.13]];
  for (let i = s.obs.length - 1; i >= 0; i--) {
    const o = s.obs[i];
    o.px = o.x; o.x -= move * (o.type.startsWith('bird') ? 1.12 : 1);
    if (o.x < -8) { s.obs.splice(i, 1); continue; }
    const x0 = o.x - o.w / 2, x1 = o.x + o.w / 2, y0 = o.y0, y1 = o.y0 + o.h;
    if (hits(boxes[0], x0, y0, x1, y1) || hits(boxes[1], x0, y0, x1, y1)) { s.dead = true; emit(s, ['die']); return; }
  }
  for (let i = s.snacks.length - 1; i >= 0; i--) {
    const b = s.snacks[i];
    b.px = b.x; b.x -= move;
    if (b.x < -8) { s.snacks.splice(i, 1); continue; }
    if (hits(boxes[0], b.x - .3, b.y - .2, b.x + .3, b.y + .2) || hits(boxes[1], b.x - .3, b.y - .2, b.x + .3, b.y + .2)) {
      s.bonus += 10; s.bones += 1; emit(s, ['snack', b.id]); s.snacks.splice(i, 1);
    }
  }
}

// Runde mit aufgezeichneten Eingaben nachspielen (Server)
// inputs = [Schritt, Art, Schritt, Art, …]  Art 1 = gedrückt, 2 = losgelassen
export function replay(seed, seedAt, steps, inputs, extra = 240){
  const s = createSim(); s.ev = null;
  let k = 0;
  while (!s.dead && s.step < steps + extra) {
    if (s.step === seedAt) setSeed(s, seed);
    while (k < inputs.length && inputs[k] === s.step) { if (inputs[k + 1] === 1) press(s); else release(s); k += 2; }
    step(s);
  }
  return s;
}
