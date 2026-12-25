-- NoobMAIN Slush Runner – Datenbank für die globale Top 10 (Version 4: monatlich, abgesichert, mit Knochen-Top-10)
-- Einmal komplett im Supabase "SQL Editor" ausführen. Kann auch erneut ausgeführt werden.

-- ===== Tabellen =====
-- Monatliche Bestenliste: ein Eintrag pro Spieler und Monat.
-- Monat = deutsche Zeit (Europe/Berlin), Reset am 1. um 0:00 Uhr.
-- Vergangene Monate bleiben gespeichert, können aber nicht mehr verändert werden,
-- weil Punkte immer nur in den aktuellen Monat geschrieben werden (Server-Uhr).
create table if not exists public.monthly_scores (
  user_id    uuid not null references auth.users(id) on delete cascade,
  month      date not null,
  name       text not null,
  avatar_url text,
  score      integer not null check (score >= 0 and score < 1000000),
  updated_at timestamptz not null default now(),
  primary key (user_id, month)
);
create index if not exists monthly_scores_rank_idx on public.monthly_scores (month, score desc, updated_at asc);

-- Falls schon die alte Tabelle "scores" (Version 1/2) existiert: Daten übernehmen und alte Tabelle entfernen
do $$
begin
  if to_regclass('public.scores') is not null then
    insert into public.monthly_scores (user_id, month, name, avatar_url, score, updated_at)
    select user_id, date_trunc('month', updated_at at time zone 'Europe/Berlin')::date, name, avatar_url, score, updated_at
      from public.scores
    on conflict do nothing;
    drop table public.scores;
  end if;
end $$;

-- Jede Spielrunde bekommt vom Server eine Startzeit. Nur damit kann man Punkte abgeben.
create table if not exists public.runs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  used       boolean not null default false
);
create index if not exists runs_user_idx on public.runs (user_id, started_at desc);

-- ===== Zugriffsrechte =====
alter table public.monthly_scores enable row level security;
alter table public.runs   enable row level security;

-- Bestenliste: alle dürfen LESEN. Es gibt absichtlich keine Regel zum Schreiben,
-- Ändern oder Löschen – das geht nur über die Funktionen unten (oder durch dich im Dashboard).
drop policy if exists "Bestenliste lesen" on public.monthly_scores;
create policy "Bestenliste lesen" on public.monthly_scores for select using (true);
-- runs: gar keine Regel → niemand kann direkt darauf zugreifen.

revoke insert, update, delete, truncate on public.monthly_scores from anon, authenticated;
revoke all on public.runs from anon, authenticated;

-- ===== Hilfsfunktion: Twitch-Daten des angemeldeten Spielers =====
-- Kommt aus auth.identities (direkt von Twitch, vom Spieler NICHT änderbar),
-- nicht aus user_metadata (das könnte jeder Spieler selbst umschreiben).
create or replace function public._twitch_profile(out p_name text, out p_avatar text)
language sql stable security definer set search_path = public as $$
  select left(coalesce(identity_data->>'nickname', identity_data->>'name', identity_data->>'full_name',
                       identity_data->>'preferred_username'), 25),
         coalesce(identity_data->>'avatar_url', identity_data->>'picture')
    from auth.identities
   where user_id = auth.uid() and provider = 'twitch'
   limit 1;
$$;
revoke all on function public._twitch_profile() from public, anon, authenticated;

-- ===== Runde starten =====
create or replace function public.start_run()
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text; v_avatar text;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  select p_name, p_avatar into v_name, v_avatar from public._twitch_profile();
  if v_name is null then raise exception 'Nur mit Twitch-Konto möglich'; end if;
  -- Bremse gegen Spam: höchstens eine neue Runde pro Sekunde
  if exists (select 1 from runs where user_id = auth.uid() and started_at > now() - interval '1 second') then
    raise exception 'Zu viele Runden';
  end if;
  delete from runs where user_id = auth.uid() and (used or started_at < now() - interval '6 hours');
  insert into runs (user_id) values (auth.uid()) returning id into v_id;
  return v_id;
end $$;

-- ===== Punkte abgeben =====
create or replace function public.submit_score(p_run uuid, p_score integer)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_start timestamptz; v_secs numeric; v_name text; v_avatar text; v_best integer;
        v_month date := date_trunc('month', now() at time zone 'Europe/Berlin')::date;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_score is null or p_score < 0 or p_score > 999999 then raise exception 'Ungültige Punktzahl'; end if;

  select p_name, p_avatar into v_name, v_avatar from public._twitch_profile();
  if v_name is null then raise exception 'Nur mit Twitch-Konto möglich'; end if;

  -- Runde muss vom Server gestartet, vom selben Spieler und noch unbenutzt sein
  select started_at into v_start from runs
   where id = p_run and user_id = auth.uid() and not used
   for update;
  if not found then raise exception 'Ungültige Runde'; end if;
  update runs set used = true where id = p_run;

  -- Plausibilität: Laufen bringt max. ca. 25 Punkte pro Sekunde, Knochen kommen dazu.
  v_secs := extract(epoch from (now() - v_start));
  if v_secs > 3 * 3600 then raise exception 'Runde abgelaufen'; end if;
  if p_score > v_secs * 45 + 60 then raise exception 'Punktzahl nicht plausibel'; end if;

  insert into monthly_scores (user_id, month, name, avatar_url, score)
  values (auth.uid(), v_month, v_name, v_avatar, p_score)
  on conflict (user_id, month) do update set
    name       = excluded.name,
    avatar_url = excluded.avatar_url,
    updated_at = case when excluded.score > monthly_scores.score then now() else monthly_scores.updated_at end,
    score      = greatest(monthly_scores.score, excluded.score)
  returning score into v_best;
  return v_best;
end $$;

-- Alte Version der Funktion (aus Version 1) entfernen, falls vorhanden
drop function if exists public.submit_score(integer);

revoke all on function public.start_run()                  from public, anon;
revoke all on function public.submit_score(uuid, integer)  from public, anon;
grant execute on function public.start_run()                 to authenticated;
grant execute on function public.submit_score(uuid, integer) to authenticated;

-- ===== Version 4: Knochen-Top-10 (alle Knochen eines Monats werden zusammengezählt) =====
alter table public.monthly_scores add column if not exists bones integer not null default 0 check (bones >= 0);
create index if not exists monthly_scores_bones_idx on public.monthly_scores (month, bones desc);

drop function if exists public.submit_score(uuid, integer);

create or replace function public.submit_score(p_run uuid, p_score integer, p_bones integer default 0)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_start timestamptz; v_secs numeric; v_name text; v_avatar text; v_best integer;
        v_month date := date_trunc('month', now() at time zone 'Europe/Berlin')::date;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_score is null or p_score < 0 or p_score > 999999 then raise exception 'Ungültige Punktzahl'; end if;
  if p_bones is null or p_bones < 0 or p_bones * 10 > p_score then raise exception 'Ungültige Knochenzahl'; end if;
  select p_name, p_avatar into v_name, v_avatar from public._twitch_profile();
  if v_name is null then raise exception 'Nur mit Twitch-Konto möglich'; end if;
  select started_at into v_start from runs
   where id = p_run and user_id = auth.uid() and not used
   for update;
  if not found then raise exception 'Ungültige Runde'; end if;
  update runs set used = true where id = p_run;
  v_secs := extract(epoch from (now() - v_start));
  if v_secs > 3 * 3600 then raise exception 'Runde abgelaufen'; end if;
  if p_score > v_secs * 45 + 60 then raise exception 'Punktzahl nicht plausibel'; end if;
  if p_bones > v_secs * 4 + 6 then raise exception 'Knochenzahl nicht plausibel'; end if;
  insert into monthly_scores (user_id, month, name, avatar_url, score, bones)
  values (auth.uid(), v_month, v_name, v_avatar, p_score, p_bones)
  on conflict (user_id, month) do update set
    name       = excluded.name,
    avatar_url = excluded.avatar_url,
    updated_at = case when excluded.score > monthly_scores.score then now() else monthly_scores.updated_at end,
    score      = greatest(monthly_scores.score, excluded.score),
    bones      = monthly_scores.bones + excluded.bones
  returning score into v_best;
  return v_best;
end $$;

revoke all on function public.submit_score(uuid, integer, integer) from public, anon;
grant execute on function public.submit_score(uuid, integer, integer) to authenticated;
-- Version 5: IRL-Schritte (Monatssumme aus Health Connect, nur über abgesicherte Funktion)
alter table public.monthly_scores add column if not exists steps integer not null default 0 check (steps >= 0 and steps <= 3000000);
create index if not exists monthly_scores_steps_idx on public.monthly_scores (month, steps desc);

create or replace function public.submit_steps(p_month date, p_steps integer)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_now date := (now() at time zone 'Europe/Berlin')::date;
        v_cur date := date_trunc('month', now() at time zone 'Europe/Berlin')::date;
        v_days integer; v_name text; v_avatar text; v_steps integer;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_steps is null or p_steps < 0 then raise exception 'Ungültige Schrittzahl'; end if;
  if p_month = v_cur then
    v_days := extract(day from v_now)::integer;
  elsif p_month = (v_cur - interval '1 month')::date and v_now < v_cur + 3 then
    -- Nachmelden des Vormonats nur in den ersten 3 Tagen des neuen Monats
    v_days := extract(day from (v_cur - 1))::integer;
  else
    raise exception 'Monat nicht erlaubt';
  end if;
  if p_steps > v_days * 70000 then raise exception 'Schrittzahl nicht plausibel'; end if;
  select p_name, p_avatar into v_name, v_avatar from public._twitch_profile();
  if v_name is null then raise exception 'Nur mit Twitch-Konto möglich'; end if;
  insert into monthly_scores (user_id, month, name, avatar_url, score, steps)
  values (auth.uid(), p_month, v_name, v_avatar, 0, p_steps)
  on conflict (user_id, month) do update set
    name       = excluded.name,
    avatar_url = excluded.avatar_url,
    steps      = greatest(monthly_scores.steps, excluded.steps)
  returning steps into v_steps;
  return v_steps;
end $$;

revoke all on function public.submit_steps(date, integer) from public, anon;
grant execute on function public.submit_steps(date, integer) to authenticated;
