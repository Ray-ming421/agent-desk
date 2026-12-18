#!/usr/bin/env bash
cd -- "$(dirname -- "$(readlink -f -- "$0")")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo '未找到 Node.js，请先安装 Node.js 20 或更新版本。'
  read -r -p '按回车关闭' _
  exit 1
fi

# Linux 没有 TRAE 桌面自动，TRAE 走官方 CLI（无界面）；首次使用引导安装与登录，之后 Agent Desk 自动调用，无需手动转交
export PATH="$HOME/.local/bin:$PATH"
if ! command -v traecli >/dev/null 2>&1; then
  echo ''
  echo '未检测到 TRAE CLI。Linux 下 TRAE 通过官方 CLI 自动接入（无需桌面、无需手动转交）。'
  read -r -p '是否现在安装 TRAE CLI？[Y/n] ' reply
  case "${reply:-Y}" in
    n|N)
      echo '已跳过。稍后可运行：sh -c "$(curl -fsSL https://trae.cn/trae-cli/install_v2.sh)"'
      ;;
    *)
      sh -c "$(curl -fsSL https://trae.cn/trae-cli/install_v2.sh)" && echo 'TRAE CLI 安装完成。' || echo 'TRAE CLI 安装失败，请检查网络后重试。'
      ;;
  esac
fi
if command -v traecli >/dev/null 2>&1; then
  if traecli login status >/dev/null 2>&1; then
    echo 'TRAE CLI 已登录，将自动用于 Agent Desk 的 Trae 角色。'
  else
    echo 'TRAE CLI 尚未登录，正在启动登录（会打开浏览器完成授权）…'
    echo '无浏览器环境可用：export TRAECLI_PERSONAL_ACCESS_TOKEN=... 后运行 traecli login --with-trae-pat'
    traecli login || echo '登录未完成，可稍后在本机终端执行 traecli login 后重启工作台。'
  fi
fi
node bridge/server.mjs
