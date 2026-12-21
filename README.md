# Rules Checkup

[中文说明](README.zh-CN.md)

A Mira plugin that gives the rules a multi-assistant space runs on a read-only health check.

Spaces with several assistants collect routing tables, ground rules, per-assistant notes and memory files. They drift: a table still names an assistant that was removed, a note says a seat is off when it was switched back on, a rule file grows until nobody reads the end of it, a session runs for a week and every message in it gets expensive. Rules Checkup finds these and lists them in plain words.

![Rules Checkup](pro.mira/assets/cover.png)

## What it checks

| Check | What it finds |
|---|---|
| Roster | Rule files and seat lists naming an assistant who is no longer on the roster; notes files whose owner is gone |
| Status | Text that calls a live assistant switched off, or still routes work to one that is off. The roster's live state is the truth |
| Size | Rule and notes files over, or close to, their limit of lines, characters or numbered rules |
| Sessions | Recent sessions whose context grew past a limit (300k tokens unless you change it) |
| Memory | Index lines pointing at missing files, memories missing from the index, undated memories, lines whose stated end date has passed, "temporary" lines left too long |

## How it works

- **The scan is one plain script** (`skills/rules-checkup/scripts/checkup.mjs`): Node, no dependencies, no model calls, no network. It never edits what it reads.
- **The panel** (right bar › Apps › Plugin pages › Rules Checkup) shows the latest report: a score, what needs fixing, what is worth a look, and minor notes, each with the file, the line, the text and what to do.
- **Run again** asks the session's assistant to run the script. That costs one short turn; the scan itself costs nothing. You can also run it yourself in a terminal and the panel updates at once:

  ```sh
  node "$(ls -d ~/.mirasim/plugins/cache/*/*rules-checkup*/*/skills/rules-checkup/scripts/checkup.mjs | tail -1)" --push
  ```

- **Nothing is fixed until you say so.** Tick findings, press *Have the assistant fix*, confirm. The assistant backs each file up first, touches only the files those findings name, never deletes, and runs the checkup again.
- **Dismiss** hides a finding in the panel; restore it at the bottom of the page.

## Settings

Everything the checkup reads and every threshold lives in one file, `~/.config/rules-checkup/config.json`. Nothing about a particular space is built in. `node checkup.mjs --init` writes a starter; [`config.example.json`](config.example.json) shows every option.

| Key | Meaning |
|---|---|
| `roster`, `rosterBackups` | The live list of assistants, and old copies of it (assistants found only in old copies count as gone) |
| `ruleFiles` | Files to read, each with optional `maxLines`, `maxChars`, `maxItems`. `kind: "notes"` marks per-assistant notes named `<id>.md`. `exclude` skips file names |
| `seatLists` | JSON files listing assistant ids, with the `keys` of the arrays to read |
| `memoryDirs` | Folders of memory files with a `MEMORY.md` index |
| `sessions.maxContextTokens`, `sessions.recentDays` | When a session counts as too long, and how far back to look |
| `memory.staleDays` | How long a "temporary" line may stay |
| `warnRatio` | The share of a limit from which a file counts as nearly full |
| `aliases`, `watchNames`, `ignore` | Other spellings of an assistant; names that must not appear; finding ids to leave out |

The three numbers people change most are in the panel under *Thresholds*; the script backs the config up before writing it. `~/.mirasim` follows `MIRASIM_HOME`; the config folder follows `RULES_CHECKUP_HOME`.

## Running it on a schedule

Ask an assistant to run `checkup.mjs --quiet-if-clean --push` weekly. It prints nothing unless something new needs a look, so a clean week costs one silent turn.

## Limits, said plainly

- Mentions are matched by name. An id is matched as a bare word only when it is distinctive (`gemini-2`, not `x`); short ids need backticks, `ai-<id>` or `@<id>`. A line naming several assistants can produce a false "switched off" finding: the finding says so, and Dismiss is there for it.
- Notes files are treated as a dated log: a gone assistant mentioned there is a minor note, not a broken rule.
- Session length is read from the last usage line of Mira's own session log; agents that do not record it are skipped.
- The panel needs Mira desktop or web. The script runs anywhere Node 22+ does.

## Permissions

`session:read` and `session:prompt`: the panel's three buttons send fixed prompts (run, fix, settings) into the session you opened it from. It asks for no network host and starts no program by itself.

## Develop

```sh
npm test                                   # 19 checks on a made-up space
~/.mirasim/bin/mirasim-publish plugin check .
~/.mirasim/bin/mirasim-publish plugin dev .
node test/preview.mjs report.json out.html # the panel in a browser, with a stand-in for Mira
```

MIT.
