# Rules Checkup

[中文说明](README.zh-CN.md)

A Mira plugin. It gives the rules, roster, notes and memories of a multi-assistant space a **read-only** health check and lists what has drifted, in plain words. Nothing is changed until you pick a finding and hand it to an assistant.

![The panel](docs/panel-en.jpg)

## The problem it solves

With several assistants, the rules they work by are spread over many files, and those files drift. Nobody cross-checks them, so:

| What you see | What is behind it | The check |
|---|---|---|
| Work is handed over and nobody picks it up | A routing table or seat list still names an assistant that was removed | Roster |
| A usable assistant is never used, or a switched-off one still gets work | A file says "off" or "on" and the roster says otherwise | Status |
| Assistants keep missing rules | A rule or notes file grew past the limit you set | Size |
| Credit drains fast | One session ran for days, and every message in it costs more | Sessions |
| Assistants act on stale instructions | Memories that are unlisted, undated, past their end date, or "temporary" for months | Memory |

The scan is one plain script: no model calls, no network, and it never edits what it reads.

## Install

In Mira: Settings › Plugins › Mira plugins › Add your own › Add from Git, and enter `Rick-Hlp/rules-checkup`; or download it and choose Add from local folder. Then approve it on its card.

**Where it works**: the panel opens in Mira desktop (macOS, Windows) and Mira web; the phone has no entry for plugin pages yet. The script is the same file on macOS, Windows and Linux. On Mira web it runs on the computer or cloud space you are connected to and checks that machine's files.

The script needs Node 22 or later; without Node, Mira's own runtime runs it (see "Run it without an assistant").

## Use

1. **Open the panel.** Right bar › Apps › Plugin pages › Rules Checkup (or ⌘K and type its name). Pin it from the bar's "…" to keep it there.
   - Opened beside a **work session**: the buttons message that session's assistant directly.
   - Opened beside a **direct message or a channel**: the panel cannot call an assistant by itself, so each button writes the request for you into the message box (or copies it), and you send it to any assistant.
2. **Run.** Press *Run checkup*. The session's assistant runs the script once; the result shows a few seconds later.
3. **Read.** A score and three counts at the top. Each finding gives the file and line, the text, and what to do. The tabs filter by kind.
4. **Act**, one of three ways:
   - **Have it fixed.** Press the button on a finding, or tick several and press *Have the assistant fix*, then confirm. The assistant backs each file up, touches only the files those findings name, never deletes (it moves retired files to `_archive`), reads each change back, and runs the checkup again. Where the choice is yours (which assistant replaces a missing one), it asks instead of guessing.
   - **Fix it yourself.** Click the path to copy it, edit the file, press *Run again*.
   - **Dismiss.** If a finding is fine as it is, hide it; restore it at the bottom of the page any time.

**Run it without an assistant** (costs nothing), in a terminal:

```sh
node "$(ls -d ~/.mirasim/plugins/cache/*/*rules-checkup*/*/skills/rules-checkup/scripts/checkup.mjs | tail -1)" --push
```

Windows (PowerShell):

```powershell
$s = (Get-ChildItem "$env:USERPROFILE\.mirasim\plugins\cache" -Recurse -Filter checkup.mjs | Where-Object { $_.FullName -like '*rules-checkup*' } | Sort-Object LastWriteTime | Select-Object -Last 1).FullName
node $s --push
```

Without Node, replace `node` with `ELECTRON_RUN_AS_NODE=1 /Applications/Mira.app/Contents/MacOS/Mira` (Windows: `%LOCALAPPDATA%\Programs\Mira\Mira.exe`).

## What it reads

Only what the config lists. Fresh from install, with no config of your own, that is:

| What | Default place | Used for |
|---|---|---|
| The roster | `~/.mirasim/chat/assistants.json` | Who exists and who is switched off. The source of truth |
| Old copies of the roster | `~/.mirasim/chat/assistants.json.bak*` | Finding assistants that used to exist |
| The lead assistant's job text | `~/.mirasim/chat/matrix-job.md` | Mentions and length (limit 8000 characters) |
| Each assistant's notes | `~/.mirasim/chat/assistant-memory/*.md` (not `*.archive.md`) | Length (limit 40 lines) and whether the owner still exists |
| Memory folders | `~/.claude/projects/*/memory/` | Index against files, dates, expiry |
| Session records | `~/.mirasim/sessions/*/*/` (last 7 days) | For each session, only the last usage number, plus its title and closing line so you can tell which one it is. Not the conversation |

Your own rule files, routing tables and seat lists are not in the defaults, because everyone keeps them somewhere else: add them to the config (next section). Files with `.bak` in their name are never read.

**It writes three things only**, all in `~/.config/rules-checkup/`: the config `config.json`, a backup `config.json.bak-<time>` before the config is changed, and the last result `last-report.json` (for "new since last run").

**No network.** With `--push`, it uses the local token in `~/.mirasim/run/` to hand the result to the Mira window on this computer over 127.0.0.1, and nothing else.

## Adjusting it

**Easiest: say it in plain words.** Under *What is checked* at the bottom of the panel there is a text box. For example:

> Add ~/project/rules/ground-rules.md with at most 12 rules, and read ~/project/config/pools.json as a seat list.

Press *Have the assistant change it*. The assistant edits only the checkup's config file (backed up first), touches no rule, note or memory file, and runs the checkup again.

**The three numbers people change most** are under *Thresholds*: when a session is too long, how far back to look, and when a "temporary" line goes stale.

**Or edit the config yourself**: `~/.config/rules-checkup/config.json` (`checkup.mjs --init` writes a starter). Every option is in [`config.example.json`](config.example.json):

| Key | Meaning |
|---|---|
| `roster`, `rosterBackups` | The roster and its old copies |
| `ruleFiles` | Rule and notes files to check. Each may carry limits: `maxLines`, `maxChars`, `maxItems` (numbered rules). `kind: "notes"` marks per-assistant notes named `<assistant id>.md`; `exclude` skips file names. Paths may use `*` |
| `seatLists` | JSON files that list assistant ids; `keys` names the arrays to read |
| `memoryDirs` | Memory folders with a `MEMORY.md` index |
| `sessions.maxContextTokens`, `sessions.recentDays` | When a session is too long (default 300,000) and how far back to look (default 7 days) |
| `memory.staleDays` | How long a "temporary" line may stay (default 30) |
| `warnRatio` | The share of a limit that counts as nearly full (default 0.9) |
| `aliases` | Other spellings of an assistant, e.g. `{"coder-2": ["the coding seat"]}` |
| `watchNames` | Names that must not appear (old seats the backups no longer hold) |
| `ignore` | Finding ids to leave out for good |
| `lang` | `zh`, `en`, or `auto` to follow the system |

`~/.mirasim` follows `MIRASIM_HOME`; the config folder follows `RULES_CHECKUP_HOME`.

## On a schedule

Tell an assistant: "run the rules checkup every Monday morning, and stay quiet when nothing is new." It uses `--quiet-if-clean`, which prints nothing unless something new needs a look.

## Limits, said plainly

- **Matching is by name and can be wrong.** On a line naming several assistants, "says it is off" may pick the wrong one; the finding tells you to read the line, and Dismiss is there for it. Very short ids (`x`) count as a mention only in backticks, as `ai-x` or `@x`.
- **Notes are read as a dated log.** A removed assistant mentioned there is a minor note, not a broken rule.
- **Session length comes from Mira's own records.** Agents that record no usage number are skipped.
- **Having a finding fixed costs credit**, on the assistant of the session you are in. The scan costs none.
- The score is a rough impression: each kind of problem can take at most 25 points.

## Permissions

Two: read the current session's title (`session:read`) and send a message into it (`session:prompt`). The messages are four fixed texts in the manifest (run, fix the selected, change thresholds, change what is checked); the panel cannot send anything else. It asks for no network host and keeps no program running in the background.

## Develop

```sh
npm test                                        # 19 checks on a made-up space
~/.mirasim/bin/mirasim-publish plugin check .   # Mira's own validation
~/.mirasim/bin/mirasim-publish plugin dev .     # mount into the running Mira, reloads on save
node test/demo.mjs en > /tmp/r.json && node test/preview.mjs /tmp/r.json /tmp/p.html   # the panel in a browser, without Mira
```

MIT.
