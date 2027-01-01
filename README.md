# NoobMAIN Slush Runner

3D-Laufspiel für die Community von twitch.tv/pakluma: Renn mit Slush, dem Jack Russell, durch den Park und sammle goldene Snacks.
Spielbar im Browser und als App (Handy und PC), mit Twitch-Login und monatlicher globaler Top 10.

## Inhalt

| Datei | Wofür |
|---|---|
| `index.html` | Die Seite (Spielfeld, Konto, Top 10) |
| `app.js` | Das 3D-Spiel und die Online-Funktionen |
| `vendor/` | Mitgelieferte Bibliotheken (3D-Grafik, Supabase) und Schrift „Fredoka“ – keine fremden Server nötig |
| `title.jpg` | Dein Titelbild für den Startbildschirm |
| `slush-dog.png`, `slush-rig.json` | Slush als gezeichnete Figur aus deinem Titelbild und die Daten für seine Bewegung (Beine, Schwanz, Kopf, Ohren) |
| `game-logo.png` | Das freigestellte Spiel-Logo, das im Vollbild oben angezeigt wird |
| `config.js` | Hier kommen deine 2 Supabase-Werte rein |
| `supabase-setup.sql` | Legt die Bestenliste in der Datenbank an |
| `logo.jpg` | Dein Pakluma-Logo (Kopfzeile und Startbildschirm) |
| `manifest.json`, `sw.js`, `icons/` | Machen das Spiel installierbar (App) und offline spielbar |

Ohne Einrichtung läuft das Spiel trotzdem, dann aber nur mit einer Bestenliste auf dem eigenen Gerät.

---

## 1. Supabase einrichten (Datenbank + Login, kostenlos)

1. Auf https://supabase.com mit GitHub (Pakluma) anmelden → **New project** (Region: Frankfurt).
2. Links **SQL Editor** → **New query** → den kompletten Inhalt von `supabase-setup.sql` einfügen → **Run**.
3. Links **Project Settings → API**: kopiere **Project URL** und den **anon public** Key in die `config.js`.
   Den `service_role` Key auf keinen Fall eintragen.

## 2. Twitch-Login aktivieren

1. In Supabase: **Authentication → Sign In / Providers → Twitch**. Dort steht die **Callback URL**
   (z. B. `https://abcdefgh.supabase.co/auth/v1/callback`). Kopieren.
2. Auf https://dev.twitch.tv/console/apps → **Register Your Application**
   - Name: `NoobMAIN Slush Run`
   - OAuth Redirect URL: die Callback URL aus Schritt 1
   - Kategorie: Game Integration · Client-Typ: Confidential
3. **Client ID** und **Client Secret** (neu erzeugen) in Supabase beim Twitch-Provider eintragen → aktivieren → speichern.
4. In Supabase unter **Authentication → URL Configuration**:
   - **Site URL**: `https://pakluma.github.io/NoobMAIN_Slush-Run/`
   - Unter **Redirect URLs** dieselbe Adresse hinzufügen.

## 3. Online stellen mit GitHub Pages

1. Auf GitHub ein öffentliches Repository `NoobMAIN_Slush-Run` (ist schon angelegt).
2. **Add file → Upload files** → alle Dateien aus diesem Ordner hochladen (inkl. Ordner `icons`).
3. **Settings → Pages** → Source: *Deploy from a branch* → Branch `main`, Ordner `/ (root)` → Save.
4. Nach 1–2 Minuten läuft das Spiel unter `https://pakluma.github.io/NoobMAIN_Slush-Run/`.

Diesen Link kannst du z. B. als `!slush` Befehl in StreamElements eintragen.

## 4. Als App

### Android-APK (baut GitHub automatisch)
Im Ordner `.github/workflows` liegt die Datei `build-apk.yml`. Sobald sie in deinem Repo ist, baut GitHub
bei jedem Hochladen automatisch eine neue APK.

1. Wichtig: Der Ordner `.github` ist versteckt und wird beim Hochladen per Drag & Drop oft vergessen.
   Sicherer: Auf GitHub **Add file → Create new file**, als Namen `.github/workflows/build-apk.yml` eintippen
   und den Inhalt der Datei hineinkopieren → **Commit changes**.
2. Unter **Actions** siehst du den Bau („APK bauen“), er dauert ca. 5 Minuten.
3. Danach liegt die App unter **Releases** als `Slush-Runner.apk`. Fester Link für deine Zuschauer, z. B. für einen `!app`-Befehl:
   `https://github.com/Pakluma/NoobMAIN_Slush-Run/releases/latest/download/Slush-Runner.apk`
4. Installieren: APK aufs Handy laden, öffnen, „Installation aus unbekannten Quellen“ erlauben.

Die App lädt immer die aktuelle Version des Spiels von deiner GitHub-Seite. Änderst du das Spiel,
haben alle sofort die neue Version – ohne neue APK. Die App braucht dafür Internet.

### Ohne APK
- **Android (Chrome):** Seite öffnen → Menü ⋮ → **App installieren**.
- **iPhone (Safari):** Teilen-Symbol → **Zum Home-Bildschirm** (eine APK gibt es für iPhone nicht).
- **PC (Chrome/Edge):** Installations-Symbol rechts in der Adressleiste.

## Steuerung

- Am Handy: runde Knöpfe DUCK (links) und JUMP (rechts) im Spielfeld, dazu Tippen und Wischen.
- Einstellungen (Zahnrad): Ton, Grafik „Schön“/„Flüssig“ (für ältere Handys), Vollbild, Abmelden.

- Vollbild: Knopf unten rechts im Spielfeld oder Taste F (nochmal drücken oder Esc zum Beenden).
  Am Handy dreht sich das Bild dabei, wenn möglich, automatisch ins Querformat.

- Springen: Leertaste / ↑ / W / Tippen (gedrückt halten = höher springen)
- Musik: Noten-Knopf oben → Fröhlich, EDM, Düster oder Aus (eigene Kompositionen, nahtlose Loops). Lautsprecher-Knopf = Soundeffekte.
- Goldene Snacks einsammeln: je +10 Punkte. Sie hängen oft im Bogen über Hindernissen oder unter Vögeln.
- Tag & Nacht: Alle 1000 Punkte wechseln Tag und Nacht. 1. Nacht ruhig, 2. Nacht leichter Regen, ab der 3. Nacht Sturm mit Blitz und Donner, der mit jeder weiteren Nacht heftiger und nebliger wird (volle Stärke ab der 7. Nacht).
- Jahreszeiten: Tag 1 Frühling (Kirschblüten), Tag 2 Sommer (Strandkörbe), Tag 3 Herbst (Laub, Kürbisse), Tag 4 Winter (Schnee, Schneemänner), dann von vorn. Gewechselt wird mitten in der Nacht. Sonne bzw. Mond wandern von links nach rechts über den Himmel –
  daran sieht man, wie weit es bis zum nächsten Wechsel ist. Morgen- und Abendrot, nachts Sterne und leuchtende Laternen.
- Das Tempo steigt langsam an und nähert sich einer Höchstgeschwindigkeit – schwerer, aber nie unfair.
- Hindernisse: Hydranten, Büsche, Pylonen, quer liegende Baumstämme, quer stehende Holzzäune, Agility-Hürden, Blumenkästen und Vögel in drei Höhen
  (unten: springen, Mitte: lange gedrückt halten für einen hohen Sprung, oben: einfach drunter durchlaufen).

## Gut zu wissen

## Monatliche Top 10

- Die Top 10 gilt immer vom 1. bis zum letzten Tag des Monats (deutsche Zeit) und startet am 1. um 0:00 Uhr leer.
- Per Wischen oder über den Tab **Letzter Monat** sieht man den Endstand des Vormonats. Der ändert sich nicht mehr,
  weil Punkte immer nur in den aktuellen Monat gespeichert werden – das entscheidet die Uhr des Servers.
- Ältere Monate bleiben in Supabase gespeichert (Table Editor → `monthly_scores`), z. B. um Monatssieger zu küren.
- Wer schon die SQL-Datei einer älteren Version ausgeführt hat: einfach die neue ausführen, vorhandene Einträge werden übernommen.

## Snacks-Top-10

- Über die Umschaltung „Punkte | Snacks | IRL-Schritte“ in der Bestenliste gibt es eine eigene Top 10 für Snacks.
- Dort zählen alle Snacks aus allen Runden eines Monats zusammen (Neustart ebenfalls am 1.).
- Der Server prüft, ob die Snacks zur Punktzahl und zur Spielzeit passen.

## Sicherheit – wer darf was?

| | Zuschauer | Du (Supabase-Dashboard) |
|---|---|---|
| Top 10 ansehen | ✅ | ✅ |
| Eigene Punkte eintragen (nur nach echter Runde) | ✅ | ✅ |
| Fremde Einträge ändern oder löschen | ❌ | ✅ |
| Namen/Bild fälschen | ❌ (kommt direkt von Twitch) | – |
| Spiel/Code ändern | ❌ (nur dein GitHub-Repo) | ✅ |

- Punkte gehen nur mit Twitch-Login und nur zu einer Runde, die der Server gestartet hat.
  Der Server prüft, ob die Punkte zur gespielten Zeit passen (max. ~45 Punkte pro Sekunde inkl. Snacks).
- Wie bei jedem Browserspiel lässt sich Schummeln nicht zu 100 % verhindern: Wer sehr viel Aufwand treibt,
  könnte Punkte schicken, ohne wirklich zu spielen – muss dafür aber trotzdem die passende Zeit abwarten.
  Auffällige Einträge löschst du in Supabase unter **Table Editor → monthly_scores**.

### Was du selbst schützen musst
- **Email-Login in Supabase ausschalten:** Authentication → Sign In / Providers → **Email** deaktivieren
  (nur Twitch aktiv lassen).
- **Zwei-Faktor-Anmeldung** bei GitHub, Supabase und Twitch einschalten.
- Den **service_role Key** und das **Twitch Client Secret** niemals in Dateien, Chat oder Stream zeigen.
  Der *anon* Key in `config.js` darf öffentlich sein – er erlaubt nur, was oben erlaubt ist.
- Beim Streamen das Supabase-Dashboard nicht zeigen.

## Schutz der Bestenliste (Replay-Prüfung)

- Jede Runde bekommt vom Server eine Runden-ID und einen Startwert. Daraus ergeben sich alle Hindernisse und Snacks.
- Das Spiel rechnet in festen Schritten (120 pro Sekunde) und zeichnet jeden Tipp bzw. jede Taste mit Schritt-Nummer auf.
- Am Ende schickt es nur die Aufzeichnung an die Edge Function `submit-run`. Die spielt die Runde mit `sim.js` nach und trägt nur das Ergebnis ein, das dabei wirklich herauskommt.
- Spieler können Punkte nicht mehr direkt eintragen (`submit_score` ist gesperrt, `record_score` und `claim_run` darf nur der Server).
- **Nach jeder Änderung an `sim.js`:** `VERSION` erhöhen und `supabase/functions/submit-run/sim.js` durch die neue Datei ersetzen und die Funktion neu hochladen.

## Admin-Bereich (nur Pakluma)

- Der Schild-Knopf neben den Einstellungen erscheint nur für das Twitch-Konto „Pakluma“. Die Rechte hängen an dessen fester Konto-ID und werden bei jeder Aktion auf dem Server geprüft (`_is_admin()`).
- **Verdacht:** Jede Runde, die beim Nachspielen nicht stimmt, landet in `cheat_log`. Neue Fälle melden sich in der App per Hinweis und Zähler am Schild. Pro Fall: Verwarnen, Sperren, Ignorieren.
- **Spieler:** Punkte, Snacks, IRL-Schritte oder alles für den aktuellen Monat zurücksetzen, verwarnen, sperren, entsperren.
- Verwarnte sehen beim nächsten Öffnen einen Hinweis. Gesperrte verschwinden aus allen Bestenlisten, können keine Runden oder Schritte mehr eintragen und sehen einen Sperr-Hinweis im Profil.
