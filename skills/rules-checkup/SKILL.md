---
name: rules-checkup
description: Run a read-only health check of the rules, assistant roster, notes and memories of a Mira space (规矩体检 / 规则体检 / 记忆体检). Use when asked to check, audit or tidy rules and memories, when asked why work was routed to an assistant that no longer exists, when a rule or notes file may be too long, to find sessions that grew too long, or when the Rules Checkup panel asks for a run.
---

# Rules Checkup

`scripts/checkup.mjs` (beside this file) is the whole check: one plain Node script with no dependencies. It calls no model and uses no network, and it never edits what it checks. Run it; do not redo its checks by reading the files yourself.

```sh
node scripts/checkup.mjs --push          # plain-language report, and show it in the Rules Checkup panel
node scripts/checkup.mjs --push --json   # the same as one JSON line (what the panel's buttons ask for)
node scripts/checkup.mjs --quiet-if-clean --push   # for a schedule: prints nothing unless something new needs a look
```

It runs the same on macOS, Windows and Linux; paths in the config may be written with `/` and `~` on all three.

Where `node` is missing, Mira's own runtime runs it: `ELECTRON_RUN_AS_NODE=1 /Applications/Mira.app/Contents/MacOS/Mira scripts/checkup.mjs …` (Windows: `%LOCALAPPDATA%\Programs\Mira\Mira.exe`).

If the output says the panel could not be reached (`"pushed":false`), call the tool `rules_checkup_report_result` with `report` set to the JSON from `--json`.

## What it checks

| Check | Finds |
|---|---|
| Roster | Rule files and seat lists that name an assistant who is no longer on the roster; notes files whose owner is gone |
| Status | Text that calls a live assistant switched off, or still routes to one that is off. The roster's live state is the truth |
| Size | Rule and notes files over (or close to) their limit of lines, characters or numbered rules |
| Sessions | Recent sessions whose context grew past the limit |
| Memory | Index lines pointing at missing files, memories missing from the index, undated memories, lines whose stated end date has passed, "temporary" lines left too long |

## Settings

Everything it reads and every threshold is in one file, `~/.config/rules-checkup/config.json` (`--init` writes a starter; `--config FILE` uses another). Nothing about a particular space is built in.

- `ruleFiles`: the files to read, each with optional `maxLines` / `maxChars` / `maxItems`; `kind: "notes"` marks per-assistant notes named `<id>.md`.
- `seatLists`: JSON files that list assistant ids, with the `keys` of the arrays to read.
- `memoryDirs`, `sessions.maxContextTokens`, `sessions.recentDays`, `memory.staleDays`, `warnRatio`.
- `aliases` (other spellings of an assistant), `watchNames` (names that must not appear), `ignore` (finding ids to leave out).

When the person asks to change what is checked (the panel's text box, or in chat): edit only this config file, back it up first as `config.json.bak-<YYYYMMDD-HHMMSS>`, check that every path you add exists, keep it valid JSON, then run the checkup again.

Numbers can be changed without opening the file: `node scripts/checkup.mjs --set sessions.maxContextTokens=400000` (the old config is backed up first).

## Rules for you

- Reporting: say the counts in plain words and point at the panel. Quiet when clean.
- The check is read-only. Fix a finding only when the person asked for that finding to be fixed: back the file up first (`<name>.bak-<YYYYMMDD-HHMMSS>`), make the smallest change, never delete (move to `_archive`), then run the checkup again.
- A finding on a line that names several assistants may be a false alarm: read the line before acting on it.
- Running it on a schedule is the person's call; set one up only when they ask.
