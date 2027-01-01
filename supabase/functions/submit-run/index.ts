// Prüf-Funktion: spielt jede gemeldete Runde mit den aufgezeichneten Eingaben nach
// und trägt nur das Ergebnis ein, das dabei wirklich herauskommt.
import { createClient } from 'npm:@supabase/supabase-js@2';
import * as SIM from './sim.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const fail = (msg: string, status = 400) => json({ error: msg }, status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('Nur POST', 405);
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u, error: ue } = await admin.auth.getUser(jwt);
    if (ue || !u?.user) return fail('Nicht angemeldet', 401);
    const uid = u.user.id;

    const raw = await req.text();
    if (raw.length > 400000) return fail('Runde zu groß');
    const b = JSON.parse(raw);
    if (b.v !== SIM.VERSION) return fail('Neue Spielversion – bitte das Spiel neu laden.');
    if (typeof b.run !== 'string' || !UUID.test(b.run)) return fail('Ungültige Runde');
    const steps = b.steps, seedAt = b.seedAt, inp = b.inputs;
    if (!Number.isInteger(steps) || steps < 1 || steps > SIM.MAX_STEPS) return fail('Ungültige Rundenlänge');
    if (!Number.isInteger(seedAt) || seedAt < 0 || seedAt > SIM.SEED_LIMIT) return fail('Ungültiger Rundenstart');
    if (!Array.isArray(inp) || inp.length % 2 || inp.length > 80000) return fail('Ungültige Eingaben');
    for (let i = 0, prev = 0; i < inp.length; i += 2) {
      const st = inp[i], k = inp[i + 1];
      if (!Number.isInteger(st) || st < prev || st > steps || (k !== 1 && k !== 2)) return fail('Ungültige Eingaben');
      prev = st;
    }

    // Runde einlösen (geht pro Runde nur einmal) und Startwert holen
    const { data: cr, error: ce } = await admin.rpc('claim_run', { p_user: uid, p_run: b.run });
    if (ce) return fail(ce.message.includes('abgelaufen') ? 'Runde abgelaufen' : 'Ungültige Runde');
    const row = Array.isArray(cr) ? cr[0] : cr;
    // Die Runde kann nicht länger gedauert haben als seit dem Start vergangen ist
    if (steps * SIM.DT > Number(row.o_secs) + 3) return fail('Runde nicht plausibel (Zeit)');

    const s = SIM.replay(Number(row.o_seed), seedAt, steps, inp);
    if (!s.dead) return fail('Runde nicht plausibel');
    if (s.score <= 0 && s.bones <= 0) return json({ best: 0, score: 0, bones: 0 });

    const { data: best, error: re } = await admin.rpc('record_score', { p_user: uid, p_score: s.score, p_bones: s.bones });
    if (re) return fail(re.message.includes('Twitch') ? 'Nur mit Twitch-Konto möglich' : 'Speichern fehlgeschlagen', 500);
    return json({ best, score: s.score, bones: s.bones, claimed: { score: b.score, bones: b.bones } });
  } catch (_e) {
    return fail('Ungültige Anfrage');
  }
});
