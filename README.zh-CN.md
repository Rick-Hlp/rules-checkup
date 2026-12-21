# 规矩体检（Rules Checkup）

[English](README.md)

一个 Mira 插件。给多助手空间里的规矩、名册、笔记和记忆做**只读**体检，把走样的地方用大白话列出来；要改哪条，你点了才交给助手改。

![面板](docs/panel-zh.jpg)

## 它解决什么问题

助手一多，规矩就散落在很多文件里，而且会悄悄走样。没人会定期把它们对一遍，于是：

| 你遇到的情况 | 其实是 | 体检里叫 |
|---|---|---|
| 活派出去没人接 | 路由表、席位表里还写着已经撤掉的助手 | 指错人 |
| 该用的助手没人敢用，或停用的还在被派活 | 文件里写的「停用 / 在用」和名册的真实状态不一致 | 状态不符 |
| 助手老是漏看规矩 | 规则或笔记越写越长，超过了你定的上限 | 写太长 |
| 额度掉得飞快 | 某个会话拖了很久，里面每说一句话都更贵 | 长会话 |
| 助手拿着过期的话当规矩 | 记忆没登记、没日期、到期了没清、「临时」的话放了几个月 | 记忆 |

体检本身是一个纯脚本：不调模型、不联网、不改它读的任何文件。

## 安装

Mira 里：设置 › 插件 › Mira 插件 › 添加你自己的 › 从 Git 添加，填 `Rick-Hlp/rules-checkup`；或者把仓库下载下来，选「从本地文件夹添加」。装完在插件卡片上点批准。

**哪里能用**：面板在 Mira 桌面端（macOS、Windows）和网页端都能开，手机端暂时没有插件页面的入口。体检脚本在 macOS、Windows、Linux 上是同一份；用网页端时，脚本跑在你连着的那台电脑或云空间上，查的是那台机器的文件。

脚本需要 Node 22 以上；电脑上没有 Node 时可以用 Mira 自带的运行时（见下文「不经过助手直接跑」）。

## 怎么用

1. **打开面板**：点右栏「应用 › 插件页面 › 规矩体检」（或 ⌘K 搜「规矩体检」）。想常驻右栏，在右栏的「…」里固定它。
   - 在一个**工作会话**旁打开：按钮直接把话发给那个会话的助手。
   - 在**私聊或群聊**旁打开：面板没法替你直接叫助手，按钮会把要说的话写好填进输入框（填不进去就复制好），你发给任意一个助手即可。
2. **体检**：点「开始体检」。当前会话的助手会跑一次脚本，十几秒后面板出现结果。
3. **看结果**：顶部是健康分和三档数量。每条问题写明哪个文件第几行、原文是什么、怎么办。上方的标签可以只看某一类。
4. **处理**，三选一：
   - **交给助手修**：点某条旁边的按钮，或勾选多条后点底部「交给助手处理」，再确认一次。助手会先备份，只动这几条点名的文件，不删除（要退役的挪进 `_archive`），改完回读核对并重新体检。要你拿主意的（比如换成哪个助手）它不会猜，会问你。
   - **自己改**：点路径可复制，打开文件改掉，再点「重新体检」。
   - **不再提醒**：这条你认为没问题，就收起它；页面底部随时能恢复。

**不经过助手直接跑**（完全不花额度），在终端里：

```sh
node "$(ls -d ~/.mirasim/plugins/cache/*/*rules-checkup*/*/skills/rules-checkup/scripts/checkup.mjs | tail -1)" --push
```

Windows（PowerShell）：

```powershell
$s = (Get-ChildItem "$env:USERPROFILE\.mirasim\plugins\cache" -Recurse -Filter checkup.mjs | Where-Object { $_.FullName -like '*rules-checkup*' } | Sort-Object LastWriteTime | Select-Object -Last 1).FullName
node $s --push
```

没有 Node 时，把开头的 `node` 换成 `ELECTRON_RUN_AS_NODE=1 /Applications/Mira.app/Contents/MacOS/Mira`（Windows 是 `%LOCALAPPDATA%\Programs\Mira\Mira.exe`）。

## 它读哪些文件

只读配置里列出的地方，别的一概不碰。刚装好、还没改过配置时，读的是这些：

| 读什么 | 默认位置 | 读来做什么 |
|---|---|---|
| 助手名册 | `~/.mirasim/chat/assistants.json` | 谁在、谁停用了。一切以它为准 |
| 名册的旧备份 | `~/.mirasim/chat/assistants.json.bak*` | 找出「以前有、现在没了」的助手 |
| 主助手的职责说明 | `~/.mirasim/chat/matrix-job.md` | 查点名和长度（上限 8000 字符） |
| 各助手的笔记 | `~/.mirasim/chat/assistant-memory/*.md`（不含 `*.archive.md`） | 查长度（上限 40 行）和有没有主人 |
| 记忆文件夹 | `~/.claude/projects/*/memory/` | 查目录和文件对不对得上、有没有日期、过没过期 |
| 会话记录 | `~/.mirasim/sessions/*/*/`（只看最近 7 天） | 每个会话只读最后一次的用量数字，以及标题和末尾一句摘要，用来告诉你是哪个会话。不读对话内容 |

你自己的规则文件、路由表、席位表不在默认里，因为每个人放的位置不一样——加进配置就会查（见下一节）。文件名带 `.bak` 的备份一律不读。

**它会写的只有三样**，都在 `~/.config/rules-checkup/` 里：配置 `config.json`、改配置前的备份 `config.json.bak-时间`、上一次的结果 `last-report.json`（用来算「比上次新增几项」）。

**不联网。** 加了 `--push` 时，它用 `~/.mirasim/run/` 里的本机口令，通过本机地址 127.0.0.1 把结果交给这台电脑上的 Mira 窗口，仅此而已。

## 怎么调整

**最省事：用大白话说。** 面板底部「查了哪些地方」里有个输入框，写一句想怎么调，例如：

> 把 ~/项目/规则/底线.md 加进来，最多 12 条；把 ~/项目/配置/pools.json 当席位表查。

点「交给助手改配置」。助手只改体检的配置文件（改前备份），不动任何规则、笔记和记忆，改完重新体检。

**改三个常用数字**：面板「体检标准」里直接改——会话多长算太长、往回看几天、「临时」的话放多久算过期。

**自己改配置文件**：`~/.config/rules-checkup/config.json`（没有的话，跑一次 `checkup.mjs --init` 生成）。所有选项见 [`config.example.json`](config.example.json)：

| 配置项 | 含义 |
|---|---|
| `roster`、`rosterBackups` | 名册和它的旧备份 |
| `ruleFiles` | 要查的规则和笔记。每项可带上限：`maxLines`（行）、`maxChars`（字符）、`maxItems`（编号条数）。`kind: "notes"` 表示按助手分的笔记（文件名是 `<助手 id>.md`），`exclude` 跳过某些文件名。路径可用 `*` |
| `seatLists` | 列着助手 id 的 JSON 文件；`keys` 写明读哪些数组 |
| `memoryDirs` | 带 `MEMORY.md` 目录的记忆文件夹 |
| `sessions.maxContextTokens`、`sessions.recentDays` | 会话多长算太长（默认 30 万）、往回看几天（默认 7） |
| `memory.staleDays` | 「临时」的话最多放几天（默认 30） |
| `warnRatio` | 到上限的几成算「快满了」（默认 0.9） |
| `aliases` | 助手的其他叫法，例如 `{"coder-2": ["小码"]}` |
| `watchNames` | 不许出现的名字（备份里已经查不到的旧席位） |
| `ignore` | 永久忽略的条目 id |
| `lang` | `zh`、`en`，或 `auto` 跟随系统 |

## 定期体检

对助手说一句「每周一早上跑一次规矩体检，没有新问题就别吵我」。它会用 `--quiet-if-clean`：没有新问题时什么都不输出。

## 局限，说在前面

- **按名字匹配，可能误报。** 一行里同时提到几个助手时，「说它停用了」可能认错人；条目里会提醒你看原文，确认没事就点「不再提醒」。太短的 id（如 `x`）只有写成反引号、`ai-x` 或 `@x` 才算提到。
- **笔记当流水账看。** 笔记里提到已不在的助手只算小提醒，不算规矩坏了。
- **长会话靠 Mira 的记录。** 不记用量数字的助手类型查不到。
- **「交给助手修」会花额度**，花的是当前会话那个助手的；体检本身不花。
- 健康分只是个大致印象：每类问题最多扣 25 分。

## 权限

只要两项：读当前会话的标题（`session:read`）、往当前会话发话（`session:prompt`）。发的话是清单里写死的四句（体检、处理所选项、改标准、调整范围），面板不能发别的。不申请任何网络地址，不在后台常驻任何程序。

## 开发

```sh
npm test                                        # 19 项自动测试，用的是一套假数据
~/.mirasim/bin/mirasim-publish plugin check .   # Mira 官方检查
~/.mirasim/bin/mirasim-publish plugin dev .     # 挂进正在运行的 Mira，改了即时生效
node test/demo.mjs zh > /tmp/r.json && node test/preview.mjs /tmp/r.json /tmp/p.html   # 不开 Mira，在浏览器里看面板
```

MIT 许可。
