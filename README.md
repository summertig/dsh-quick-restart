# dsh-quick-restart · DSH 快速重启按钮

DSH（DeepSeek Harness）会话头右上角的「重启 DSH」按钮：一键完成**完全退出 → 自动重开**，重启完成后自动把浏览器带回新地址。改插件、改配置后需要重启生效时，不用再手动退出再打开。

## 交互

- 按钮位置：会话标题栏右侧工具区（`conversation.session.header.utilities` 槽位，图标按钮 + 悬停提示；仅在打开会话时渲染）
- 点击 → 有正在运行的会话任务时弹确认（活动任务会被中断），无运行任务直接重启 → 全屏「正在重启…」覆盖层
- 运行中判定：`ctx.sessions.list` 快照的 `running` 位（宿主 live running-state）；检测异常时保守弹确认
- 宿主优雅退出（有活动任务时 DSH 自己会弹任务确认框，处理后才继续）
- 重新启动后：外部浏览器场景自动打开新地址（web 端口每次启动随机，脚本从状态文件取新端口）；桌面内嵌窗口由 Electron 自动恢复

## 结构

| 文件 | 职责 |
| --- | --- |
| `index.js` | 宿主半片：维护状态文件（runId/端口），`POST /quick-restart/restart` 拉起孤儿脚本 |
| `client.js` | Web 半片：`conversation.session.header.utilities` 槽位注入按钮 + 确认弹层（portal）+ 重启覆盖层 |
| `restart.sh` | 孤儿脚本：quit → 等完全退出 → open 重开 → 等新 runId → 回连浏览器 |

## 诊断

- `~/.dsh/quick-restart-state.json`：本次会话 runId 与 Web 端口（脚本判定“新会话就绪”的依据）
- `~/.dsh/quick-restart.log`：脚本全程日志
- `~/.dsh/quick-restart-host.log`：宿主半片日志（module loaded → apply → register ok → restart armed）

手动等价操作（不依赖按钮）：

```sh
zsh ~/Documents/tools/dsh-quick-restart/restart.sh browser
```

## 安装（desktop profile，pnpm link 模式）

1. `~/.dsh/profiles/desktop/package.json`：dependencies 增加
   `"@local/dsh-quick-restart": "link:/Users/liuxuesong/Documents/tools/dsh-quick-restart"`；
   `dsh.profile.bundles` 数组追加 `"@local/dsh-quick-restart"`
2. `cd ~/.dsh/profiles/desktop && pnpm install`
3. 重启 DSH 生效
