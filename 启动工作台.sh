#!/usr/bin/env bash
cd -- "$(dirname -- "$(readlink -f -- "$0")")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo '未找到 Node.js，请先安装 Node.js 20 或更新版本。'
  read -r -p '按回车关闭' _
  exit 1
fi

# Linux 下 TRAE 通过调试端口做桌面自动化（不抢焦点、自动收发、无需手动转交）。
# 未检测到调试端口时，本脚本会引导/自动以 --remote-debugging-port 启动 TRAE。
CDP_PORT="${AGENT_DESK_TRAE_CDP_PORT:-9222}"
export AGENT_DESK_TRAE_CDP_PORT="$CDP_PORT"
cdp_ready() {
  curl -fsS -m 1 "http://127.0.0.1:${CDP_PORT}/json/list" 2>/dev/null | grep -q webSocketDebuggerUrl
}

find_trae() {
  local bin f exe
  # 1) PATH 常见命令名
  for bin in trae trae-cn trae-cn-ide trae-ide trae-linux traeCode; do
    if command -v "$bin" >/dev/null 2>&1; then command -v "$bin"; return 0; fi
  done
  # 2) 常见安装路径（deb/rpm/opt/AppImage 解压目录等）
  for bin in \
    /usr/bin/trae /usr/bin/trae-cn /usr/bin/trae-ide \
    /opt/trae/trae /opt/Trae/trae /opt/trae-cn/trae-cn /opt/trae-ide/trae \
    /usr/share/trae/trae /usr/lib/trae/trae /usr/lib/trae/trae-cn \
    /snap/bin/trae /snap/bin/trae-cn \
    "$HOME/.local/bin/trae" "$HOME/.local/bin/trae-cn" \
    "$HOME"/Applications/*ra[eE]*.AppImage /opt/*ra[eE]*/*ra[eE]*; do
    if [ -f "$bin" ] && [ -x "$bin" ]; then echo "$bin"; return 0; fi
  done
  # 3) 桌面启动项（用户级优先）
  for f in "$HOME"/.local/share/applications/*.desktop /usr/share/applications/*.desktop /opt/*/share/applications/*.desktop /var/lib/flatpak/exports/share/applications/*.desktop; do
    [ -f "$f" ] || continue
    if grep -qiE '^(Name|Exec)=.*trae' "$f"; then
      exe="$(sed -n 's/^Exec=//p' "$f" | head -1 | sed 's/ *%[a-zA-Z]//g' | sed 's/^env //')"
      exe="$(printf '%s' "$exe" | tr -d '"' | awk '{print $1}')"
      [ -z "$exe" ] && continue
      case "$exe" in
        /*) [ -x "$exe" ] && { echo "$exe"; return 0; } ;;
        *) if command -v "$exe" >/dev/null 2>&1; then command -v "$exe"; return 0; fi ;;
      esac
    fi
  done
  return 1
}

if ! cdp_ready; then
  echo ''
  echo "TRAE 未开启调试端口（127.0.0.1:${CDP_PORT}），正在准备以桌面自动化方式启动 TRAE。"
  TRAE_BIN="$(find_trae || true)"
  if [ -z "$TRAE_BIN" ]; then
    echo "未找到 TRAE 可执行程序。请手动以调试端口启动 TRAE：<TRAE 程序> --remote-debugging-port=${CDP_PORT}"
  else
    if pgrep -f "$(basename "$TRAE_BIN")" >/dev/null 2>&1; then
      echo "检测到 TRAE 正在运行，但未开启调试端口；需要重启 TRAE 才能自动收发。"
      read -r -p '是否现在关闭并重新启动 TRAE（未保存内容可能丢失）？[y/N] ' ans
      case "$ans" in
        y|Y) pkill -TERM -f "$(basename "$TRAE_BIN")" 2>/dev/null; sleep 2 ;;
        *) echo '已跳过。请手动退出 TRAE 后重新运行本脚本。' ;;
      esac
    fi
    if ! pgrep -f "$(basename "$TRAE_BIN")" >/dev/null 2>&1; then
      echo "启动 TRAE：$TRAE_BIN --remote-debugging-port=${CDP_PORT}"
      nohup "$TRAE_BIN" --remote-debugging-port="${CDP_PORT}" >/dev/null 2>&1 &
    fi
    for _ in $(seq 1 30); do cdp_ready && break; sleep 1; done
    if cdp_ready; then echo 'TRAE 调试端口已就绪。'; else echo '等待 TRAE 调试端口超时，请确认 TRAE 已打开并登录后重试。'; fi
  fi
fi
node bridge/server.mjs
