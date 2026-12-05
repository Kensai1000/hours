#!/bin/sh
# Läuft AUF DEM SERVER (wird von deploy.sh aufgerufen): legt beim ersten Mal
# die .env mit einem zufälligen Passwort an, baut das Image und startet neu.
set -eu
cd "$(dirname "$0")/.."

NETWORK="trading-stack_trading-net"
if [ -f .env ]; then
  NETWORK="$(sed -n 's/^TUNNEL_NETWORK=//p' .env | tail -1)"
  NETWORK="${NETWORK:-trading-stack_trading-net}"
fi
if ! docker network inspect "$NETWORK" >/dev/null 2>&1; then
  echo "✗ Docker-Netz '$NETWORK' nicht gefunden. Läuft der trading-Stack (cloudflared)?" >&2
  echo "  Vorhandene Netze: $(docker network ls --format '{{.Name}}' | tr '\n' ' ')" >&2
  exit 1
fi

NEW_PASSWORD=""
if [ ! -f .env ]; then
  NEW_PASSWORD="$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | cut -c1-20)"
  umask 077
  printf 'APP_PASSWORD=%s\nTZ=Pacific/Honolulu\nTUNNEL_NETWORK=%s\n' "$NEW_PASSWORD" "$NETWORK" > .env
fi

docker compose up -d --build

echo "→ Warte auf den Start …"
i=0
while [ "$i" -lt 30 ]; do
  status="$(docker inspect -f '{{.State.Health.Status}}' stundenwerk 2>/dev/null || echo starting)"
  [ "$status" = "healthy" ] && break
  i=$((i + 1))
  sleep 2
done
if [ "$status" != "healthy" ]; then
  echo "✗ Container ist nicht gesund (Status: $status). Logs:" >&2
  docker logs --tail 30 stundenwerk >&2
  exit 1
fi

echo "✓ Stundenwerk läuft (intern erreichbar unter http://stundenwerk:3000)."
if [ -n "$NEW_PASSWORD" ]; then
  echo
  echo "  Dein Passwort für die Anmeldung:  $NEW_PASSWORD"
  echo "  (steht auf dem Server in ~/stundenwerk/.env – bitte im Passwortmanager sichern)"
fi
