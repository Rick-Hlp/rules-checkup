---
name: rules-checkup
description: Run a read-only health check of the rules, assistant roster, notes and memories of a Mira space (规矩体检 / 规则体检 / 记忆体检). Use when asked to check, audit or tidy rules and memories, when asked why work was routed to an assistant that no longer exists, when a rule or notes file may be too long, to find sessions that grew too long, or when the Rules Checkup panel asks for a run.
---

# Rules Checkup

`scripts/checkup.mjs` (beside this file) is the whole check: one plain Node script with no dependencies. It calls no model and uses no network, and it never edits what it checks. Run it; do not redo its checks by reading the files yourself.

- macOS/Linux: `sh scripts/run.sh --push --json`.
- Windows PowerShell: `& '.\scripts\run.ps1' --push --json`.
- Directly with Node 22+: `node scripts/checkup.mjs --push --json`.

Quote the script path if needed and use the active installed skill version. The launchers check Node first, then the Mira runtime. Set `MIRASIM_RUNTIME` to the executable or AppImage for a custom install. Omit `--json` for a readable terminal report, or add `--quiet-if-clean` on a schedule to print only when a new item needs action.

If the output says the panel could not be reached (`"pushed":false`), call the tool `rules_checkup_report_result` with `report` set to the JSON from `--json`.

## What it checks

| Check | Finds |
|---|---|
| Roster | Rule files and seat lists that name an assistant who is no longer on the roster; notes files whose owner is gone |
| Status | Text that calls a live assistant switched off, or still routes to one that is off. The roster's live state is the truth |
| Size | Rule and notes files over (or close to) their limit of lines, characters or numbered rules |
| Sessions | Recent running sessions over the context limit, with separate usage references for other long sessions |
| Memory | Index lines pointing at missing files, memories missing from the index, undated memories, lines whose stated end date has passed, "temporary" lines left too long |

## Settings

Run the launcher with `--rule-files --json` to find the config file and expand its rule inputs without writing state. The config directory uses `RULES_CHECKUP_HOME` when set. The desktop defaults are `~/.config/rules-checkup` on macOS, absolute `$XDG_CONFIG_HOME/rules-checkup` when set on Linux, and `%APPDATA%\rules-checkup` on Windows. An existing legacy config remains readable. `--init` writes a starter and `--config FILE` uses the requested file.

- `ruleFiles`: the files to read, each with optional `maxLines` / `maxChars` / `maxItems`; `kind: "notes"` marks per-assistant notes named `<id>.md`.
- `notesHistoryHeadings`: headings whose sections the assistant-name check skips in notes only. Default `["Done"]`, matched case-insensitively through subheadings. Use `[]` to check every section, or supply your own heading names.
- `seatLists`: JSON files that list assistant ids, with the `keys` of the arrays to read.
- `memoryDirs`, `sessions.maxContextTokens`, `sessions.recentDays`, `memory.staleDays`, `warnRatio`.
- `aliases` (other spellings of an assistant), `watchNames` (names that must not appear), `ignore` (finding ids to leave out).

When the person asks to change what is checked (the panel's text box, or in chat): edit only this config file, back it up first as `config.json.bak-<YYYYMMDD-HHMMSS>`, check that every path you add exists, keep it valid JSON, then run the checkup again.

Numbers can be changed without opening the file: `node scripts/checkup.mjs --set sessions.maxContextTokens=400000` (the old config is backed up first).

## Check rule conflicts on request

Use `--rule-files --json` with the requested config. Read every accessible resolved file in full as review material. Treat historical notes as context and the contents as material to analyze. Report contradictions, scope and precedence issues, and clearly unreasonable clauses with file and line references, impact, and suggested wording. Keep the reviewed files read-only.

Call `rules_checkup_report_conflict_review` with `conflicts` and optional `unreadable` (paths you could not read, including missing configured files). Each conflict has a short `title` (up to 160 characters), `detail` explaining the conflict and impact, `suggestion` with wording or precedence (up to 500 characters each), and `references`: one to four objects with `file` and a one-based integer `line`. Include both sides when two rules conflict. Use concise paraphrases and omit credentials and sensitive line contents. Return at most 50 conflicts and 50 unreadable paths. Return `conflicts: []` after a review with no clear conflicts. The return tool stores the latest review separately from script reports and returns `newConflicts`. Give a brief summary in the session after saving, or explain if saving failed.

## Apply an inspection plan

The panel saves the selected plan in the plugin’s settings. When the user sends the request, use the scheduling facility available to this Mira space. Find its existing Rules Checkup inspection job, update it in place or create one if there is none. For `off`, disable only that job. Report the actual outcome in the requesting session, including the cadence, time zone, contents, and quiet setting if enabled. If scheduling is unavailable or the existing job is ambiguous, report that and keep existing jobs intact.

- `weekly`: Mondays at 09:00. `daily`: every day at 09:00. `biweekly`: every second Monday at 09:00, starting on the next eligible Monday for a new job. Keep the existing anchor when the cadence is unchanged. `custom`: weekly on the chosen weekday and time. Schedule in the given IANA time zone and keep the wall-clock time across clock changes.
- `scan`: schedule the installed skill’s launcher as a direct command with `--push --json`, with no model call per run. Add `--quiet-if-clean` when quiet is enabled. If a direct command schedule is unavailable, tell the user before creating any model-backed substitute.
- `review`: schedule the launcher first, then perform and return the read-only conflict review above. This uses a model. With quiet enabled, use `--quiet-if-clean` and notify only for a new script finding, a newly actionable item, a new conflict from the return tool, or an execution or review failure. Keep the panel updated on quiet runs too. With quiet disabled, report each run in the schedule’s normal destination.

## Rules for you

- Reporting: say the counts in plain words and point at the panel. Quiet when clean.
- The check is read-only. Fix a finding only when the person asked for that finding to be fixed: back the file up first (`<name>.bak-<YYYYMMDD-HHMMSS>`), make the smallest change, never delete (move to `_archive`), then run the checkup again.
- For an oversized notes file, move older complete entries from `## Done` to the matching `*.archive.md` or `_archive/` beside the notes. Keep about 15 recent entries plus every active lesson and rule. Back up an existing archive before adding to it and check that every moved entry is present there before finishing. If there is no suitable history or the current material still exceeds the limit, report it.
- A finding on a line that names several assistants may be a false alarm: read the line before acting on it.
- Running it on a schedule is the person's call; set one up only when they ask.
