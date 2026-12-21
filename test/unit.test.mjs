#!/usr/bin/env node
// Builds a small made-up space in a temp folder and checks the checkup finds exactly what was planted.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCheckup, withDiff, renderText, loadConfig, glob } from '../skills/rules-checkup/scripts/checkup.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const script = path.join(root, 'skills/rules-checkup/scripts/checkup.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-checkup-'));
const w = (rel, text) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const now = new Date(2026, 5, 15, 12).getTime();
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('PASS:', name); };

w('assistants.json', JSON.stringify({ assistants: [
  { id: 'lead', name: 'Lead Bot' }, { id: 'coder-2', name: 'Coder Two' }, { id: 'night', name: 'Night Owl', disabled: true },
] }));
w('assistants.json.bak-1', JSON.stringify({ assistants: [{ id: 'lead', name: 'Lead Bot' }, { id: 'old-bot', name: 'Old Faithful' }] }));
w('rules/routing.md', [
  '# Routing',
  '- Hard bugs go to `old-bot`.',            // gone
  '- Old Faithful reviews releases.',         // gone, by name
  '- Coder Two is disabled, do not use.',     // live, said off
  '- Night work goes to Night Owl.',          // off, still used
  '- Night Owl is disabled.',                 // off and said so: fine
  '- A lead engineer may override.',          // "lead" as a plain word: fine
  '- Discount valid until 2026-01-31.',       // expired
  '- 2026-03-01 temporary: skip the linter for now.', // stale temporary
  '- 2026-06-10 temporary: use the staging key.',     // recent temporary: fine
].join('\n') + '\n');
w('rules/floor.md', Array.from({ length: 6 }, (_, i) => (i + 1) + '. Rule ' + (i + 1)).join('\n') + '\n');
w('rules/near.md', 'x'.repeat(95));
w('rules/floor.md.bak-20260101', '- send it to `old-bot`\n');
w('notes/lead.md', Array.from({ length: 12 }, (_, i) => '- 2026-06-0' + (i % 9 + 1) + ' did a thing with old-bot').join('\n') + '\n');
w('notes/lead.archive.md', '- old-bot\n'.repeat(99));
w('notes/vanished.md', '- nothing\n');
w('pools.json', JSON.stringify({ roles: { a: { primary: ['lead', 'nobody'], backup: ['night'] } }, forbidden: ['night'] }));
w('memory/MEMORY.md', '- [One](one.md) — x\n- [Gone](gone.md) — y\n');
w('memory/one.md', 'written 2026-05-01\n');
w('memory/stray.md', 'no index line\n');
const turn = (t) => JSON.stringify({ usage: { contextUsedTokens: t } }) + '\n';
w('sessions/claude/s-long/turns.jsonl', turn(100) + turn(650000));
w('sessions/claude/s-long/record.json', JSON.stringify({ title: 'A very long job', runState: 'completed' }));
w('sessions/claude/s-short/turns.jsonl', turn(900000) + turn(1200));
w('sessions/codex/s-old/turns.jsonl', turn(900000));
for (const f of ['sessions/claude/s-long/turns.jsonl', 'sessions/claude/s-short/turns.jsonl']) fs.utimesSync(path.join(tmp, f), new Date(now - 3600e3), new Date(now - 3600e3));
fs.utimesSync(path.join(tmp, 'sessions/codex/s-old/turns.jsonl'), new Date(now - 30 * 864e5), new Date(now - 30 * 864e5));

const cfgFile = w('cfg/config.json', JSON.stringify({
  lang: 'en',
  roster: path.join(tmp, 'assistants.json'), rosterBackups: path.join(tmp, 'assistants.json.bak*'),
  ruleFiles: [
    { path: path.join(tmp, 'rules/*.md') },
    { path: path.join(tmp, 'rules/floor.md'), maxItems: 5 },
    { path: path.join(tmp, 'rules/near.md'), maxChars: 100 },
    { path: path.join(tmp, 'notes/*.md'), kind: 'notes', maxLines: 10, exclude: ['*.archive.md'] },
  ],
  seatLists: [{ path: path.join(tmp, 'pools.json'), keys: ['primary', 'backup', 'forbidden'] }],
  memoryDirs: [path.join(tmp, 'memory')],
  sessions: { dir: path.join(tmp, 'sessions'), maxContextTokens: 300000, recentDays: 7 },
}));

const { cfg } = loadConfig(cfgFile);
const r = runCheckup(cfg, { lang: 'en', now });
const has = (check, sev, re) => r.findings.some((f) => f.check === check && f.severity === sev && re.test(f.title + ' ' + (f.file || '')));
const count = (re) => r.findings.filter((f) => re.test(f.title)).length;

ok('glob expands a star in the last segment', () => assert.equal(glob(path.join(tmp, 'rules/*.md')).length, 3));
ok('a gone assistant in a rule file is a high finding (by id and by name: one finding each)', () => {
  assert.ok(has('roster', 'high', /no longer on the roster.*routing\.md/));
  assert.equal(r.findings.filter((f) => f.check === 'roster' && /routing\.md/.test(f.file)).length, 1);
  assert.match(r.findings.find((f) => f.check === 'roster' && /routing\.md/.test(f.file)).detail, /^2 place/);
});
ok('a backup copy of a rule file is never read', () => assert.ok(!r.findings.some((f) => /\.bak/.test(f.file || ''))));
ok('a live assistant called switched off is flagged', () => assert.ok(has('status', 'mid', /"Coder Two" is switched off, but the roster has it on/)));
ok('a switched-off assistant still routed to is flagged once, not on the line that says it is off', () => {
  const f = r.findings.find((x) => /"Night Owl" is switched off on the roster but still used/.test(x.title));
  assert.ok(f); assert.match(f.detail, /^1 place/); assert.equal(f.line, 5);
});
ok('a plain word equal to a short id is not a mention', () => assert.equal(count(/Lead Bot/), 0));
ok('seat list: unknown id is high, switched-off id is mid, the forbidden list is left alone', () => {
  assert.ok(has('roster', 'high', /"nobody"/));
  assert.equal(count(/Seat list names "Night Owl"/), 1);
});
ok('limits: over is flagged with a meter, near is a low warning', () => {
  const over = r.findings.find((f) => f.check === 'limit' && /floor\.md is over/.test(f.title));
  assert.deepEqual(over.meter, { have: 6, max: 5 }); assert.equal(over.severity, 'mid');
  assert.ok(has('limit', 'low', /near\.md is nearly full: 95 \/ 100/));
  assert.ok(has('limit', 'mid', /lead\.md is over its limit: 12 lines/));
});
ok('notes: a file with no owner is flagged; history lines about a gone assistant are only a low note; archives are skipped', () => {
  assert.ok(has('roster', 'mid', /Notes with no owner: vanished\.md/));
  assert.ok(has('roster', 'low', /no longer on the roster.*lead\.md/));
  assert.ok(!r.findings.some((f) => /archive/.test(f.file || '')));
});
ok('sessions: only a recent session whose LAST reading is over the limit', () => {
  const s = r.findings.filter((f) => f.check === 'session');
  assert.equal(s.length, 1); assert.match(s[0].file, /s-long$/); assert.match(s[0].title, /650k/);
  assert.equal(r.checked.sessions, 2);
});
ok('memory: dead index line, unlisted file, expired line, stale temporary line', () => {
  assert.ok(has('memory', 'mid', /1 memory index line\(s\) point at files that are gone/));
  assert.ok(has('memory', 'low', /1 memory file\(s\) are missing from the index/));
  const e = r.findings.find((f) => /end date has passed/.test(f.title)); assert.equal(e.line, 8);
  const t = r.findings.find((f) => /"temporary" line/.test(f.title)); assert.equal(t.line, 9); assert.match(t.title, /has 1 /);
});
ok('ignore drops a finding and the summary counts it', () => {
  const id = r.findings[0].id;
  const r2 = runCheckup({ ...cfg, ignore: [id] }, { lang: 'en', now });
  assert.equal(r2.findings.length, r.findings.length - 1); assert.equal(r2.summary.ignored, 1);
  assert.ok(!r2.findings.some((f) => f.id === id));
});
ok('ids are stable between runs, and the diff counts new and resolved', () => {
  const a = runCheckup(cfg, { lang: 'en', now }); const b = runCheckup(cfg, { lang: 'zh', now });
  assert.deepEqual(a.findings.map((f) => f.id).sort(), b.findings.map((f) => f.id).sort());
  const prev = { generatedAt: 'x', findings: [...a.findings.slice(1).map((f) => ({ id: f.id })), { id: 'was-here' }] };
  const d = withDiff(a, prev).diff;
  assert.equal(d.new, 1); assert.equal(d.resolved, 1); assert.equal(a.findings.filter((f) => f.isNew).length, 1);
  assert.equal(withDiff(runCheckup(cfg, { lang: 'en', now }), null).diff.first, true);
});
ok('a missing roster skips the roster checks and says so, the rest still runs', () => {
  const r3 = runCheckup({ ...cfg, roster: path.join(tmp, 'nope.json') }, { lang: 'en', now });
  assert.ok(r3.notes.some((t) => /No roster/.test(t)));
  assert.ok(!r3.findings.some((f) => f.check === 'roster' || f.check === 'status'));
  assert.ok(r3.findings.some((f) => f.check === 'limit'));
});
ok('a clean space reads "all clear" in both languages and scores 100', () => {
  const clean = { ...cfg, ruleFiles: [{ path: path.join(tmp, 'rules/near.md') }], seatLists: [], memoryDirs: [], sessions: { dir: path.join(tmp, 'none') } };
  const c = runCheckup(clean, { lang: 'zh', now });
  assert.equal(c.summary.total, 0); assert.equal(c.summary.score, 100);
  assert.match(renderText(withDiff(c, null)), /一切正常/);
  assert.match(renderText(withDiff(runCheckup(clean, { lang: 'en', now }), null)), /all clear/);
});
ok('the checkup changed none of the files it read', () => {
  assert.equal(fs.readFileSync(path.join(tmp, 'rules/floor.md'), 'utf8').split('\n').length, 7);
  assert.deepEqual(fs.readdirSync(path.join(tmp, 'rules')).sort(), ['floor.md', 'floor.md.bak-20260101', 'near.md', 'routing.md']);
});

const env = { ...process.env, RULES_CHECKUP_HOME: path.join(tmp, 'home'), MIRASIM_HOME: path.join(tmp, 'no-mira') };
const run = (...a) => execFileSync(process.execPath, [script, ...a], { env, encoding: 'utf8' });
ok('command line: --init writes a config once and keeps it the second time', () => {
  assert.match(run('--init'), /config written/); assert.match(run('--init'), /kept as it is/);
});
ok('command line: --set changes one number, backs the config up, refuses anything else', () => {
  run('--set', 'sessions.maxContextTokens=400000', '--json');
  const home = path.join(tmp, 'home');
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).sessions.maxContextTokens, 400000);
  assert.ok(fs.readdirSync(home).some((x) => /^config\.json\.bak-\d{8}-\d{6}$/.test(x)));
  assert.throws(() => run('--set', 'roster=/etc/passwd'));
  assert.throws(() => run('--set', 'sessions.maxContextTokens=5'));
});
ok('command line: --json is one JSON line; --push without Mira says so and still reports; --quiet-if-clean is silent', () => {
  const j = JSON.parse(run('--config', cfgFile, '--push', '--json'));
  assert.equal(j.plugin, 'rules-checkup'); assert.equal(j.push.pushed, false); assert.ok(j.findings.length > 5);
  assert.equal(run('--config', cfgFile, '--quiet-if-clean').trim(), '');   // second run: nothing new
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log('\nALL ' + n + ' TESTS PASSED');
