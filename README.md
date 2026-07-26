# 🏓 Kellerkönig

Tischtennis-Auswertung für den privaten Kreis, als PWA. **Google Sheets ist der Datenspeicher**
(via Apps Script), die App ist nur die Oberfläche — alle Mitspieler tragen dieselbe Web-App-URL
und dasselbe Token ein und arbeiten dadurch auf denselben Daten.

## Begriffe

| Begriff | Bedeutung |
|---|---|
| **Spieltag** | ein Datum |
| **Begegnung** | eine Runde „jeder gegen jeden" unter den Anwesenden (pro Tag mehrere möglich) |
| **Partie** | eine Paarung A vs. B, Best-of-3 (bis einer 2 Sätze hat) |
| **Satz** | 11 Punkte, ab 10:10 Verlängerung bis 2 Punkte Vorsprung |

## Features

- **Spielen**: Anwesende antippen → Spielplan wird nach dem Rotationsverfahren erzeugt
  (jeder gegen jeden, optional Hin- und Rückrunde). Ergebnis pro Partie eintippen,
  Tagestabelle rechnet live mit. Extra-Partien (Revanche) jederzeit nachschiebbar.
- **Runden**: alle Begegnungen chronologisch, mit Tagestabelle und Kreuztabelle je Abend.
- **Rangliste**: Siege, Satz- und Ballbilanz, Form der letzten 5 Partien und **Elo-Zahl**
  (Start 1000, K=24) — dadurch fair, auch wenn nicht alle gleich oft dabei sind.
  Dazu der Elo-Verlauf als Liniendiagramm.
- **Duelle**: Kreuztabelle aller Paarungen, Detailansicht je Duell mit Elo-Prognose,
  Lieblings- und Angstgegner.
- **Statistik**: Auszeichnungen (Elo-König, Abendkaiser, Serientäter, Krimi-König,
  Comeback-König, Der Eiserne, Punktemaschine, Bollwerk, Eiskalt, Pechvogel, Bagel-Bäcker,
  Herzschlag-Spezialist), Rekorde, Nervenstärke (3. Satz, Verlängerungen, Comebacks,
  verspielte Führungen), Ballpunkte je Satz, Siegquote je Satznummer, Aktivität.
- **Demo-Modus**: Beispiel-Saison ohne Google-Anbindung (nur lokal im Browser).

## Einrichtung (einmalig, macht einer für alle)

1. **Google Sheet anlegen** (z. B. „Kellerkönig"), leer lassen — die Blätter `Spieler`,
   `Begegnungen` und `Partien` legt das Script selbst an.
2. Im Sheet: **Erweiterungen → Apps Script**, Inhalt von [`apps-script/Code.gs`](apps-script/Code.gs)
   komplett einfügen.
3. Oben im Script das `TOKEN` auf eine eigene geheime Zeichenkette ändern.
4. **Bereitstellen → Neue Bereitstellung → Web-App**:
   - Ausführen als: *Ich*
   - Zugriff: *Jeder*
5. Web-App-URL + Token in der App unter **Setup** eintragen → „Verbinden & laden".
6. Unter Setup die Spieler anlegen. Fertig.
7. Dieselbe URL + dasselbe Token an alle Mitspieler geben (die App selbst kann jeder
   über die GitHub-Pages-Adresse öffnen und aufs Handy legen).

> Nach Änderungen am Apps-Script-Code immer eine **neue Bereitstellung** anlegen und die neue
> `/exec`-URL eintragen — „neue Version" der bestehenden Bereitstellung greift erfahrungsgemäß
> nicht zuverlässig.

## Mehrere Leute gleichzeitig

- Jeder Schreibvorgang im Script läuft unter `LockService` — parallele Eintragungen können sich
  nicht überschreiben.
- Jede Begegnung und jede Partie bekommt ihre **ID im Browser** (`crypto.randomUUID`). Doppelt
  abgeschickte Anlagen bei wackligem Netz erzeugen deshalb keine Doppel-Einträge.
- Ein Ergebnis schreibt nur die eigene Partien-Zeile — zwei Leute können gleichzeitig
  verschiedene Partien eintragen.
- **Auto-Refresh** (Setup, alle 20 s) holt die Ergebnisse der anderen, solange die App offen ist;
  ohne ihn kommen sie beim nächsten Öffnen/Wechsel in die App an. Echtes Live-Push kann Google
  Sheets nicht — dafür bräuchte es Supabase.

## Lokal starten

`start.bat` doppelklicken (öffnet Browser + Python-Server auf **Port 5008**).

## Sheet-Struktur

| Blatt | Spalten |
|---|---|
| Spieler | Name, Aktiv (ja/nein), Angelegt |
| Begegnungen | ID, Datum (YYYY-MM-DD), Nr, Teilnehmer, Notiz, Angelegt |
| Partien | ID, BegegnungID, Datum, Nr, SpielerA, SpielerB, S1A, S1B, S2A, S2B, S3A, S3B, SaetzeA, SaetzeB, Sieger |

Spieler werden **über ihren Namen** referenziert, damit das Sheet von Hand lesbar bleibt.
Umbenennen in der App zieht die gesamte Historie mit. `SaetzeA/B` und `Sieger` sind abgeleitete
Spalten (nur zur Lesbarkeit) — gelesen wird immer aus den Satzpunkten. Von Hand ins Sheet
getippte Zeilen funktionieren also, solange ID, Datum, Namen und Satzpunkte stimmen.

## Ohne Ballpunkte

Unter Setup lässt sich „Ballpunkte erfassen" abschalten — dann tippt man nur 2:0 / 2:1 an.
Die Sätze werden dann als **2:1 markiert** (nicht 11:x), damit im Sheet sichtbar bleibt, dass
keine echten Punkte erfasst wurden. Ballstatistik, Verlängerungen, Comebacks und die
Rekord-Kacheln bleiben für diese Partien logischerweise leer bzw. bedeutungslos.

## Hosting

Wie FinOne/Latschding per Drag&Drop auf GitHub Pages. Bei Änderungen die Cache-Version in
`sw.js` (`kellerkoenig-v1`) hochzählen, App am Handy komplett schließen + 2× öffnen.
