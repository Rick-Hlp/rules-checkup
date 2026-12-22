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

**Where it works**: the panel opens in plugin-enabled Mira desktop and Mira web; the phone has no entry for plugin pages yet. The script is the same file on macOS, Windows and Linux. On Mira web it runs on the computer or cloud space you are connected to and checks that machine's files.

The script needs Node 22 or later; without Node, Mira's own runtime runs it (see "Run it without an assistant").

## Use

1. **Open the panel.** Right bar › Apps › Plugin pages › Rules Checkup (or ⌘K and type its name). Pin it from the bar's "…" to keep it there.
   - Opened beside a **work session**: the buttons message that session's assistant directly.
   - Opened beside a **direct message or a channel**: the panel cannot call an assistant by itself, so each button writes the request for you into the message box (or copies it), and you send it to any assistant.
2. **Run.** Press *Run checkup*. The session's assistant runs the script once; the result shows a few seconds later.
3. **Read.** The score and action count sit at the top. Findings appear under *To address* or *Reminders*. Expand *Recent usage* to see historical long sessions, which carry no score penalty.
4. **Act**, one of three ways:
   - **Have it fixed.** Press the button on a finding, or tick several and press *Have the assistant fix*, then confirm. The assistant backs each file up, touches only the files those findings name, never deletes (it moves retired files to `_archive`), reads each change back, and runs the checkup again. The request includes short redacted excerpts for line-level findings. For oversized notes it suggests archiving older `## Done` entries and keeping about 15 recent entries and all active lessons and rules. Where the choice is yours (which assistant replaces a missing one), it asks instead of guessing.
   - **Fix it yourself.** Click the path to copy it, edit the file, press *Run again*.
   - **Dismiss.** If a finding is fine as it is, hide it; restore it at the bottom of the page any time.

**Check rule conflicts** asks the current assistant to read each configured rule file and report conflicts, file and line references, impact, and suggested wording in the session and save the structured result under *Last rule-conflict review*. Each conflict can be handed to the assistant for a fix or dismissed. Scan reports and conflict reviews refresh independently. The optional review uses a model and makes no edits to the rules.

**Run the script without an assistant** from the plugin folder:

macOS and Linux:

```sh
sh skills/rules-checkup/scripts/run.sh --push
```

Windows (PowerShell):

```powershell
& '.\skills\rules-checkup\scripts\run.ps1' --push
```

You can also use `node skills/rules-checkup/scripts/checkup.mjs --push` with Node 22+. The launchers try Node first, then Mira’s runtime. They look in system and user Applications on macOS, PATH, LocalAppData and Program Files on Windows, and PATH, common install locations and `~/Applications/Mira*.AppImage` on Linux. Set `MIRASIM_RUNTIME` to the Mira executable for a custom install. On Linux, you can run the script on the computer or cloud host and view the panel in Mira web.

## What it reads

Only what the config lists. Fresh from install, with no config of your own, that is:

| What | Default place | Used for |
|---|---|---|
| The roster | `~/.mirasim/chat/assistants.json` | Who exists and who is switched off. The source of truth |
| Old copies of the roster | `~/.mirasim/chat/assistants.json.bak*` | Finding assistants that used to exist |
| The lead assistant's job text | `~/.mirasim/chat/matrix-job.md` | Mentions and length (limit 8000 characters) |
| Each assistant's notes | `~/.mirasim/chat/assistant-memory/*.md` (not `*.archive.md`) | Length (limit 40 lines) and whether the owner still exists |
| Memory folders | `~/.claude/projects/*/memory/` | Index against files, dates, expiry |
| Session records | `~/.mirasim/sessions/*/*/` (last 7 days) | Latest usage number in the log tail, plus the session status, title and preview |

Your own rule files, routing tables and seat lists are not in the defaults, because everyone keeps them somewhere else: add them to the config (next section). Rule-file backups are excluded. Roster backups are read separately.

**It writes three things only**, all in the checkup’s config directory: the config `config.json`, a backup `config.json.bak-<time>` before the config is changed, and the last result `last-report.json` (for "new since last run").

**No network.** With `--push`, it uses the local token in `~/.mirasim/run/` to hand the result to the Mira window on this computer over 127.0.0.1, and nothing else.

## Adjusting it

**Easiest: say it in plain words.** Under *What is checked* at the bottom of the panel there is a text box. For example:

> Add ~/project/rules/ground-rules.md with at most 12 rules, and read ~/project/config/pools.json as a seat list.

Press *Have the assistant change it*. The assistant edits only the checkup's config file (backed up first), touches no rule, note or memory file, and runs the checkup again.

**The three numbers people change most** are under *Thresholds*: when a session is too long, how far back to look, and when a "temporary" line goes stale.

**Or edit the config yourself**. Run the launcher with `--rule-files --json` to find its path. Use `--init` to write a starter. Every option is in [`config.example.json`](config.example.json):

| Key | Meaning |
|---|---|
| `roster`, `rosterBackups` | The roster and its old copies |
| `ruleFiles` | Rule and notes files to check. Each may carry limits: `maxLines`, `maxChars`, `maxItems` (numbered rules). `kind: "notes"` marks per-assistant notes named `<assistant id>.md`; `exclude` skips file names. Paths may use `*` |
| `notesHistoryHeadings` | Notes headings whose sections are skipped during assistant-name checks. Default `["Done"]`, case-insensitive, including subheadings. Use `[]` to scan them or list your own headings |
| `seatLists` | JSON files that list assistant ids; `keys` names the arrays to read |
| `memoryDirs` | Memory folders with a `MEMORY.md` index |
| `sessions.maxContextTokens`, `sessions.recentDays` | When a session is too long (default 300,000) and how far back to look (default 7 days) |
| `memory.staleDays` | How long a "temporary" line may stay (default 30) |
| `warnRatio` | The share of a limit that counts as nearly full (default 0.9) |
| `aliases` | Other spellings of an assistant, e.g. `{"coder-2": ["the coding seat"]}` |
| `watchNames` | Names that must not appear (old seats the backups no longer hold) |
| `ignore` | Finding ids to leave out for good |
| `lang` | `zh`, `en`, or `auto` to follow the system |

`MIRASIM_HOME` overrides `~/.mirasim` and `RULES_CHECKUP_HOME` overrides the config directory. The defaults are `~/.config/rules-checkup` on macOS, `$XDG_CONFIG_HOME/rules-checkup` on Linux when that variable contains an absolute path, and `%APPDATA%\rules-checkup` on Windows (with Roaming resolved from `USERPROFILE` when needed). The legacy `~/.config/rules-checkup/config.json` is used when it exists and the preferred directory has no config. Paths accept `~` and either separator, with `*` and `?` within path segments. CRLF and LF count the same.

## On a schedule

In *Recurring inspections*, choose Mondays at 09:00, daily at 09:00, every other Monday at 09:00, a custom weekly day and time, or off. Choose the script check (no model use per run) or add a model-backed rule-conflict review. Quiet mode uses `--quiet-if-clean` to suppress ordinary script output when there are no new findings or newly actionable items.

*Send inspection plan* saves the selection in the plugin’s shared settings. In a work session it sends a request to the current assistant. Beside a direct message or channel it drafts the request for you to send. The assistant creates, updates, or disables the recurring job and confirms the outcome. The panel shows the saved selection, including its time zone.

## Limits, said plainly

- **Matching is by name and can be wrong.** On a line naming several assistants, "says it is off" may pick the wrong one; the finding tells you to read the line, and Dismiss is there for it. Very short ids (`x`) count as a mention only in backticks, as `ai-x` or `@x`.
- **Current notes sections still get checked.** A retired assistant mentioned outside the configured historical sections appears as a minor reminder.
- **Session length comes from Mira's own records.** Agents that record no usage number are skipped.
- **Having a finding fixed costs credit**, on the assistant of the session you are in. The scan costs none.
- Scoring starts at 100. Routing and status failures cost 12 points each, capped at 72. Oversized rules cost 3 per file (cap 9), oversized notes 1 per file (cap 4), minor reminders at most 2 in total, and memory issues at most 6. Long sessions marked running with activity in the last 24 hours cost 3 each (cap 9). Other recent long sessions appear as usage references.

## Permissions

Two: read the current session's title (`session:read`) and send a message into it (`session:prompt`). The messages are six fixed requests in the manifest (run, check rule conflicts, fix the selected, change thresholds, change what is checked, and apply the inspection plan); the panel cannot send anything else. It asks for no network host and keeps no program running in the background.

## Develop

```sh
npm test                                        # automated checks
~/.mirasim/bin/mirasim-publish plugin check .   # Mira's own validation
~/.mirasim/bin/mirasim-publish plugin dev .     # mount into the running Mira, reloads on save
node test/preview.mjs none /tmp/panel.html bound en # empty panel preview
```

MIT.
