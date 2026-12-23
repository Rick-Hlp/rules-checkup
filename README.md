# Rules Checkup

[中文说明](README.zh-CN.md)

Rules Checkup brings broken routes, oversized rules and stale memories into one Mira panel. **The local, read-only scan uses zero model credits.** The health score prioritizes routing failures and lists historical long sessions separately. Use AI review when you want help evaluating contradictions between rules.

## Install and try it

1. Open **Settings › Plugins › Mira plugins** and search for **Rules Checkup**. You can also choose **Add your own › Add from Git** and enter `Rick-Hlp/rules-checkup`, or download the source archive from [GitHub Releases](https://github.com/Rick-Hlp/rules-checkup/releases/latest), extract it and add the folder. The computer owner or space admin approves the plugin permissions.
2. Beside a work session, open **Apps › Plugin pages › Rules Checkup** in the right sidebar and click **Run checkup**. Beside a direct message or channel, the button drafts or copies the request for you to send to an assistant.
3. Read the health score and **To address**. Broken routes and assistant status conflicts cost 12 points each. Historical long sessions appear under **Recent usage** without affecting the score. Open a finding to see its suggested next step.

The same plugin works on macOS, Windows and Linux. Open the panel in plugin-enabled Mira desktop or web. The phone catalog can show the listing, and Mira currently offers this type of panel on desktop and web only. The panel adapts to narrow touch screens. Tap a question mark for help. From an unbound touch panel, copy the request and send it from the chat yourself. On Mira web, the script checks the connected computer or cloud space.

## Use as needed

- **Check rule conflicts.** Add your rule files under **What is checked**, then click **Check rule conflicts**. This review uses AI credits. Conflicts, file and line references, impact and suggested changes appear under **Last rule-conflict review**.
- **Set up recurring inspections.** Under **Recurring inspections**, choose the cadence, time and time zone, whether to add an AI review, and whether to run quietly. Click **Send inspection plan** and check the assistant’s confirmation.
- **Archive oversized notes.** Follow the size finding’s guidance. Back up the notes and archive older complete `## Done` entries. Keep about 15 recent entries and all active rules and lessons, then run the check again.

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

**Easiest: say it in plain words.** Under *What is checked* at the bottom of the panel there is a text box. Enter your own file paths and limits.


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
| `aliases` | Alternate names used in your space |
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
