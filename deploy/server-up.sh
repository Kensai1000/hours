#!/bin/sh
# Läuft AUF DEM SERVER (wird von deploy.sh aufgerufen): legt beim ersten Mal
# die .env an (Anmeldung über Cloudflare Access), baut das Image und startet neu.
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

TEAM_DOMAIN="${STUNDENWERK_ACCESS_TEAM:-kps-internal.cloudflareaccess.com}"
if [ ! -f .env ]; then
  umask 077
  printf 'ACCESS_TEAM_DOMAIN=%s\nTZ=Pacific/Honolulu\nTUNNEL_NETWORK=%s\n' "$TEAM_DOMAIN" "$NETWORK" > .env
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
if grep -q '^ACCESS_TEAM_DOMAIN=.' .env; then
  echo "  Anmeldung: über Cloudflare Access ($(sed -n 's/^ACCESS_TEAM_DOMAIN=//p' .env | tail -1))."
  echo "  Ohne Access-Anwendung für die Adresse lässt die App niemanden hinein."
fi
