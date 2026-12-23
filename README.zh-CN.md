# 规矩体检（Rules Checkup）

[English](README.md)

规矩体检把派活故障、规则超限和过期记忆汇到一个面板。**本地只读快检，零模型额度**。健康分突出需要先处理的断路由，历史长会话单列作参考。需要判断条款是否冲突时，可按需启用 AI 审阅。

## 安装与首次试用

1. 打开 Mira「设置 › 插件 › Mira 插件」，搜索「规矩体检」。也可以选「添加你自己的 › 从 Git 添加」，填 `Rick-Hlp/rules-checkup`，或从 [GitHub Releases](https://github.com/Rick-Hlp/rules-checkup/releases/latest) 下载源码包，解压后从本地文件夹添加。由电脑所有者或空间管理员批准插件权限。
2. 在工作会话旁打开右栏「应用 › 插件页面 › 规矩体检」，点「开始体检」。在私聊或群聊旁，按钮会填好或复制请求，由你发给助手。
3. 看顶部健康分和「需要处理」。断路由和助手状态冲突每项扣 12 分。「近期用量参考」里的历史长会话不扣分。点开条目就能看建议。

macOS、Windows、Linux 使用同一份插件。面板可在启用了插件的 Mira 桌面端和网页端打开。手机端可浏览插件市场详情，Mira 暂未开放此类面板的手机入口。面板已适配竖屏和触屏，触屏上点「?」打开底部说明；在会话旁触屏操作时，复制请求后由你粘贴并发送。通过网页端使用时，脚本检查所连接电脑或云空间上的文件。

## 按需使用

- **查规矩冲突**。在「查了哪些地方」加入自己的规则文件，再点「查规矩冲突」。这一步使用 AI 额度，条款冲突、出处、影响和修改建议会留在「上次规矩冲突审阅」。
- **配置定期巡检**。在「定期巡检」选频率、时间与时区、脚本快检或加做 AI 审阅，以及是否静音。点「下发巡检方案」，查看助手回报的定时任务状态。
- **归档超长笔记**。按长度条目的指引先备份，再归档较早的完整 `## Done` 条目，保留最近约 15 条和所有现行规则与教训，改完重新体检。

**不经过助手直接跑**（零模型消耗）。在插件文件夹执行：

macOS 和 Linux：

```sh
sh skills/rules-checkup/scripts/run.sh --push
```

Windows（PowerShell）：

```powershell
& '.\skills\rules-checkup\scripts\run.ps1' --push
```

已有 Node 22+ 时，也可直接运行 `node skills/rules-checkup/scripts/checkup.mjs --push`。启动器会探测 Node 22+，再试 Mira 自带运行时。macOS 查找系统或用户的 Applications，Windows 查找 PATH、LocalAppData 和 Program Files，Linux 查找 PATH、常见安装目录和 `~/Applications/Mira*.AppImage`。自定义安装可将 `MIRASIM_RUNTIME` 指向 Mira 可执行文件。Linux 上也可以用脚本检查本机或云空间，再在网页端查看面板。

## 它读哪些文件

只读配置里列出的地方，别的一概不碰。刚装好、还没改过配置时，读的是这些：

| 读什么 | 默认位置 | 读来做什么 |
|---|---|---|
| 助手名册 | `~/.mirasim/chat/assistants.json` | 谁在、谁停用了。一切以它为准 |
| 名册的旧备份 | `~/.mirasim/chat/assistants.json.bak*` | 找出「以前有、现在没了」的助手 |
| 主助手的职责说明 | `~/.mirasim/chat/matrix-job.md` | 查点名和长度（上限 8000 字符） |
| 各助手的笔记 | `~/.mirasim/chat/assistant-memory/*.md`（不含 `*.archive.md`） | 查长度（上限 40 行）和有没有主人 |
| 记忆文件夹 | `~/.claude/projects/*/memory/` | 查目录和文件对不对得上、有没有日期、过没过期 |
| 会话记录 | `~/.mirasim/sessions/*/*/`（只看最近 7 天） | 从日志尾部取最近一次用量，结合会话状态、标题和摘要定位 |

你自己的规则文件、路由表、席位表不在默认里，因为每个人放的位置不一样——加进配置就会查（见下一节）。规则文件的备份会跳过，名册备份单独读取。

**它会写的只有三样**，都在体检配置目录里：配置 `config.json`、改配置前的备份 `config.json.bak-时间`、上一次的结果 `last-report.json`（用来算「比上次新增几项」）。

**不联网。** 加了 `--push` 时，它用 `~/.mirasim/run/` 里的本机口令，通过本机地址 127.0.0.1 把结果交给这台电脑上的 Mira 窗口，仅此而已。

## 怎么调整

**最省事：用大白话说。** 面板底部「查了哪些地方」里有个输入框。写上自己要检查的文件路径和对应上限。


点「交给助手改配置」。助手只改体检的配置文件（改前备份），不动任何规则、笔记和记忆，改完重新体检。

**改三个常用数字**：面板「体检标准」里直接改——会话多长算太长、往回看几天、「临时」的话放多久算过期。

**自己改配置文件**：用启动器加 `--rule-files --json` 查看实际路径，用 `--init` 生成缺少的配置。所有选项见 [`config.example.json`](config.example.json)：

| 配置项 | 含义 |
|---|---|
| `roster`、`rosterBackups` | 名册和它的旧备份 |
| `ruleFiles` | 要查的规则和笔记。每项可带上限：`maxLines`（行）、`maxChars`（字符）、`maxItems`（编号条数）。`kind: "notes"` 表示按助手分的笔记（文件名是 `<助手 id>.md`），`exclude` 跳过某些文件名。路径可用 `*` |
| `notesHistoryHeadings` | 笔记里跳过助手点名检查的历史段落标题，默认 `["Done"]`，忽略大小写并包含子段落。填 `[]` 可检查所有段落，也可填写其他标题 |
| `seatLists` | 列着助手 id 的 JSON 文件；`keys` 写明读哪些数组 |
| `memoryDirs` | 带 `MEMORY.md` 目录的记忆文件夹 |
| `sessions.maxContextTokens`、`sessions.recentDays` | 会话多长算太长（默认 30 万）、往回看几天（默认 7） |
| `memory.staleDays` | 「临时」的话最多放几天（默认 30） |
| `warnRatio` | 到上限的几成算「快满了」（默认 0.9） |
| `aliases` | 实际在用的助手别名 |
| `watchNames` | 不许出现的名字（备份里已经查不到的旧席位） |
| `ignore` | 永久忽略的条目 id |
| `lang` | `zh`、`en`，或 `auto` 跟随系统 |

配置目录可用 `RULES_CHECKUP_HOME` 覆盖，Mira 目录可用 `MIRASIM_HOME` 覆盖。macOS 默认 `~/.config/rules-checkup`，Linux 优先用绝对路径 `$XDG_CONFIG_HOME/rules-checkup`，Windows 默认 `%APPDATA%\rules-checkup`（未设置时从 `USERPROFILE` 定位 Roaming）。新目录没有配置时继续读取旧版 `~/.config/rules-checkup/config.json`。配置路径支持 `~`、正斜杠或反斜杠，glob 支持每段内的 `*` 和 `?`。CRLF 与 LF 使用同样的行数和字符数口径。

## 定期体检

在「定期巡检」选择每周一 09:00、每天 09:00、每两周周一 09:00、自定义每周的日期和时间，或关闭。巡检内容默认是脚本快检（每次运行零模型消耗），也可加上模型审阅规矩冲突。勾选静音会使用 `--quiet-if-clean`，没有新增条目或新转为待处理的条目时，快检保持安静。

点「下发巡检方案」会把选择保存到插件的共享配置。在工作会话旁会直接发给当前助手，在私聊或群聊旁会先填好请求，由你发送。助手收到后创建、更新或停用定时任务并确认。面板持续显示保存的方案与时区。

## 局限，说在前面

- **按名字匹配，可能误报。** 一行里同时提到几个助手时，「说它停用了」可能认错人；条目里会提醒你看原文，确认没事就点「不再提醒」。太短的 id（如 `x`）只有写成反引号、`ai-x` 或 `@x` 才算提到。
- **笔记的现行段落仍会检查。** 在配置的历史段落之外提到退休助手，会出现小提醒。
- **长会话靠 Mira 的记录。** 不记用量数字的助手类型查不到。
- **「交给助手修」会花额度**，花的是当前会话那个助手的；体检本身不花。
- 评分从 100 起算。断路由和状态冲突每项扣 12 分，合计最多 72 分。规则超限每份扣 3 分（最多 9 分），笔记超限每份扣 1 分（最多 4 分），轻提醒合计最多 2 分，记忆问题最多 6 分。最近 24 小时有活动且记录仍为运行中的超长会话每项扣 3 分（最多 9 分），其余近期长会话只作参考。

## 权限

只要两项：读当前会话的标题（`session:read`）、往当前会话发话（`session:prompt`）。发的话是清单里六种固定请求（体检、查规矩冲突、处理所选项、改标准、调整范围、下发巡检方案），面板不能发别的。不申请任何网络地址，不在后台常驻任何程序。

## 开发

```sh
npm test                                        # 自动测试
~/.mirasim/bin/mirasim-publish plugin check .   # Mira 官方检查
~/.mirasim/bin/mirasim-publish plugin dev .     # 挂进正在运行的 Mira，改了即时生效
node test/preview.mjs none /tmp/panel.html bound zh # 浏览器空态预览
```

MIT 许可。
