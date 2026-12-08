# Stundenwerk

Zeiterfassung und Abrechnung für Projektarbeit – ein schlanker, selbst gehosteter Ersatz für Hurdlr.

- **Timer** mit Start/Stopp, läuft serverseitig weiter (auch nach Neuladen oder auf einem anderen Gerät), Startzeit nachträglich korrigierbar
- **Zeiten nachtragen** mit flexibler Eingabe (`1:30`, `1,5`, `90m`, `45`)
- **Kunden** mit Rechnungssprache (Englisch, außer beim Kunden ist Deutsch hinterlegt), **Aufgaben mit Stundensatz (USD)** und abweichende Sätze je Kunde
- **Firmen** als Rechnungsabsender, jede mit eigenem Nummernkreis (z. B. `PS-39`), Zahlungsziel und Standardtext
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

**1. Login in Cloudflare davor schalten** – Zero Trust → Access → Applications → *Add an application* → *Self-hosted*: Name `Stundenwerk`, Subdomain `zeit`, Domain `spiegelkuss.de`, dieselbe Regel und Login-Methode (Google Workspace) wie bei `buha.spiegelkuss.de`.

**2. Adresse im Cloudflare-Tunnel anlegen** – Networking → Tunnels → `trading-vps` → *Add route* → *Published application*:

| Feld | Wert |
| --- | --- |
| Subdomain | `zeit` |
| Domain | `spiegelkuss.de` |
| Path | *(leer lassen)* |
| Service Type | `HTTP` |
| URL | `stundenwerk:3000` |

**3. Code übertragen und starten** – auf dem Mac im Projektordner:

```bash
sh deploy/deploy.sh
```

Danach ist die App unter <https://zeit.spiegelkuss.de> erreichbar, die Anmeldung läuft über den Google-Login von Cloudflare. Ein eigenes Passwort gibt es nicht.

### Anmeldung

Cloudflare Access meldet dich an und schickt bei jeder Anfrage ein signiertes Token mit. Die App prüft dieses Token gegen die Schlüssel des Teams (`ACCESS_TEAM_DOMAIN`) und lässt ohne gültiges Token niemanden hinein – auch dann nicht, wenn die Adresse versehentlich ohne Access-Anwendung veröffentlicht wird.

Optional lässt sich das in `~/stundenwerk/.env` weiter einschränken (danach `docker compose up -d` im selben Ordner):

- `ACCESS_EMAILS` – nur diese E-Mail-Adressen, mit Komma getrennt
- `ACCESS_AUD` – nur Tokens genau dieser Access-Anwendung (der „Application Audience (AUD) Tag“ aus der Übersicht der Anwendung)

Ohne Cloudflare Access geht es auch mit einem eigenen Passwort: `ACCESS_TEAM_DOMAIN` leer lassen und `APP_PASSWORD` setzen.

### Aktualisieren

```bash
git pull
```

```bash
sh deploy/deploy.sh
```

## Datensicherung

- Die Datenbank liegt im Docker-Volume `stundenwerk_stundenwerk-data` (`/data/stundenwerk.db`).
- Die App legt täglich eine Kopie unter `/data/backups/` an und behält 14 Tage.
- Unter **Einstellungen → Export & Sicherung** lässt sich die komplette Datenbank jederzeit herunterladen – das ist die Sicherung außerhalb des Servers.

## Einstellungen (Umgebungsvariablen)

| Variable | Bedeutung |
| --- | --- |
| `ACCESS_TEAM_DOMAIN` | Team-Domain von Cloudflare Access, z. B. `kps-internal.cloudflareaccess.com` – schaltet die Anmeldung über Cloudflare ein |
| `ACCESS_EMAILS` | Optional: erlaubte E-Mail-Adressen, mit Komma getrennt |
| `ACCESS_AUD` | Optional: AUD-Tag der Access-Anwendung |
| `APP_PASSWORD` | Alternative zu Cloudflare Access: eigenes Passwort |
| `PORT` | Port im Container, Standard `3000` |
| `DATA_DIR` | Ordner für die Datenbank, Standard `./data` (im Container `/data`) |
| `TZ` | Zeitzone, Standard im Compose `Pacific/Honolulu` |
| `AUTH_DISABLED=1` | Schaltet jede Anmeldung ab – nur für lokale Entwicklung |

## So wird gerechnet

Eine Zeit wird mit auf zwei Nachkommastellen gerundeten Stunden berechnet (20 Minuten = 0,33 Std), der Betrag ist Stunden × Stundensatz. Es gilt der Satz der Aufgabe, außer beim Kunden ist ein eigener Satz hinterlegt. Mit dem Erstellen der Rechnung werden Beträge und Texte festgeschrieben; spätere Satzänderungen wirken nur auf noch offene Zeiten.
