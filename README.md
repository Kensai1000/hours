# Stundenwerk

Zeiterfassung und Abrechnung für Projektarbeit – ein schlanker, selbst gehosteter Ersatz für Hurdlr.

- **Timer** mit Start/Stopp, läuft serverseitig weiter (auch nach Neuladen oder auf einem anderen Gerät), Startzeit nachträglich korrigierbar
- **Zeiten nachtragen** mit flexibler Eingabe (`1:30`, `1,5`, `90m`, `45`)
- **Kunden**, **Aufgaben mit Stundensatz (USD)** und abweichende Sätze je Kunde
- **Firmen** als Rechnungsabsender, jede mit eigenem Nummernkreis (z. B. `PS-39`), Zahlungsziel, Standardtext und Rechnungssprache (EN/DE)
- **Abrechnen**: offene Zeiten je Kunde auswählen → Rechnung (einzeln oder nach Aufgabe zusammengefasst, Zusatzpositionen, Rabatt) → Drucken / als PDF speichern
- **Keine Doppelabrechnung**: Eine Rechnung sperrt ihre Zeiten. Erst Stornieren oder Löschen der Rechnung gibt sie wieder frei.
- Auswertung nach Monat und Aufgabe, CSV-Export, CSV-Import (für den Umzug), Datenbank-Download, tägliche automatische Sicherung
- Helles und dunkles Design, funktioniert auch auf dem Handy

## Technik

Node.js (≥ 22.13) ohne npm-Abhängigkeiten, SQLite über das eingebaute `node:sqlite`, Oberfläche mit Preact + htm (liegen im Repo, kein Build-Schritt). Ein Container, eine Datenbankdatei.

```
server/   API, Datenbank-Schema, Anmeldung
public/   Oberfläche (HTML, CSS, JS, Schriften)
test/     API-Tests (node --test)
deploy/   Skripte für den Server
```

## Lokal starten

```bash
APP_PASSWORD=dev npm start
```

Dann <http://localhost:3000> öffnen. Tests: `npm test`.

## Auf dem Server installieren (Hetzner `trading-01`)

Stundenwerk läuft als eigener kleiner Docker-Stack und hängt sich nur in das vorhandene Netz des trading-Stacks, damit der bestehende Cloudflare-Tunnel es erreicht. Am trading-Stack selbst wird nichts geändert, es wird kein Port geöffnet.

**1. Code übertragen und starten** – auf dem Mac im Projektordner:

```bash
sh deploy/deploy.sh
```

Beim ersten Mal wird ein zufälliges Passwort erzeugt und einmalig angezeigt (es steht danach auf dem Server in `~/stundenwerk/.env`).

**2. Adresse im Cloudflare-Tunnel anlegen** – [one.dash.cloudflare.com](https://one.dash.cloudflare.com) → Networks → Tunnels → `trading-vps` → Public Hostname → *Add a public hostname*:

| Feld | Wert |
| --- | --- |
| Subdomain | `zeit` |
| Domain | `spiegelkuss.de` |
| Path | *(leer lassen)* |
| Type | `HTTP` |
| URL | `stundenwerk:3000` |

Danach ist die App unter <https://zeit.spiegelkuss.de> erreichbar.

**Empfohlen:** zusätzlich eine Cloudflare-Access-Regel für die Adresse (wie bei `buha.spiegelkuss.de`), dann liegt vor dem App-Passwort noch der Cloudflare-Login.

### Aktualisieren

```bash
git pull
```

```bash
sh deploy/deploy.sh
```

### Passwort ändern

Auf dem Server in `~/stundenwerk/.env` den Wert `APP_PASSWORD` ändern, dann `docker compose up -d` im selben Ordner.

## Datensicherung

- Die Datenbank liegt im Docker-Volume `stundenwerk_stundenwerk-data` (`/data/stundenwerk.db`).
- Die App legt täglich eine Kopie unter `/data/backups/` an und behält 14 Tage.
- Unter **Einstellungen → Export & Sicherung** lässt sich die komplette Datenbank jederzeit herunterladen – das ist die Sicherung außerhalb des Servers.

## Einstellungen (Umgebungsvariablen)

| Variable | Bedeutung |
| --- | --- |
| `APP_PASSWORD` | Passwort für die Anmeldung (Pflicht) |
| `PORT` | Port im Container, Standard `3000` |
| `DATA_DIR` | Ordner für die Datenbank, Standard `./data` (im Container `/data`) |
| `TZ` | Zeitzone, Standard im Compose `Pacific/Honolulu` |
| `AUTH_DISABLED=1` | Schaltet die eigene Anmeldung ab – nur verwenden, wenn die Adresse vollständig durch Cloudflare Access geschützt ist |

## So wird gerechnet

Eine Zeit wird mit auf zwei Nachkommastellen gerundeten Stunden berechnet (20 Minuten = 0,33 Std), der Betrag ist Stunden × Stundensatz. Es gilt der Satz der Aufgabe, außer beim Kunden ist ein eigener Satz hinterlegt. Mit dem Erstellen der Rechnung werden Beträge und Texte festgeschrieben; spätere Satzänderungen wirken nur auf noch offene Zeiten.
