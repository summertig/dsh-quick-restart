#!/bin/zsh
# dsh-quick-restart · 重启脚本（宿主插件以脱离进程组的孤儿进程拉起，也可手动执行）
#
# 流程：优雅退出 DSH → 轮询等进程完全消失 → open 重新启动 → 等插件报平安（新 runId）
#       → 把浏览器带回新地址（desktop 内嵌场景跳过回连，窗口由 Electron 自动恢复）。
# 诊断：全过程写 ~/.dsh/dsh-quick-restart.log；状态文件 ~/.dsh/dsh-quick-restart-state.json。
#
# 用法：restart.sh [browser|desktop]

LOG="$HOME/.dsh/dsh-quick-restart.log"
STATE="$HOME/.dsh/dsh-quick-restart-state.json"
APP_NAME="DeepSeek Harness"
FROM="${1:-browser}"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$LOG"; }
read_field() {
  /usr/bin/python3 -c "import json;d=json.load(open('$STATE'));print(d.get('$1') or '')" 2>/dev/null
}
notify() { /usr/bin/osascript -e "display notification \"$1\" with title \"DSH 快速重启\"" >/dev/null 2>&1; }

# 存活检测：macOS 的 pgrep 对 16 字符进程名匹配不可靠（-x/-f 实测失灵），
# 改用 ps ucomm 精确行匹配，主进程/host/Helper 的 ucomm 均为 "DeepSeek Harness"。
dsh_alive() { /bin/ps ax -o ucomm= | /usr/bin/grep -qx "$APP_NAME"; }

OLD_RUN="$(read_field runId)"
log "=== restart begin (from=$FROM oldRun=${OLD_RUN:-none}) ==="

# 1) 优雅退出：有活动任务时宿主自己会弹任务中断确认框，用户确认后才会继续退出
if dsh_alive; then
  if /usr/bin/osascript -e "tell application \"$APP_NAME\" to quit" >> "$LOG" 2>&1; then
    log "quit sent"
  else
    log "quit send FAILED (osascript error above, if any)"
    notify "退出请求发送失败，请手动退出 DSH 后重试"
    exit 1
  fi
else
  log "DSH not running, skip quit (will just relaunch)"
fi

# 2) 等待完全退出（最长 90 秒，覆盖用户处理任务确认弹窗的时间）
i=0
while dsh_alive; do
  i=$((i+1))
  if [ "$i" -gt 450 ]; then
    log "timeout: still running after 90s (task-confirmation dialog pending?)"
    notify "DSH 90 秒内未完成退出，已取消自动重启；请处理桌面上的确认弹窗后重试"
    exit 1
  fi
  sleep 0.2
done
log "fully quit after $((i*2/10)).$((i*2%10))s"
sleep 1

# 3) 重新启动（LaunchServices 正常启动，与 Dock 打开一致）
if /usr/bin/open -a "$APP_NAME"; then
  log "relaunched"
else
  log "relaunch FAILED"
  notify "重新启动 DSH 失败，请手动打开 DSH"
  exit 1
fi

# desktop 内嵌场景：窗口由 Electron 单实例自动恢复。但若宿主半片告知浏览器近期在场
# （混合用户：桌面工作 + 浏览器同开，1.0.7 起经 DSH_QUICK_RESTART_RECONNECT 传递），
# 桌面触发的重启也带回浏览器回连，浏览器标签不再被留在死地址上。
RECONNECT="${DSH_QUICK_RESTART_RECONNECT:-0}"
if [ "$FROM" = "desktop" ] && [ "$RECONNECT" != "1" ]; then
  log "=== restart end (desktop, no browser reopen) ==="
  exit 0
fi
if [ "$FROM" = "desktop" ]; then
  log "browser present recently (lastBrowserSeen window), desktop restart also reconnects browser"
fi

# 4) 等新会话就绪：重启后插件激活会重写状态文件，runId 必变（最长 60 秒）
i=0
NEW_RUN=""
NEW_PORT=""
while true; do
  NEW_RUN="$(read_field runId)"
  if [ -n "$NEW_RUN" ] && [ "$NEW_RUN" != "$OLD_RUN" ]; then
    NEW_PORT="$(read_field port)"
    break
  fi
  i=$((i+1))
  if [ "$i" -gt 300 ]; then
    NEW_RUN=""
    log "timeout: new session not reported after 60s (plugin missing or failed to load?)"
    break
  fi
  sleep 0.2
done

# 5) 浏览器回连新地址（web server 端口每次启动随机，必须从状态文件取新端口）
if [ -n "$NEW_RUN" ] && [ -n "$NEW_PORT" ]; then
  /usr/bin/open "http://127.0.0.1:$NEW_PORT"
  log "browser reopened at http://127.0.0.1:$NEW_PORT"
else
  notify "重启完成，桌面窗口已恢复；浏览器新地址获取失败，请从桌面窗口进入"
  log "browser NOT reopened (no new runId/port)"
fi
log "=== restart end ==="
