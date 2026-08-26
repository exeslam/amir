#!/usr/bin/env bash
# Разворачивает агента на Linux-машине с systemd. Запускать от root.
set -euo pipefail

DIR=${DIR:-/opt/threads-agent}
USER_NAME=${USER_NAME:-threads}
SRC=$(cd "$(dirname "$0")/.." && pwd)

command -v node >/dev/null || { echo "нужен Node.js 20+"; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || { echo "нужен Node.js 20+, стоит $(node -v)"; exit 1; }

id -u "$USER_NAME" >/dev/null 2>&1 || useradd --system --home "$DIR" --shell /usr/sbin/nologin "$USER_NAME"

mkdir -p "$DIR"
cp -r "$SRC"/{bin,src,web,prompts,package.json} "$DIR"/
mkdir -p "$DIR/state"

if [ ! -f "$DIR/.env" ]; then
  cp "$SRC/.env.example" "$DIR/.env"
  echo "→ заполните $DIR/.env (ключи, TELEGRAM_ADMIN_IDS) и снимите DRY_RUN, когда посмотрите пару прогонов"
fi
chown -R "$USER_NAME:$USER_NAME" "$DIR"
chmod 600 "$DIR/.env"

cp "$SRC/deploy/threads-agent.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now threads-agent
systemctl --no-pager status threads-agent | head -12
echo
echo "логи:   journalctl -u threads-agent -f"
echo "пульт:  ssh -L 4747:127.0.0.1:4747 <сервер>  →  http://localhost:4747"
