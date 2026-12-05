#!/bin/sh
# Stundenwerk vom eigenen Rechner auf den Server bringen oder aktualisieren.
# Aufruf im Projektordner:  sh deploy/deploy.sh
# Überträgt den zuletzt committeten Stand (git archive) per SSH und startet
# den Container neu. Daten und .env auf dem Server bleiben unangetastet.
set -eu

HOST="${STUNDENWERK_HOST:-trader@178.104.249.23}"
KEY="${STUNDENWERK_KEY:-$HOME/.ssh/hetzner_trading}"

cd "$(dirname "$0")/.."
run() { ssh -i "$KEY" -o IdentitiesOnly=yes "$HOST" "$@"; }

echo "→ Übertrage Stundenwerk nach $HOST …"
git archive --format=tar.gz HEAD | run 'mkdir -p ~/stundenwerk && tar xzf - -C ~/stundenwerk'
run 'sh ~/stundenwerk/deploy/server-up.sh'
