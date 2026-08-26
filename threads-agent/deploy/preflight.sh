#!/usr/bin/env bash
# Проверка сервера ПЕРЕД установкой. Ничего не меняет, только читает и отвечает
# на один вопрос: не помешает ли агент тому, что уже крутится на этой машине.
#
#   bash deploy/preflight.sh            # проверить
#   UI_PORT=5000 bash deploy/preflight.sh
set -uo pipefail

DIR=${DIR:-/opt/threads-agent}
USER_NAME=${USER_NAME:-threads}
UI_PORT=${UI_PORT:-4747}
NODE_BIN=${NODE_BIN:-$(command -v node || true)}

ok=0; warn=0; bad=0
say()  { printf '  %s\n' "$1"; }
pass() { printf '  \033[32m✓\033[0m %s\n' "$1"; ok=$((ok+1)); }
soft() { printf '  \033[33m!\033[0m %s\n' "$1"; warn=$((warn+1)); }
fail() { printf '  \033[31m✗\033[0m %s\n' "$1"; bad=$((bad+1)); }

echo
echo "Проверка сервера под Threads-агента"
echo

echo "Node.js"
if [ -z "$NODE_BIN" ]; then
  fail "node не найден. Ставьте его так, как удобно соседнему проекту (nvm, пакет, tarball), потом NODE_BIN=/path/to/node"
else
  ver=$("$NODE_BIN" -v 2>/dev/null)
  major=$(printf '%s' "$ver" | sed 's/^v//' | cut -d. -f1)
  if [ "${major:-0}" -ge 20 ]; then
    pass "$NODE_BIN $ver — подходит"
  else
    fail "$NODE_BIN $ver — нужен 20+. НЕ обновляйте системный node, если на нём живёт соседний проект: поставьте отдельный и укажите NODE_BIN=/путь/к/node"
  fi
  # Если nvm-версий несколько, полезно знать, какую подхватит systemd
  others=$(ls -d /usr/local/bin/node /usr/bin/node ~/.nvm/versions/node/*/bin/node 2>/dev/null | grep -v "^$NODE_BIN$" | head -3)
  [ -n "$others" ] && say "  рядом есть и другие: $(echo $others | tr '\n' ' ')"
fi
echo

echo "Память"
total=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)
avail=$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)
swap=$(awk '/SwapTotal/{print int($2/1024)}' /proc/meminfo)
say "всего ${total} МБ, свободно ${avail} МБ, swap ${swap} МБ"
if [ "$avail" -ge 400 ]; then
  pass "агенту хватит (сам процесс ~80 МБ, пик суточного прогона до ~350 МБ)"
elif [ "$avail" -ge 200 ]; then
  soft "впритык. Юнит ограничен MemoryMax=384M — под нехваткой ядро убьёт агента, а не соседа. Swap лишним не будет"
else
  fail "свободно меньше 200 МБ — сначала swap или тариф побольше, иначе OOM-killer выберет жертву сам"
fi
if [ "$swap" -eq 0 ] && [ "$total" -lt 2048 ]; then
  soft "swap выключен, а памяти меньше 2 ГБ: 1–2 ГБ swap заметно снижают риск для соседнего проекта"
fi
echo

echo "Диск"
free_mb=$(df -Pm "$(dirname "$DIR")" | awk 'NR==2{print $4}')
say "свободно ${free_mb} МБ в $(dirname "$DIR")"
if [ "$free_mb" -ge 1000 ]; then pass "хватит с запасом (код ~2 МБ, состояние — килобайты)"
elif [ "$free_mb" -ge 300 ]; then soft "хватит, но следите за журналом systemd"
else fail "меньше 300 МБ — сначала почистите"; fi
echo

echo "Порт пульта"
if [ -n "$NODE_BIN" ] && "$NODE_BIN" -e "
const net=require('net');const s=net.createServer();
s.once('error',e=>{console.log(e.code);process.exit(1)});
s.listen(${UI_PORT},'127.0.0.1',()=>{s.close(()=>process.exit(0))});" >/dev/null 2>&1; then
  pass "127.0.0.1:${UI_PORT} свободен"
else
  soft "127.0.0.1:${UI_PORT} занят — поставьте другой UI_PORT в .env (наружу порт всё равно не открывается)"
fi
echo

echo "Не наступаем ли на существующее"
if systemctl list-unit-files 2>/dev/null | grep -q '^threads-agent\.service'; then
  soft "юнит threads-agent уже есть — установка его перезапишет"
else
  pass "юнита threads-agent нет"
fi
if [ -e "$DIR" ]; then soft "$DIR уже существует — код обновится, .env и state/ останутся"; else pass "$DIR свободен"; fi
if id -u "$USER_NAME" >/dev/null 2>&1; then soft "пользователь $USER_NAME уже есть — будет использован как есть"; else pass "пользователь $USER_NAME будет создан"; fi
say "агент не трогает nginx, базы, cron и файрвол: входящих портов не открывает, пишет только в $DIR/state"
echo

echo "Итог: $ok ок, $warn предупреждений, $bad блокеров"
if [ "$bad" -gt 0 ]; then
  echo "Ставить рано — сначала закройте отмеченное ✗."
  exit 1
fi
echo "Можно ставить: sudo NODE_BIN=${NODE_BIN:-node} bash deploy/install.sh"
