#!/usr/bin/env node
// Builds a small made-up space in a temp folder and checks the checkup finds exactly what was planted.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { runCheckup, withDiff, renderText, loadConfig, glob, dataDir, expand } from '../skills/rules-checkup/scripts/checkup.mjs';
import { reportConflictReview, reportResult } from '../pro.mira/functions.js';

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
w('notes/lead.md', Array.from({ length: 12 }, (_, i) => '- 2026-06-0' + (i % 9 + 1) + ' did a thing with old-bot and OLD-BOT, also Old Faithful').join('\n') + '\n');
w('notes/OLD-BOT.md', '- retired\n');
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
  memoryDirs: [path.join(tmp, 'memory')], watchNames: ['OLD-BOT'],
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
ok('a live assistant called switched off is high risk', () => assert.ok(has('status', 'high', /"Coder Two" is switched off, but the roster has it on/)));
ok('a switched-off assistant still routed to is flagged once, not on the line that says it is off', () => {
  const f = r.findings.find((x) => /"Night Owl" is switched off on the roster but still used/.test(x.title));
  assert.ok(f); assert.match(f.detail, /^1 place/); assert.equal(f.line, 5);
});
ok('a plain word equal to a short id is not a mention', () => assert.equal(count(/Lead Bot/), 0));
ok('seat list: unknown and switched-off ids are high, the forbidden list is left alone', () => {
  assert.ok(has('roster', 'high', /"nobody"/));
  assert.ok(has('status', 'high', /Seat list names "Night Owl"/));
  assert.equal(count(/Seat list names "Night Owl"/), 1);
});
ok('limits: over is flagged with a meter, near is a low warning', () => {
  const over = r.findings.find((f) => f.check === 'limit' && /floor\.md is over/.test(f.title));
  assert.deepEqual(over.meter, { have: 6, max: 5 }); assert.equal(over.severity, 'mid');
  assert.ok(has('limit', 'low', /near\.md is nearly full: 95 \/ 100/));
  assert.ok(has('limit', 'mid', /lead\.md is over its limit: 12 lines/));
});
ok('notes: a file with no owner is flagged; history lines about a gone assistant are only a low note; archives are skipped', () => {
  assert.ok(has('roster', 'low', /Notes with no owner: vanished\.md/));
  assert.ok(has('roster', 'low', /no longer on the roster.*lead\.md/));
  assert.ok(!r.findings.some((f) => /archive/.test(f.file || '')));
});
ok('sessions: recently completed long sessions only appear in usage, based on the latest reading', () => {
  const s = r.usage;
  assert.equal(s.length, 1); assert.match(s[0].file, /s-long$/); assert.match(s[0].title, /650k/);
  assert.ok(!r.findings.some((f) => f.check === 'session'));
  assert.equal(r.summary.penalties.activeSessions, 0);
  assert.equal(r.checked.sessions, 2);
});
ok('sessions: a recent running session is scored even if 20 completed sessions used more', () => {
  const dir = 'activity/agent';
  for (let i = 0; i < 21; i++) {
    const f = w(dir + '/past-' + i + '/turns.jsonl', turn(950000));
    fs.utimesSync(f, new Date(now - 1000), new Date(now - 1000));
    w(dir + '/past-' + i + '/record.json', JSON.stringify({ runState: 'completed' }));
  }
  for (const [id, age] of [['running', 1000], ['stuck', 2 * 864e5]]) {
    const f = w(dir + '/' + id + '/turns.jsonl', turn(410000));
    fs.utimesSync(f, new Date(now - age), new Date(now - age));
    w(dir + '/' + id + '/record.json', JSON.stringify({ runState: 'running' }));
  }
  const c = runCheckup({ ...cfg, ruleFiles: [], seatLists: [], memoryDirs: [], sessions: { dir: path.join(tmp, 'activity') } }, { now });
  assert.equal(c.usage.length, 20);
  assert.equal(c.summary.recentUsage, 22);
  assert.equal(c.summary.action, 1);
  assert.match(c.findings[0].file, /running$/);
  assert.equal(c.summary.score, 97);
});
ok('repeated spellings on one line and case variants across backups, watch names and notes deduplicate', () => {
  const f = r.findings.filter((f) => f.check === 'roster' && /lead\.md$/.test(f.file));
  assert.equal(f.length, 1);
  assert.match(f[0].detail, /^12 place\(s\) \(line 1, 2, 3, 4, 5, 6…\)/);
});
ok('weights: a broken route costs 12, note overages are capped at 4, low warnings at 2', () => {
  for (let i = 0; i < 8; i++) w('weighted/seat-' + i + '.md', 'one\ntwo\nthree\n');
  const locals = Array.from({ length: 8 }, (_, i) => ({ id: 'seat-' + i }));
  const roster = w('weighted-roster.json', JSON.stringify(locals));
  const routing = w('weighted-routing.md', 'Route to `old-bot`.\n');
  const weighted = runCheckup({ ...cfg, roster, ruleFiles: [
    { path: path.join(tmp, 'weighted/*.md'), kind: 'notes', maxLines: 1, maxChars: 15 }, { path: routing },
  ], seatLists: [], memoryDirs: [], sessions: { dir: path.join(tmp, 'none') } }, { now });
  assert.equal(weighted.summary.action, 1);
  assert.equal(weighted.summary.reminders, 16);
  assert.deepEqual(weighted.summary.penalties, { routing: 12, ruleSize: 0, notesSize: 4, activeSessions: 0, memory: 0, minor: 2 });
  assert.equal(weighted.summary.score, 82);
});
ok('Windows paths honor USERPROFILE, APPDATA, legacy configs, mixed separators and UNC shares', () => {
  const env = { USERPROFILE: 'C:/Users/Example', APPDATA: 'D:/Roaming' };
  assert.equal(dataDir(env, 'win32', () => false), 'D:\\Roaming\\rules-checkup');
  assert.equal(dataDir(env, 'win32', (p) => p.includes('\\.config\\')), 'C:\\Users\\Example\\.config\\rules-checkup');
  assert.equal(expand('~\\.mirasim/chat\\*.md', { ...env, MIRASIM_HOME: '~/Custom Mira' }, 'win32'), 'C:\\Users\\Example\\Custom Mira\\chat\\*.md');
  assert.equal(expand('//server/share\\rules/*.md', env, 'win32'), '\\\\server\\share\\rules\\*.md');
  assert.equal(dataDir({ USERPROFILE: env.USERPROFILE }, 'win32', () => false), 'C:\\Users\\Example\\AppData\\Roaming\\rules-checkup');
});
ok('Linux uses absolute XDG_CONFIG_HOME, preserves a legacy config, and honors explicit overrides', () => {
  const env = { HOME: '/home/example', XDG_CONFIG_HOME: '/etc/user-config' };
  assert.equal(dataDir(env, 'linux', () => false), '/etc/user-config/rules-checkup');
  assert.equal(dataDir(env, 'linux', (p) => p.startsWith('/home/')), '/home/example/.config/rules-checkup');
  assert.equal(dataDir({ ...env, XDG_CONFIG_HOME: 'relative' }, 'linux', () => false), '/home/example/.config/rules-checkup');
  assert.equal(dataDir({ ...env, RULES_CHECKUP_HOME: '~/custom' }, 'linux'), '/home/example/custom');
});
ok('CRLF and UTF-8 BOM preserve JSON reading, line numbers and character budgets', () => {
  const content = 'First line\nRoute to `old-bot`.\n';
  const item = w('line endings/file.md', '\uFEFF' + content.replace(/\n/g, '\r\n'));
  const cfg2 = { ...cfg, ruleFiles: [{ path: path.dirname(item) + '\\*.md', maxChars: content.length, maxLines: 2 }], seatLists: [], memoryDirs: [] };
  const config = w('bom/config.json', '\uFEFF' + JSON.stringify(cfg2, null, 2).replace(/\n/g, '\r\n'));
  const scan = runCheckup(loadConfig(config).cfg, { now });
  assert.equal(scan.checked.ruleFiles, 1);
  assert.ok(scan.findings.filter((f) => f.check === 'limit').every((f) => f.severity === 'low'));
  assert.equal(scan.findings.find((f) => f.check === 'roster').line, 2);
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
ok('command line: --rule-files resolves current paths and exclusions without writing report state', () => {
  const file = w('inventory/config.json', fs.readFileSync(cfgFile));
  const j = JSON.parse(run('--config', file, '--rule-files', '--json'));
  assert.equal(j.configFile, file);
  assert.equal(j.files.length, r.checked.ruleFiles);
  assert.equal(j.files.find((f) => f.path.endsWith('lead.md')).kind, 'notes');
  assert.ok(!j.files.some((f) => /\.archive\.md$|\.bak-/.test(f.path)));
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['config.json']);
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

ok('Done and its subsections are skipped only for name checks in notes; headings can be customized or disabled', () => {
  const content = '# Notes\n## dOnE ###\n- old-bot\n### Older\n- old-bot\n```md\n## Example\n```\n- old-bot\n## Lessons\n- old-bot\n## Previous\n- old-bot\n';
  const note = w('history/lead.md', content);
  const rule = w('history/rules.md', content);
  const local = { ...cfg, ruleFiles: [{ path: note, kind: 'notes' }, { path: rule }] };
  const hit = (options, file) => runCheckup({ ...local, ...options }, { now }).findings
    .find((f) => f.file === file && f.check === 'roster');
  assert.equal(hit({}, note).line, 11);
  assert.match(hit({}, note).detail, /^2 place/);
  assert.equal(hit({}, rule).line, 3);
  assert.equal(hit({ notesHistoryHeadings: [] }, note).line, 3);
  assert.match(hit({ notesHistoryHeadings: ['Done', 'Previous'] }, note).detail, /^1 place/);
  assert.ok(runCheckup(local, { now }).findings.some((f) => f.check === 'roster' && f.file.endsWith('pools.json')));
});

const bigNotes = runCheckup({ ...cfg, ruleFiles: [{ path: w('large/lead.md', '## Lessons\n- Keep all rules\n## Done\n' + '- finished\n'.repeat(41)), kind: 'notes', maxLines: 40 }] }, { now });
const over = bigNotes.findings.find((f) => f.check === 'limit');
ok('oversized notes give a safe, concrete archive plan and keep the 40-line limit', () => {
  assert.deepEqual(over.meter, { have: 44, max: 40 });
  assert.equal(over.kind, 'notes');
  assert.match(over.hint, /## Done.*\.archive\.md.*_archive\/.*15.*active lessons and rules/);
});

const sensitive = 'value-for-testing';
const excerptFile = w('excerpts/routes.md', '- old-bot: use https://example.test/path?private=1 and ' +
  ['','Users','example','private notes.md'].join('/') + ' `password=' + sensitive + '` ' + 'long '.repeat(100));
const excerptReport = runCheckup({ ...cfg, ruleFiles: [{ path: excerptFile }] }, { now });
const lineFinding = excerptReport.findings.find((f) => f.file === excerptFile);
ok('line-level evidence is redacted before truncation', () => {
  assert.ok(excerptReport.evidenceRedacted);
  assert.equal(lineFinding.line, 1);
  assert.match(lineFinding.evidence, /^- old-bot:/);
  assert.match(lineFinding.evidence, /\[url\].*\[path\].*\[redacted\]/);
  assert.doesNotMatch(lineFinding.evidence, new RegExp(sensitive + '|example'));
  const longLine = w('excerpts/long.md', '- old-bot: ' + 'word '.repeat(100));
  const finding = runCheckup({ ...cfg, ruleFiles: [{ path: longLine }] }, { now }).findings.find((f) => f.file === longLine);
  assert.equal(Array.from(finding.evidence).length, 161);
  assert.ok(finding.evidence.endsWith('…'));
});

const mockStore = new Map(), ctx = { space: { storage: {
  async get(k) { return { value: mockStore.get(k) }; },
  async set(k, v) { mockStore.set(k, v); },
} } };
const conflict = { title: 'Conflicting approvals', detail: 'The two instructions require different approval steps.',
  suggestion: 'Clarify the scoped exception.', references: [{ file: '~/example/one.md', line: 2 }, { file: '~/example/two.md', line: 9 }] };
assert.deepEqual(await reportConflictReview({ conflicts: [conflict], unreadable: ['~/example/missing.md'] }, ctx), { ok: true, shown: 1, newConflicts: 1 });
const conflictReview = mockStore.get('conflictReview');
ok('review includes dates, both file references and remediation alongside ordinary findings', () => {
  assert.ok(Number.isFinite(Date.parse(conflictReview.generatedAt)));
  assert.deepEqual(conflictReview.findings[0].references, conflict.references);
  assert.equal(conflictReview.findings[0].hint, conflict.suggestion);
  assert.deepEqual(conflictReview.unreadable, ['~/example/missing.md']);
});
await reportResult({ report: excerptReport }, ctx);
assert.equal((await reportConflictReview({ conflicts: [{ ...conflict, references: [{ file: 'x', line: 0 }] }] }, ctx)).ok, false);
assert.equal(mockStore.get('conflictReview'), conflictReview);
assert.equal((await reportConflictReview({ conflicts: [conflict] }, ctx)).newConflicts, 0);
assert.deepEqual(await reportConflictReview({ conflicts: [] }, ctx), { ok: true, shown: 0, newConflicts: 0 });
ok('review survives scan pushes and bad submissions, detects repeats, and accepts a clean review', () => {
  assert.equal(mockStore.get('report'), excerptReport);
  assert.deepEqual(mockStore.get('conflictReview').findings, []);
});

// Run the real panel script with just its rendering entry point replaced.
const panel = fs.readFileSync(path.join(root, 'pro.mira/ui/panel.html'), 'utf8').split('<script>')[1].split('</script>')[0];
const panelStore = new Map(), sent = [], drafts = [];
function panelLogic(bound, lang) {
  const win = { space: {
    storage: { async set(key, value) { panelStore.set(key, value); } },
    session: { async send(id, selection) { sent.push({ id, selection, saved: panelStore.get('inspectionPlan') }); } },
    ui: { fillComposer(text) { drafts.push(text); } },
  } };
  const nodes = new Map();
  function element(tag = 'div') {
    return {
      tagName: tag.toUpperCase(), children: [], dataset: {}, attributes: new Map(), open: false,
      appendChild(child) { this.children.push(child); },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      get firstElementChild() { return this.children[0]; },
      get lastElementChild() { return this.children.at(-1); },
      addEventListener() {},
      setAttribute(key, value) { this.attributes.set(key, value); },
    };
  }
  const document = {
    createElement: element,
    createTextNode: (text) => text,
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    },
  };
  vm.runInNewContext(panel.replace('  boot();', '  render = function () {}; state.bound = bound; window.logic = { state, planSelection, savePlan, fixSelection, words, selectedFindings, disclosure, explain, presentation, planBox, reviewBox };'),
    { window: win, bound, navigator: { language: lang }, document,
      setTimeout: () => 0, clearTimeout: () => {} });
  return win.logic;
}
const bound = panelLogic(true, 'en'), unbound = panelLogic(false, 'zh');
bound.state.report = { ...excerptReport, findings: [lineFinding, over] };
bound.state.review = conflictReview;
const picked = [lineFinding, over, conflictReview.findings[0]];
for (const f of picked) bound.state.sel[f.id] = true;
ok('single and batch fix payloads carry excerpts, archive advice and conflict references', () => {
  const single = bound.fixSelection(lineFinding);
  const batch = Array.from(bound.selectedFindings(), bound.fixSelection);
  assert.equal(single.evidence, lineFinding.evidence);
  assert.match(batch[1].hint, /## Done/);
  assert.equal(batch[2].references.length, 2);
  assert.ok(unbound.words('fix', batch).includes(lineFinding.evidence));
  bound.state.hidden[picked[2].id] = true;
  assert.equal(bound.selectedFindings().length, 2);
  bound.state.report.evidenceRedacted = false;
  assert.equal(bound.fixSelection(lineFinding).evidence, undefined);
});

const plan = { frequency: 'custom', day: 'thu', time: '16:30', timeZone: 'Asia/Shanghai', content: 'review', quiet: false };
await bound.savePlan(plan);
await unbound.savePlan({ ...plan, frequency: 'off', quiet: true });
ok('schedule saves before sending, supports presets and custom time, and drafts a disable request without a bound session', () => {
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, 'schedule');
  assert.deepEqual({ ...sent[0].selection }, plan);
  assert.equal(sent[0].saved.time, '16:30');
  assert.equal(panelStore.get('inspectionPlan').frequency, 'off');
  assert.equal(panelStore.get('inspectionPlan').time, null);
  assert.match(drafts[0], /关闭定期巡检/);
  assert.equal(bound.planSelection({ ...plan, frequency: 'daily' }).day, null);
  assert.equal(bound.planSelection({ ...plan, frequency: 'biweekly' }).day, 'mon');
  assert.equal(bound.planSelection({ ...plan, frequency: 'weekly' }).time, '09:00');
});

ok('the two disclosures start closed and restore an open section without changing the other', () => {
  assert.equal(bound.planBox().firstElementChild.open, false);
  assert.equal(bound.reviewBox().open, false);
  bound.state.open['schedule-plan'] = true;
  assert.equal(bound.planBox().firstElementChild.open, true);
  assert.equal(bound.reviewBox().open, false);
});

ok('the bilingual help covers credit use, conflict reviews, handoff and scoring', () => {
  assert.equal(bound.explain('intro').items.length, 4);
  assert.equal(unbound.explain('intro').items.length, 4);
  assert.match(bound.explain('intro').items[1][1], /zero model credits/);
  assert.match(unbound.explain('intro').items[2][1], /模型额度/);
  assert.match(unbound.explain('intro').items[3][1], /由你发送/);
  assert.match(bound.explain('score').text, /12 points.*1 per file/);
});

ok('surface hints preserve touch capability and do not classify a narrow desktop browser as a phone', () => {
  const presentation = bound.presentation;
  assert.deepEqual({ ...presentation({}, 'Chromium', false, true) }, { surface: 'web', touch: false, narrow: true });
  assert.deepEqual({ ...presentation(null, 'Electron/38.0', false, false) }, { surface: 'desktop', touch: false, narrow: false });
  assert.deepEqual({ ...presentation({}, 'iPhone', false, true) }, { surface: 'phone', touch: true, narrow: true });
  assert.deepEqual({ ...presentation({ surface: 'web' }, 'iPhone', true, true) }, { surface: 'web', touch: true, narrow: true });
});

if (process.platform === 'linux') ok('Linux globs preserve the case of file names', () => {
  const upper = w('case/Rules.md', 'upper');
  const lower = w('case/rules.md', 'lower');
  assert.deepEqual(glob(path.join(path.dirname(upper), 'R*.md')), [upper]);
  assert.deepEqual(glob(path.join(path.dirname(lower), 'r*.md')), [lower]);
});

ok('quiet scheduled scans still print new reminders and keep the last report current', () => {
  const file = w('quiet/config.json', JSON.stringify({ ...cfg, ruleFiles: [], seatLists: [], memoryDirs: [] }));
  assert.equal(run('--config', file, '--quiet-if-clean', '--json'), '');
  const note = w('quiet/lead.md', '## Lessons\n- old-bot\n');
  fs.writeFileSync(file, JSON.stringify({ ...cfg, ruleFiles: [{ path: note, kind: 'notes' }], seatLists: [], memoryDirs: [] }));
  const result = JSON.parse(run('--config', file, '--quiet-if-clean', '--json'));
  assert.equal(result.summary.action, 0);
  assert.equal(result.diff.new, 1);
  assert.equal(run('--config', file, '--quiet-if-clean', '--json'), '');
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'last-report.json'))).diff.new, 0);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log('\nALL ' + n + ' TESTS PASSED');
