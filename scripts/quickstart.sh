#!/usr/bin/env sh
# One-command self-hosting with Docker: ./scripts/quickstart.sh
# Creates .env (asking for your bot token and application ID), starts EPOCH and prints the invite link.
# Safe to re-run: existing values in .env are kept.
set -eu
cd "$(dirname "$0")/.."

command -v docker >/dev/null 2>&1 || { echo "Docker is required: https://docs.docker.com/get-docker/" >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Docker Compose v2 is required (docker compose ...)." >&2; exit 1; }

[ -f .env ] || { cp .env.example .env; chmod 600 .env; echo "Created .env from .env.example"; }

current() { sed -n "s/^$1=//p" .env | head -n 1; }
set_value() {
  # Values are Discord IDs and tokens ([A-Za-z0-9._-]); reject anything else rather than escape it.
  case "$2" in *[!A-Za-z0-9._-]*) echo "That value contains unexpected characters." >&2; exit 1 ;; esac
  tmp=$(mktemp)
  awk -v k="$1" -v v="$2" 'BEGIN{done=0} $0 ~ "^"k"=" {print k"="v; done=1; next} {print} END{if(!done) print k"="v}' .env >"$tmp"
  cat "$tmp" >.env && rm -f "$tmp"
}

echo "Create an application at https://discord.com/developers/applications, add a bot, and turn on the"
echo "Server Members and Message Content intents (Bot page). See README 'Discord Developer Portal setup'."
if [ -z "$(current DISCORD_CLIENT_ID)" ]; then
  printf 'Application ID (General Information page): '
  read -r id
  echo "$id" | grep -Eq '^[0-9]{17,20}$' || { echo "That does not look like an application ID." >&2; exit 1; }
  set_value DISCORD_CLIENT_ID "$id"
fi
if [ -z "$(current DISCORD_TOKEN)" ]; then
  printf 'Bot token (Bot page > Reset Token; input is hidden): '
  stty -echo 2>/dev/null || true
  read -r token
  stty echo 2>/dev/null || true
  echo
  [ -n "$token" ] || { echo "No token entered." >&2; exit 1; }
  set_value DISCORD_TOKEN "$token"
fi

mkdir -p data
docker compose up -d --build
echo
echo "EPOCH is starting. Follow the logs with: docker compose logs -f"
echo "Invite it to your server with this link, then run /setup run as the server owner:"
docker compose run --rm --no-deps epoch node dist/scripts/invite-url.js
