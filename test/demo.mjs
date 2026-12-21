#!/usr/bin/env node
// Builds a small made-up space and prints its checkup report, for screenshots and for trying the panel.
//   node test/demo.mjs zh|en > report.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCheckup, withDiff } from '../skills/rules-checkup/scripts/checkup.mjs';
const lang = process.argv[2] === 'zh' ? 'zh' : 'en';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-demo-'));
const w = (rel, text) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const now = Date.now();
const day = (n) => new Date(now - n * 864e5).toISOString().slice(0, 10);
w('roster.json', JSON.stringify({ assistants: [{ id: 'lead', name: 'Lead' }, { id: 'coder-2', name: 'Coder Two' }, { id: 'reviewer-1', name: 'Reviewer One' }, { id: 'night-owl', name: 'Night Owl', disabled: true }] }));
w('roster.json.bak-1', JSON.stringify({ assistants: [{ id: 'old-faithful', name: 'Old Faithful' }] }));
w('rules/routing.md', ['# Routing', '- Hard bugs go to `old-faithful`.', '- Old Faithful also signs off releases.', '- Reviewer One is disabled; skip reviews for now.', '- Overnight runs go to Night Owl.', '- ' + day(75) + ' temporary: skip the linter this week.'].join('\n') + '\n');
w('rules/ground-rules.md', Array.from({ length: 11 }, (_, i) => (i + 1) + '. Rule ' + (i + 1)).join('\n') + '\n');
w('notes/lead.md', Array.from({ length: 58 }, (_, i) => '- ' + day(i % 20) + ' did a thing').join('\n') + '\n');
w('notes/coder-2.md', Array.from({ length: 37 }, (_, i) => '- ' + day(i % 20) + ' did a thing').join('\n') + '\n');
w('notes/intern.md', '- hello\n');
w('pools.json', JSON.stringify({ roles: { build: { primary: ['coder-2'], backup: ['night-owl'] } } }));
w('memory/MEMORY.md', '- [Style](style.md) — x\n- [Old deploy steps](deploy.md) — y\n');
w('memory/style.md', 'written ' + day(40) + '\n');
w('memory/keys.md', 'no index line\n');
const turn = (t) => JSON.stringify({ usage: { contextUsedTokens: t } }) + '\n';
w('sessions/claude/a1/turns.jsonl', turn(742000)); w('sessions/claude/a1/record.json', JSON.stringify({ title: 'Rebuild the checkout flow', runState: 'running' }));
w('sessions/codex/b2/turns.jsonl', turn(388000)); w('sessions/codex/b2/record.json', JSON.stringify({ title: 'Migrate the image pipeline' }));
w('sessions/claude/c3/turns.jsonl', turn(42000));
const p = (x) => path.join(tmp, x);
const cfg = { roster: p('roster.json'), rosterBackups: p('roster.json.bak*'),
  ruleFiles: [{ path: p('rules/routing.md') }, { path: p('rules/ground-rules.md'), maxItems: 12 }, { path: p('notes/*.md'), kind: 'notes', maxLines: 40 }],
  seatLists: [{ path: p('pools.json'), keys: ['primary', 'backup'] }], memoryDirs: [p('memory')],
  sessions: { dir: p('sessions'), maxContextTokens: 300000, recentDays: 7 }, memory: { staleDays: 30 }, warnRatio: 0.9, aliases: {}, watchNames: [], ignore: [] };
const r = withDiff(runCheckup(cfg, { lang, now }), null);
r.configFile = '~/.config/rules-checkup/config.json'; r.configFound = true;
fs.rmSync(tmp, { recursive: true, force: true });
const real = fs.realpathSync(os.tmpdir());
process.stdout.write(JSON.stringify(r).split(tmp).join('~/my-space').split(path.join(real, path.basename(tmp))).join('~/my-space'));
