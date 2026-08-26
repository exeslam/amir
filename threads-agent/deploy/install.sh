#!/usr/bin/env bash
# Разворачивает агента на Linux-машине с systemd, не трогая то, что уже стоит.
# Запускать от root:
#
#   sudo bash deploy/install.sh
#   sudo NODE_BIN=/home/you/.nvm/versions/node/v22.11.0/bin/node bash deploy/install.sh
#
# Откат: systemctl disable --now threads-agent && rm -rf /opt/threads-agent \
#        /etc/systemd/system/threads-agent.service && userdel threads
set -euo pipefail

DIR=${DIR:-/opt/threads-agent}
USER_NAME=${USER_NAME:-threads}
MEM_HIGH=${MEM_HIGH:-192M}
MEM_MAX=${MEM_MAX:-512M}
SRC=$(cd "$(dirname "$0")/.." && pwd)

[ "$(id -u)" -eq 0 ] || { echo "нужен root"; exit 1; }

# Свой node, а не системный: обновлять системный ради агента нельзя — на нём может
# жить соседний проект. NODE_BIN=/путь/к/node переопределяет выбор.
NODE_BIN=${NODE_BIN:-$(command -v node || true)}
[ -n "$NODE_BIN" ] || { echo "node не найден — поставьте Node 20+ и передайте NODE_BIN=/путь/к/node"; exit 1; }
"$NODE_BIN" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' \
  || { echo "$NODE_BIN $("$NODE_BIN" -v) слишком старый, нужен 20+. Не обновляйте системный node вслепую: поставьте отдельный и передайте NODE_BIN"; exit 1; }

if [ "${SKIP_PREFLIGHT:-0}" != "1" ]; then
  NODE_BIN="$NODE_BIN" DIR="$DIR" USER_NAME="$USER_NAME" bash "$SRC/deploy/preflight.sh" || {
    echo "Проверка не прошла. SKIP_PREFLIGHT=1 — поставить всё равно."; exit 1; }
fi

id -u "$USER_NAME" >/dev/null 2>&1 || useradd --system --home "$DIR" --shell /usr/sbin/nologin "$USER_NAME"

mkdir -p "$DIR/state"
cp -r "$SRC"/{bin,src,web,prompts,package.json} "$DIR"/

if [ ! -f "$DIR/.env" ]; then
  cp "$SRC/.env.example" "$DIR/.env"
  echo "→ заполните $DIR/.env (ключи, TELEGRAM_ADMIN_IDS); DRY_RUN снимайте, посмотрев пару прогонов"
fi
chown -R "$USER_NAME:$USER_NAME" "$DIR"
chmod 600 "$DIR/.env"

sed -e "s#__NODE__#$NODE_BIN#" \
    -e "s#__MEM_HIGH__#$MEM_HIGH#" \
    -e "s#__MEM_MAX__#$MEM_MAX#" \
    -e "s#/opt/threads-agent#$DIR#g" \
    -e "s#^User=threads#User=$USER_NAME#" \
    "$SRC/deploy/threads-agent.service" > /etc/systemd/system/threads-agent.service

systemctl daemon-reload
systemctl enable --now threads-agent
sleep 2
systemctl --no-pager status threads-agent | head -12
echo
echo "логи:   journalctl -u threads-agent -f"
echo "пульт:  ssh -L 4747:127.0.0.1:4747 <сервер>  →  http://localhost:4747"
echo "откат:  systemctl disable --now threads-agent && rm -rf $DIR /etc/systemd/system/threads-agent.service"
