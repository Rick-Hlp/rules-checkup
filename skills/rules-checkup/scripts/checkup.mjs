#!/usr/bin/env node
// Rules Checkup — a read-only health check for the rules, rosters, notes and
// memories a multi-assistant Mira space runs on. Plain Node, no dependencies,
// no model calls, no network (only the loopback link to the local Mira window
// when --push is given). It never edits a rule, note or memory file.
//
//   node checkup.mjs                 plain-language report
//   node checkup.mjs --json          machine-readable report
//   node checkup.mjs --push          also show it in the Rules Checkup panel
//   node checkup.mjs --init          write a starter config (keeps an existing one)
//   node checkup.mjs --set a.b=1     change one setting in the config (backs it up first)
//   node checkup.mjs --quiet-if-clean   print nothing unless something new needs a look
//   node checkup.mjs --config FILE --lang zh|en --strict

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.1.4';
const PLUGIN_NAME = 'rules-checkup';

// ───────────────────────── paths & config ─────────────────────────

export function mirasimHome(env = process.env) {
  return env.MIRASIM_HOME && env.MIRASIM_HOME.trim() ? env.MIRASIM_HOME.trim() : path.join(os.homedir(), '.mirasim');
}

export function dataDir(env = process.env) {
  if (env.RULES_CHECKUP_HOME && env.RULES_CHECKUP_HOME.trim()) return env.RULES_CHECKUP_HOME.trim();
  return path.join(os.homedir(), '.config', PLUGIN_NAME);
}

export function expand(p, env = process.env) {
  let s = String(p || '');
  if (s.startsWith('~/.mirasim/') || s === '~/.mirasim') s = mirasimHome(env) + s.slice('~/.mirasim'.length);
  else if (s === '~' || s.startsWith('~/')) s = os.homedir() + s.slice(1);
  return path.resolve(s);
}

export function tilde(p) {
  const h = os.homedir();
  return p === h || p.startsWith(h + path.sep) ? '~' + p.slice(h.length).split(path.sep).join('/') : p;
}

export const DEFAULT_CONFIG = {
  version: 1,
  // "auto" follows the system language; "zh" or "en" pins it.
  lang: 'auto',
  // The live roster of assistants: the single source of truth for who exists and who is switched off.
  roster: '~/.mirasim/chat/assistants.json',
  // Old copies of the roster; assistants found only here count as "gone".
  rosterBackups: '~/.mirasim/chat/assistants.json.bak*',
  // Text files that tell assistants what to do. Each may carry limits:
  // maxLines, maxChars, maxItems (numbered rules). kind "notes" = one file per assistant, named <id>.md.
  ruleFiles: [
    { path: '~/.mirasim/chat/matrix-job.md', maxChars: 8000 },
    { path: '~/.mirasim/chat/assistant-memory/*.md', kind: 'notes', maxLines: 40, exclude: ['*.archive.md'] },
  ],
  // JSON files that list assistant ids (routing pools…). `keys` names the arrays to read.
  seatLists: [],
  // Folders of memory files with a MEMORY.md index.
  memoryDirs: ['~/.claude/projects/*/memory'],
  sessions: { dir: '~/.mirasim/sessions', maxContextTokens: 300000, recentDays: 7 },
  memory: { staleDays: 30 },
  // A limit counts as "nearly full" from this share of it.
  warnRatio: 0.9,
  // Extra spellings of an assistant: { "<id>": ["Nickname", …] }.
  aliases: {},
  // Names that must not appear in any rule file (retired seats the backups no longer hold).
  watchNames: [],
  // Finding ids to leave out for good.
  ignore: [],
};

export function configPath(env = process.env) {
  return path.join(dataDir(env), 'config.json');
}

export function loadConfig(file) {
  let user = {};
  let found = false;
  try { user = JSON.parse(fs.readFileSync(file, 'utf8')); found = true; } catch (e) {
    if (e.code !== 'ENOENT') throw Object.assign(new Error('config is not valid JSON: ' + file + ' — ' + e.message), { code: 'bad_config' });
  }
  const cfg = { ...DEFAULT_CONFIG, ...user };
  cfg.sessions = { ...DEFAULT_CONFIG.sessions, ...(user.sessions || {}) };
  cfg.memory = { ...DEFAULT_CONFIG.memory, ...(user.memory || {}) };
  for (const k of ['ruleFiles', 'seatLists', 'memoryDirs', 'watchNames', 'ignore']) if (!Array.isArray(cfg[k])) cfg[k] = DEFAULT_CONFIG[k];
  if (!cfg.aliases || typeof cfg.aliases !== 'object') cfg.aliases = {};
  return { cfg, found };
}

function pickLang(cfg, flag, env = process.env) {
  const v = flag || cfg.lang;
  if (v === 'zh' || v === 'en') return v;
  const sys = [env.RULES_CHECKUP_LANG, env.LC_ALL, env.LC_MESSAGES, env.LANG, Intl.DateTimeFormat().resolvedOptions().locale].filter(Boolean).join(' ');
  return /zh/i.test(sys) ? 'zh' : 'en';
}

// ───────────────────────── small tools ─────────────────────────

function globRe(pat) {
  return new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$');
}

// `*` and `?` inside any path segment; no `**`.
export function glob(pattern) {
  const abs = expand(pattern);
  // Split off the root first: on Windows it is "C:\\" and must not come back as a segment.
  const root = path.parse(abs).root;
  const parts = abs.slice(root.length).split(/[\\/]/).filter(Boolean);
  let acc = [root];
  for (const seg of parts) {
    const next = [];
    if (!/[*?]/.test(seg)) {
      for (const base of acc) { const p = path.join(base, seg); if (fs.existsSync(p)) next.push(p); }
    } else {
      const re = globRe(seg);
      for (const base of acc) {
        let names = [];
        try { names = fs.readdirSync(base); } catch (_) { continue; }
        for (const n of names.sort()) if (re.test(n)) next.push(path.join(base, n));
      }
    }
    acc = next;
    if (!acc.length) break;
  }
  return acc;
}

const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return null; } };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
const cut = (s, n = 140) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return [...t].length > n ? [...t].slice(0, n).join('') + '…' : t; };
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fid = (...parts) => crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 10);
const num = (n) => Number(n).toLocaleString('en-US');

// ───────────────────────── roster ─────────────────────────

function rosterOf(json) {
  const list = Array.isArray(json) ? json : json && Array.isArray(json.assistants) ? json.assistants : [];
  const out = [];
  for (const a of list) {
    if (!a || typeof a !== 'object' || !a.id) continue;
    out.push({ id: String(a.id), name: String(a.name || a.id).trim(), disabled: a.disabled === true || a.enabled === false || a.archived === true });
  }
  return out;
}

// An id is "distinctive" when it can be matched as a bare word without drowning in
// ordinary prose: `gemini-2` yes, `claude` or `x` no (those need backticks or ai-<id>).
const distinctive = (id) => id.length >= 4 && /[-_\d]/.test(id);
const cleanName = (n) => String(n || '').replace(/[。.．\s]+$/u, '').trim();

function matcherFor(id, names) {
  const alts = ['`' + esc(id) + '`', '(?<![\\w-])ai-' + esc(id) + '(?![\\w-])', '@' + esc(id) + '(?![\\w-])'];
  if (distinctive(id)) alts.push('(?<![\\w./-])' + esc(id) + '(?![\\w-]|\\.[a-z])');
  for (const n of names) {
    const c = cleanName(n);
    if ([...c].length < 3 || c.toLowerCase() === id.toLowerCase()) continue;
    alts.push(/^[\w .-]+$/.test(c) ? '(?<![\\w-])' + esc(c) + '(?![\\w-])' : esc(c));
  }
  return new RegExp(alts.join('|'), 'giu');
}

const STOP_RE = /停用|禁用|已下线|不再使用|已移除|disabled|deprecated|retired|switched off|no longer (?:used|active)/giu;
const NEAR = 40;

function stopNear(line, at, len) {
  STOP_RE.lastIndex = 0;
  let m;
  while ((m = STOP_RE.exec(line))) {
    const gap = m.index >= at ? m.index - (at + len) : at - (m.index + m[0].length);
    if (gap <= NEAR) return true;
  }
  return false;
}

// ───────────────────────── the checkup ─────────────────────────

export function runCheckup(cfg, opts = {}) {
  const lang = opts.lang || 'en';
  const now = opts.now || Date.now();
  const L = (zh, en) => (lang === 'zh' ? zh : en);
  const findings = [];
  const checked = { roster: null, assistants: 0, disabled: 0, gone: 0, ruleFiles: 0, seatLists: 0, memoryDirs: 0, memoryFiles: 0, sessions: 0 };
  const notes = [];
  const add = (f) => { f.id = fid(f.check, f.file || '', f.key || f.title); delete f.key; findings.push(f); };

  // roster — who exists, who is off, who is gone
  const rosterFile = expand(cfg.roster);
  const rosterJson = readJson(rosterFile);
  const roster = rosterJson ? rosterOf(rosterJson) : [];
  checked.roster = tilde(rosterFile);
  checked.assistants = roster.length;
  checked.disabled = roster.filter((a) => a.disabled).length;
  if (!rosterJson) {
    notes.push(L('没找到助手名册：' + tilde(rosterFile) + '。跟名册有关的检查这次跳过，其余照常。', 'No roster at ' + tilde(rosterFile) + '. Roster checks were skipped; the rest ran.'));
  }
  const live = new Map(roster.map((a) => [a.id, a]));
  const gone = new Map();
  if (rosterJson && cfg.rosterBackups) {
    for (const f of glob(cfg.rosterBackups)) {
      for (const a of rosterOf(readJson(f) || {})) {
        if (live.has(a.id)) continue;
        const g = gone.get(a.id) || { id: a.id, names: new Set() };
        g.names.add(a.name);
        gone.set(a.id, g);
      }
    }
  }
  for (const w of cfg.watchNames || []) {
    const id = String(w).trim();
    const known = (m) => [...m.keys()].some((k) => k.toLowerCase() === id.toLowerCase());
    if (id && !known(live) && !known(gone)) gone.set(id, { id, names: new Set([id]), watched: true });
  }

  // rule files
  const files = [];
  const seen = new Set();
  for (const spec of cfg.ruleFiles || []) {
    if (!spec || !spec.path) continue;
    const ex = (spec.exclude || []).map(globRe);
    const hits = glob(spec.path).filter((f) => !ex.some((re) => re.test(path.basename(f))) && !/\.bak[-.\w]*$/i.test(f));
    if (!hits.length && !/[*?]/.test(spec.path)) notes.push(L('配置里的文件不存在，已跳过：' + spec.path, 'Listed file not found, skipped: ' + spec.path));
    for (const f of hits) {
      // A file named twice (a folder pattern, then the file itself with its own limit) is read once, with both specs' settings.
      if (seen.has(f)) { const e = files.find((x) => x.file === f); e.spec = { ...e.spec, ...spec, path: e.spec.path }; continue; }
      let st; try { st = fs.statSync(f); } catch (_) { continue; }
      if (!st.isFile()) continue;
      const text = readText(f);
      if (text == null) continue;
      seen.add(f);
      files.push({ file: f, spec, text, lines: text.split('\n') });
    }
  }
  checked.ruleFiles = files.length;

  if (rosterJson) {
    // notes with no owner
    for (const { file, spec } of files) {
      if (spec.kind !== 'notes') continue;
      const id = path.basename(file).replace(/\.md$/i, '');
      if (live.has(id)) continue;
      if (!gone.has(id)) gone.set(id, { id, names: new Set(), fromNotes: true });
      add({
        check: 'roster', severity: 'mid', file: tilde(file), key: 'orphan',
        title: L('这份笔记没有主人：' + path.basename(file), 'Notes with no owner: ' + path.basename(file)),
        detail: L('名册里没有叫「' + id + '」的助手，这份笔记不会再被谁读到。', 'No assistant "' + id + '" is on the roster, so nobody reads these notes any more.'),
        hint: L('确认不用了就归档；如果是助手改了名，把文件名改成新的 id。', 'Archive it if it is no longer needed; if the assistant was renamed, rename the file to the new id.'),
      });
    }
    checked.gone = gone.size;

    const aliasOf = (id) => (Array.isArray(cfg.aliases[id]) ? cfg.aliases[id] : []);
    const goneM = [...gone.values()].map((g) => ({ g, re: matcherFor(g.id, [...g.names, ...aliasOf(g.id)]) }));
    const liveM = roster.map((a) => ({ a, re: matcherFor(a.id, [a.name, ...aliasOf(a.id)]) }));

    for (const { file, lines, spec } of files) {
      const selfId = spec.kind === 'notes' ? path.basename(file).replace(/\.md$/i, '') : null;
      if (selfId && !live.has(selfId)) continue; // already reported as notes with no owner
      const ghost = new Map();
      const saidOff = new Map();
      const stillOn = new Map();
      lines.forEach((line, i) => {
        if (!line.trim()) return;
        for (const { g, re } of goneM) {
          if (g.id === selfId) continue;
          re.lastIndex = 0;
          const m = re.exec(line);
          if (m) { const e = ghost.get(g.id) || { g, at: [] }; e.at.push({ n: i + 1, line, word: m[0] }); ghost.set(g.id, e); }
        }
        for (const { a, re } of liveM) {
          re.lastIndex = 0;
          let m; let off = false; let hit = null;
          while ((m = re.exec(line))) { hit = hit || m; if (stopNear(line, m.index, m[0].length)) off = true; if (m[0].length === 0) re.lastIndex++; }
          if (!hit) continue;
          if (selfId) continue; // notes are a dated log of what happened, not routing
          if (!a.disabled && off) { const e = saidOff.get(a.id) || { a, at: [] }; e.at.push({ n: i + 1, line }); saidOff.set(a.id, e); }
          if (a.disabled && !off && a.id !== selfId) { const e = stillOn.get(a.id) || { a, at: [] }; e.at.push({ n: i + 1, line }); stillOn.set(a.id, e); }
        }
      });
      const where = (at) => at.slice(0, 6).map((x) => x.n).join(L('、', ', ')) + (at.length > 6 ? '…' : '');
      for (const { g, at } of ghost.values()) {
        add({
          check: 'roster', severity: selfId ? 'low' : 'high', file: tilde(file), line: at[0].n, key: 'gone:' + g.id,
          title: L('提到了已经不在名册里的助手「' + cleanName(at[0].word.replace(/`/g, '')) + '」', 'Mentions an assistant that is no longer on the roster: "' + cleanName(at[0].word.replace(/`/g, '')) + '"'),
          detail: selfId
            ? L('共 ' + at.length + ' 处（第 ' + where(at) + ' 行）。如果只是记录过去的事可以不管；如果是在教人找它干活，就得改。', at.length + ' place(s) (line ' + where(at) + '). Fine if it only records the past; fix it if it tells anyone to hand it work.')
            : L('共 ' + at.length + ' 处（第 ' + where(at) + ' 行）。照这里的写法去派活会派空。', at.length + ' place(s) (line ' + where(at) + '). Work routed by this text goes nowhere.'),
          evidence: cut(at[0].line),
          hint: L('把这几处换成现在在岗的助手，或删掉这一段。', 'Point these places at an assistant that exists, or remove them.'),
        });
      }
      for (const { a, at } of saidOff.values()) {
        add({
          check: 'status', severity: 'mid', file: tilde(file), line: at[0].n, key: 'saidOff:' + a.id,
          title: L('这里说「' + a.name + '」停用了，名册里其实是启用的', 'Says "' + a.name + '" is switched off, but the roster has it on'),
          detail: L('共 ' + at.length + ' 处（第 ' + where(at) + ' 行）。以名册的实时状态为准；同一行里提到多个助手时可能是误报，请看一眼原文。', at.length + ' place(s) (line ' + where(at) + '). The roster is the truth; a line naming several assistants may be a false alarm — read it.'),
          evidence: cut(at[0].line),
          hint: L('把「停用」的说法删掉或改成现状。', 'Remove the "switched off" wording or bring it up to date.'),
        });
      }
      for (const { a, at } of stillOn.values()) {
        add({
          check: 'status', severity: 'mid', file: tilde(file), line: at[0].n, key: 'stillOn:' + a.id,
          title: L('「' + a.name + '」在名册里已停用，这里还当它在用', '"' + a.name + '" is switched off on the roster but still used here'),
          detail: L('共 ' + at.length + ' 处（第 ' + where(at) + ' 行）。', at.length + ' place(s) (line ' + where(at) + ').'),
          evidence: cut(at[0].line),
          hint: L('要么在名册里重新启用它，要么把这里换成在岗的助手。', 'Either switch it back on, or route to an assistant that is on.'),
        });
      }
    }

    // id lists in JSON
    for (const spec of cfg.seatLists || []) {
      if (!spec || !spec.path) continue;
      for (const f of glob(spec.path)) {
        const json = readJson(f);
        if (!json) { notes.push(L('读不了这份 JSON，已跳过：' + tilde(f), 'Could not read this JSON, skipped: ' + tilde(f))); continue; }
        checked.seatLists++;
        const keys = new Set(spec.keys && spec.keys.length ? spec.keys : ['primary', 'backup', 'members', 'assistants']);
        const walk = (o, trail) => {
          if (Array.isArray(o)) { o.forEach((v) => walk(v, trail)); return; }
          if (!o || typeof o !== 'object') return;
          for (const [k, v] of Object.entries(o)) {
            if (keys.has(k) && Array.isArray(v)) {
              for (const id of v) {
                if (typeof id !== 'string') continue;
                const at = [...trail, k].join(' › ');
                if (!live.has(id)) {
                  add({ check: 'roster', severity: 'high', file: tilde(f), key: 'seat:' + at + ':' + id,
                    title: L('席位表里的「' + id + '」不在名册里', 'Seat list names "' + id + '", which is not on the roster'),
                    detail: L('位置：' + at + '。按这张表选人会选到一个不存在的助手。', 'At ' + at + '. Picking from this list picks an assistant that does not exist.'),
                    hint: L('换成在岗助手的 id，或从表里删掉。', 'Replace it with a live id or remove it.') });
                } else if (live.get(id).disabled && k !== 'forbidden') {
                  add({ check: 'status', severity: 'mid', file: tilde(f), key: 'seatOff:' + at + ':' + id,
                    title: L('席位表里的「' + live.get(id).name + '」已停用', 'Seat list names "' + live.get(id).name + '", which is switched off'),
                    detail: L('位置：' + at + '。', 'At ' + at + '.'),
                    hint: L('重新启用它，或从这一格里拿掉。', 'Switch it back on, or take it out of this slot.') });
                }
              }
            } else walk(v, [...trail, k]);
          }
        };
        walk(json, []);
      }
    }
  }

  // limits
  const ratio = Number(cfg.warnRatio) > 0 && Number(cfg.warnRatio) < 1 ? Number(cfg.warnRatio) : 0.9;
  for (const { file, spec, text, lines } of files) {
    const measures = [
      ['maxLines', text.endsWith('\n') ? lines.length - 1 : lines.length, L('行', 'lines')],
      ['maxChars', [...text].length, L('个字符', 'characters')],
      ['maxItems', lines.filter((l) => /^\s*\d+[.、)）]\s*\S/.test(l)).length, L('条', 'numbered rules')],
    ];
    for (const [key, have, unit] of measures) {
      const max = Number(spec[key]);
      if (!(max > 0)) continue;
      if (have > max) {
        add({ check: 'limit', severity: have > max * 1.25 ? 'high' : 'mid', file: tilde(file), key,
          title: L(path.basename(file) + ' 超长了：' + num(have) + ' ' + unit + '（上限 ' + num(max) + '）', path.basename(file) + ' is over its limit: ' + num(have) + ' ' + unit + ' (limit ' + num(max) + ')'),
          detail: L('超出 ' + num(have - max) + ' ' + unit + '。写得越长，助手每次开工要读的就越多，也越容易漏看。', num(have - max) + ' over. The longer it is, the more every assistant reads on every start — and the more it misses.'),
          hint: L('把过时的挪去归档，重复的合成一句。', 'Archive what is out of date and merge what repeats.'),
          meter: { have, max } });
      } else if (have >= max * ratio) {
        add({ check: 'limit', severity: 'low', file: tilde(file), key: key + ':near',
          title: L(path.basename(file) + ' 快满了：' + num(have) + ' / ' + num(max) + ' ' + unit, path.basename(file) + ' is nearly full: ' + num(have) + ' / ' + num(max) + ' ' + unit),
          detail: L('还没超，提前提醒一下。', 'Not over yet — an early warning.'),
          hint: L('下次往里加东西前先清一清。', 'Clear some out before adding more.'),
          meter: { have, max } });
      }
    }
  }

  // long sessions
  const sc = cfg.sessions || {};
  const sdir = expand(sc.dir || DEFAULT_CONFIG.sessions.dir);
  const maxCtx = Number(sc.maxContextTokens) > 0 ? Number(sc.maxContextTokens) : 300000;
  const since = now - (Number(sc.recentDays) > 0 ? Number(sc.recentDays) : 7) * 864e5;
  const long = [];
  for (const agentDir of glob(path.join(sdir, '*'))) {
    let names = [];
    try { names = fs.readdirSync(agentDir); } catch (_) { continue; }
    for (const n of names) {
      const turns = path.join(agentDir, n, 'turns.jsonl');
      let st; try { st = fs.statSync(turns); } catch (_) { continue; }
      if (st.mtimeMs < since) continue;
      checked.sessions++;
      const used = lastContextTokens(turns, st.size);
      if (used > maxCtx) {
        const rec = readJson(path.join(agentDir, n, 'record.json')) || {};
        const ref = /\(([\w+.-]+#\d+)/.exec(String(rec.title || ''));
        const title = ref ? ref[1].replace(/\+usr_\w+/, '') + (rec.preview ? ' · ' + cut(rec.preview, 40) : '') : cut(rec.title || n, 56);
        long.push({ agent: path.basename(agentDir), id: n, used, title, at: st.mtimeMs, running: rec.runState === 'running' });
      }
    }
  }
  long.sort((a, b) => b.used - a.used);
  for (const s of long.slice(0, 20)) {
    add({ check: 'session', severity: s.used > maxCtx * 2 && (s.running || now - s.at < 864e5) ? 'high' : 'mid', file: tilde(path.join(sdir, s.agent, s.id)), key: s.agent + ':' + s.id,
      title: L('会话太长了：约 ' + num(Math.round(s.used / 1000)) + 'k（上限 ' + num(Math.round(maxCtx / 1000)) + 'k）', 'Session is very long: about ' + num(Math.round(s.used / 1000)) + 'k tokens (limit ' + num(Math.round(maxCtx / 1000)) + 'k)'),
      detail: L('「' + s.title + '」· ' + s.agent + ' · 最后活动 ' + new Date(s.at).toLocaleString('zh-CN', { hour12: false }) + (s.running ? ' · 还在跑' : '') + '。会话越长，每说一句话花的额度越多。',
        '"' + s.title + '" · ' + s.agent + ' · last active ' + new Date(s.at).toLocaleString('en-US', { hour12: false }) + (s.running ? ' · still running' : '') + '. The longer a session, the more every message costs.'),
      hint: L('让它写几行交接摘要，然后新开一个会话接着做。', 'Have it write a short hand-over, then continue in a fresh session.'),
      meter: { have: s.used, max: maxCtx } });
  }
  if (long.length > 20) notes.push(L('超长会话共 ' + long.length + ' 个，只列了最长的 20 个。', long.length + ' long sessions; the longest 20 are listed.'));

  // memories and dated lines
  const staleDays = Number(cfg.memory && cfg.memory.staleDays) > 0 ? Number(cfg.memory.staleDays) : 30;
  const DATE_RE = /\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}|(?<![\d.])\d{1,2}[-/]\d{1,2}(?![\d.])|\d{1,2}月\d{1,2}[日号]/;
  for (const pat of cfg.memoryDirs || []) {
    for (const dir of glob(pat)) {
      let st; try { st = fs.statSync(dir); } catch (_) { continue; }
      if (!st.isDirectory()) continue;
      checked.memoryDirs++;
      const all = fs.readdirSync(dir).filter((n) => /\.md$/i.test(n) && n !== 'MEMORY.md');
      checked.memoryFiles += all.length;
      const index = readText(path.join(dir, 'MEMORY.md'));
      if (index != null) {
        const linked = new Set();
        const re = /\]\(([^)\s]+\.md)\)/g; let m;
        while ((m = re.exec(index))) linked.add(decodeURIComponent(m[1]).replace(/^\.\//, ''));
        const missing = [...linked].filter((n) => !n.includes('/') && !all.includes(n));
        const unlisted = all.filter((n) => !linked.has(n));
        if (missing.length) add({ check: 'memory', severity: 'mid', file: tilde(path.join(dir, 'MEMORY.md')), key: 'missing',
          title: L('记忆目录里有 ' + missing.length + ' 条指向了不存在的文件', missing.length + ' memory index line(s) point at files that are gone'),
          detail: cut(missing.join(L('、', ', ')), 200),
          hint: L('把这几行从目录里删掉，或把文件补回来。', 'Drop these lines from the index or restore the files.') });
        if (unlisted.length) add({ check: 'memory', severity: 'low', file: tilde(dir), key: 'unlisted',
          title: L(unlisted.length + ' 份记忆没登记进目录，助手看不到', unlisted.length + ' memory file(s) are missing from the index, so no assistant sees them'),
          detail: cut(unlisted.join(L('、', ', ')), 200),
          hint: L('在 MEMORY.md 里各补一行，或确认没用就删掉。', 'Add a line for each in MEMORY.md, or delete those not needed.') });
      } else if (all.length) {
        add({ check: 'memory', severity: 'low', file: tilde(dir), key: 'noindex',
          title: L('这个记忆文件夹没有目录（MEMORY.md）', 'This memory folder has no index (MEMORY.md)'),
          detail: L('里面有 ' + all.length + ' 份记忆，但没有目录，助手开工时读不到。', all.length + ' memories, but with no index nothing loads them.'),
          hint: L('补一份目录，每份记忆一行。', 'Add an index with one line per memory.') });
      }
      const undated = [];
      for (const n of all) {
        const t = readText(path.join(dir, n)) || '';
        if (!DATE_RE.test(t)) undated.push(n);
        expiryIn(path.join(dir, n), t.split('\n'));
      }
      if (undated.length >= 3) add({ check: 'memory', severity: 'low', file: tilde(dir), key: 'undated',
        title: L(undated.length + ' 份记忆没写日期', undated.length + ' memory file(s) carry no date'),
        detail: L('没日期就看不出是不是过时了。例：', 'Without a date nobody can tell whether it is stale. E.g. ') + cut(undated.slice(0, 5).join(L('、', ', ')), 160),
        hint: L('以后新写的记忆带上日期；老的看到时顺手补。', 'Date new memories; add dates to old ones as you meet them.') });
    }
  }
  for (const { file, lines } of files) expiryIn(file, lines);

  function expiryIn(file, lines) {
    const EXP = /(到期|有效期至|有效至|过期时间|expires?(?: on)?|valid (?:until|through))[^\d\n]{0,10}(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/i;
    const TEMP = /临时|暂时|暂定|暂且|先这样|本周|这周|今天|明天|temporar(?:y|ily)|for now|this week/i;
    const LEAD = /^\s*[-*]?\s*(?:(\d{4})[-/.])?(\d{1,2})[-/](\d{1,2})(?![\d.])/;
    const expired = [];
    const stale = [];
    lines.forEach((line, i) => {
      const e = EXP.exec(line);
      if (e) {
        const d = new Date(Number(e[2]), Number(e[3]) - 1, Number(e[4]), 23, 59, 59).getTime();
        if (d < now) expired.push({ n: i + 1, line });
        return;
      }
      if (!TEMP.test(line)) return;
      const d = LEAD.exec(line);
      if (!d) return;
      const base = new Date(now);
      let y = d[1] ? Number(d[1]) : base.getFullYear();
      let t = new Date(y, Number(d[2]) - 1, Number(d[3])).getTime();
      if (!d[1] && t > now + 864e5) t = new Date(--y, Number(d[2]) - 1, Number(d[3])).getTime();
      if (now - t > staleDays * 864e5) stale.push({ n: i + 1, line });
    });
    if (expired.length) add({ check: 'memory', severity: 'mid', file: tilde(file), line: expired[0].n, key: 'expired',
      title: L(path.basename(file) + ' 里有 ' + expired.length + ' 条写了到期日，而且已经过了', path.basename(file) + ' has ' + expired.length + ' line(s) whose stated end date has passed'),
      detail: L('第 ' + expired.slice(0, 6).map((x) => x.n).join('、') + ' 行。', 'Line ' + expired.slice(0, 6).map((x) => x.n).join(', ') + '.'),
      evidence: cut(expired[0].line),
      hint: L('过期的删掉或挪去归档；还要用就改日期。', 'Delete or archive what expired; change the date if it still holds.') });
    if (stale.length) add({ check: 'memory', severity: 'low', file: tilde(file), line: stale[0].n, key: 'stale',
      title: L(path.basename(file) + ' 里有 ' + stale.length + ' 条「临时」的话已经放了 ' + staleDays + ' 天以上', path.basename(file) + ' has ' + stale.length + ' "temporary" line(s) older than ' + staleDays + ' days'),
      detail: L('第 ' + stale.slice(0, 6).map((x) => x.n).join('、') + ' 行。临时的话放久了会被当成长期规矩。', 'Line ' + stale.slice(0, 6).map((x) => x.n).join(', ') + '. A temporary note left long enough gets read as a standing rule.'),
      evidence: cut(stale[0].line),
      hint: L('还算数就去掉「临时」的说法，不算数就删。', 'If it still holds, drop the "temporary" wording; if not, delete it.') });
  }

  // wrap up
  const ignore = new Set(cfg.ignore || []);
  const kept = findings.filter((f) => !ignore.has(f.id));
  const rank = { high: 0, mid: 1, low: 2 };
  kept.sort((a, b) => rank[a.severity] - rank[b.severity] || String(a.file).localeCompare(String(b.file)));
  const count = (s) => kept.filter((f) => f.severity === s).length;
  const summary = { high: count('high'), mid: count('mid'), low: count('low'), total: kept.length, ignored: findings.length - kept.length };
  // Each kind of problem can cost at most 25 points, so one noisy area cannot zero the score.
  let lost = 0;
  for (const c of ['roster', 'status', 'limit', 'session', 'memory']) {
    const of = kept.filter((f) => f.check === c);
    lost += Math.min(25, of.reduce((n, f) => n + ({ high: 6, mid: 2, low: 0.5 })[f.severity], 0));
  }
  summary.score = Math.max(0, Math.round(100 - lost));
  summary.byCheck = Object.fromEntries(['roster', 'status', 'limit', 'session', 'memory'].map((c) => [c, kept.filter((f) => f.check === c).length]));
  return {
    plugin: PLUGIN_NAME, version: VERSION, format: 1, lang, generatedAt: new Date(now).toISOString(),
    summary, checked, notes, findings: kept,
    settings: {
      maxContextTokens: maxCtx, recentDays: Number(sc.recentDays) > 0 ? Number(sc.recentDays) : 7, staleDays, warnRatio: ratio,
      ruleFiles: (cfg.ruleFiles || []).map((s) => ({ path: s.path, maxLines: s.maxLines, maxChars: s.maxChars, maxItems: s.maxItems, kind: s.kind })),
      seatLists: (cfg.seatLists || []).map((s) => s.path), memoryDirs: cfg.memoryDirs || [], roster: cfg.roster,
    },
  };
}

// The newest "contextUsedTokens" in the tail of a session's turn log.
function lastContextTokens(file, size) {
  const span = Math.min(size, 256 * 1024);
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(span);
    fs.readSync(fd, buf, 0, span, size - span);
    const s = buf.toString('utf8');
    const re = /"contextUsedTokens":\s*(\d+)/g;
    let m; let last = 0;
    while ((m = re.exec(s))) last = Number(m[1]);
    return last;
  } catch (_) { return 0; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch (_) { /* closed */ } }
}

// What changed since the run before: which findings are new, how many went away.
export function withDiff(report, prev) {
  const before = new Set(prev && Array.isArray(prev.findings) ? prev.findings.map((f) => f.id) : []);
  const first = !prev;
  let fresh = 0;
  for (const f of report.findings) { f.isNew = !first && !before.has(f.id); if (f.isNew) fresh++; }
  const nowIds = new Set(report.findings.map((f) => f.id));
  report.diff = { first, new: fresh, resolved: first ? 0 : [...before].filter((id) => !nowIds.has(id)).length, previousAt: prev ? prev.generatedAt : null };
  return report;
}

export function renderText(r) {
  const zh = r.lang === 'zh';
  const L = (a, b) => (zh ? a : b);
  const out = [];
  const s = r.summary;
  if (!s.total) out.push(L('规矩体检：一切正常，没有要处理的。', 'Rules Checkup: all clear, nothing to do.'));
  else out.push(L('规矩体检：' + s.high + ' 项要处理，' + s.mid + ' 项建议看看，' + s.low + ' 项小提醒。健康分 ' + s.score + '。',
    'Rules Checkup: ' + s.high + ' to fix, ' + s.mid + ' worth a look, ' + s.low + ' minor. Score ' + s.score + '.'));
  if (r.diff && !r.diff.first) out.push(L('比上次：新增 ' + r.diff.new + ' 项，已解决 ' + r.diff.resolved + ' 项。', 'Since last run: ' + r.diff.new + ' new, ' + r.diff.resolved + ' resolved.'));
  const c = r.checked;
  out.push(L('查了：' + c.assistants + ' 个助手（' + c.disabled + ' 个停用）、' + c.ruleFiles + ' 份规则与笔记、' + c.memoryFiles + ' 份记忆、最近的 ' + c.sessions + ' 个会话。',
    'Checked: ' + c.assistants + ' assistants (' + c.disabled + ' off), ' + c.ruleFiles + ' rule and note files, ' + c.memoryFiles + ' memories, ' + c.sessions + ' recent sessions.'));
  const head = { high: L('【要处理】', '[Fix]'), mid: L('【建议看看】', '[Look]'), low: L('【小提醒】', '[Minor]') };
  for (const sev of ['high', 'mid', 'low']) {
    const list = r.findings.filter((f) => f.severity === sev);
    if (!list.length) continue;
    out.push('', head[sev]);
    list.forEach((f, i) => {
      out.push((i + 1) + '. ' + (f.isNew ? L('（新）', '(new) ') : '') + f.title);
      if (f.detail) out.push('   ' + f.detail);
      if (f.file) out.push('   ' + L('位置：', 'Where: ') + f.file + (f.line ? ':' + f.line : ''));
      if (f.evidence) out.push('   ' + L('原文：', 'Text: ') + f.evidence);
      if (f.hint) out.push('   ' + L('怎么办：', 'What to do: ') + f.hint);
    });
  }
  if (r.notes.length) { out.push('', L('备注：', 'Notes:')); r.notes.forEach((n) => out.push('- ' + n)); }
  return out.join('\n');
}

// ───────────────────────── the panel (loopback only) ─────────────────────────

function hostCandidates() {
  const dir = path.join(mirasimHome(), 'run');
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return []; }
  const out = [];
  for (const n of names) {
    const m = /^local-(\d+)\.token$/.exec(n);
    if (!m) continue;
    try {
      const f = path.join(dir, n);
      const token = fs.readFileSync(f, 'utf8').trim();
      if (token) out.push({ port: Number(m[1]), token, at: fs.statSync(f).mtimeMs });
    } catch (_) { /* gone meanwhile */ }
  }
  return out.sort((a, b) => b.at - a.at);
}

// Hands the report to the Rules Checkup panel of the Mira window on this computer.
export async function pushReport(report) {
  if (typeof WebSocket !== 'function') return { pushed: false, reason: 'this Node has no WebSocket (needs Node 22+)' };
  const cands = hostCandidates();
  if (!cands.length) return { pushed: false, reason: 'Mira is not running on this computer' };
  let lastErr = 'no answer';
  for (const c of cands) {
    let ws;
    try {
      ws = new WebSocket('ws://127.0.0.1:' + c.port + '/ws?token=' + encodeURIComponent(c.token));
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('timed out')), 4000);
        ws.addEventListener('open', () => { clearTimeout(t); res(); }, { once: true });
        ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('refused')); }, { once: true });
      });
      const ask = (frame, match, ms = 8000) => new Promise((res, rej) => {
        const h = (e) => { let m; try { m = JSON.parse(String(e.data)); } catch (_) { return; } const v = match(m); if (v !== undefined) { clearTimeout(t); ws.removeEventListener('message', h); res(v); } };
        const t = setTimeout(() => { ws.removeEventListener('message', h); rej(new Error('timed out')); }, ms);
        ws.addEventListener('message', h);
        ws.send(JSON.stringify(frame));
      });
      const ids = new Set();
      try {
        const reqId = 'rc-c-' + Date.now().toString(36);
        const r = await ask({ type: 'contribGet', reqId }, (m) => (m.type === 'contributions' ? m : undefined));
        for (const row of r.rows || []) if (row.plugin && row.plugin.id && String(row.plugin.id).includes(PLUGIN_NAME) && row.state !== 'disabled') ids.add(row.plugin.id);
      } catch (_) { /* fall through to the usual ids */ }
      if (!ids.size) [PLUGIN_NAME + '@dev', PLUGIN_NAME + '@direct'].forEach((x) => ids.add(x));
      const done = [];
      let n = 0;
      for (const id of ids) {
        const reqId = 'rc-' + (++n) + '-' + Date.now().toString(36);
        const r = await ask({ type: 'spaceAppCall', reqId, id: 'plugin:' + id, session: PLUGIN_NAME + '-script', action: 'storage.set', args: { key: 'report', value: report } },
          (m) => (m.type === 'spaceAppResult' && m.reqId === reqId ? m : undefined));
        if (r.ok) done.push(id); else lastErr = r.error && r.error.code === 'not_granted' ? 'not_approved' : (r.error && (r.error.message || r.error.code)) || 'refused';
      }
      try { ws.close(); } catch (_) { /* closed */ }
      if (done.length) return { pushed: true, to: done, port: c.port };
      if (lastErr === 'not_approved') return { pushed: false, reason: lastErr };
    } catch (e) { lastErr = e.message; try { ws && ws.close(); } catch (_) { /* closed */ } }
  }
  return { pushed: false, reason: lastErr };
}

// ───────────────────────── command line ─────────────────────────

function parseArgs(argv) {
  const a = { set: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--json') a.json = true;
    else if (k === '--push') a.push = true;
    else if (k === '--init') a.init = true;
    else if (k === '--strict') a.strict = true;
    else if (k === '--quiet-if-clean') a.quiet = true;
    else if (k === '--help' || k === '-h') a.help = true;
    else if (k === '--version') a.version = true;
    else if (k === '--config') a.config = argv[++i];
    else if (k === '--lang') a.lang = argv[++i];
    else if (k === '--set') a.set.push(argv[++i]);
    else throw Object.assign(new Error('unknown option: ' + k), { code: 'usage' });
  }
  return a;
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function writeConfig(file, cfg) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let backup = null;
  if (fs.existsSync(file)) { backup = file + '.bak-' + stamp(); fs.copyFileSync(file, backup); }
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
  return backup;
}

const SETTABLE = { 'sessions.maxContextTokens': [50000, 5000000], 'sessions.recentDays': [1, 365], 'memory.staleDays': [1, 3650], warnRatio: [0.5, 0.99] };

export async function main(argv = process.argv.slice(2)) {
  const a = parseArgs(argv);
  if (a.version) { console.log(VERSION); return 0; }
  if (a.help) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 15).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return 0;
  }
  const file = a.config ? expand(a.config) : configPath();
  const { cfg, found } = loadConfig(file);

  if (a.init) {
    if (found) { console.log('config kept as it is: ' + file); return 0; }
    writeConfig(file, DEFAULT_CONFIG);
    console.log('config written: ' + file);
    return 0;
  }
  if (a.set.length) {
    const raw = found ? JSON.parse(fs.readFileSync(file, 'utf8')) : { ...DEFAULT_CONFIG };
    for (const kv of a.set) {
      const i = String(kv).indexOf('=');
      const key = i > 0 ? kv.slice(0, i) : '';
      const lim = SETTABLE[key];
      const val = Number(kv.slice(i + 1));
      if (!lim || !Number.isFinite(val) || val < lim[0] || val > lim[1]) {
        console.error('cannot set ' + kv + ' — settable: ' + Object.entries(SETTABLE).map(([k, v]) => k + ' (' + v[0] + '–' + v[1] + ')').join(', '));
        return 64;
      }
      const parts = key.split('.');
      let o = raw;
      for (const p of parts.slice(0, -1)) { if (!o[p] || typeof o[p] !== 'object') o[p] = {}; o = o[p]; }
      o[parts[parts.length - 1]] = val;
    }
    const backup = writeConfig(file, raw);
    console.log('config updated: ' + file + (backup ? ' (backup: ' + backup + ')' : ''));
    return main(argv.filter((x, i, all) => x !== '--set' && all[i - 1] !== '--set'));
  }

  const lang = pickLang(cfg, a.lang);
  const lastFile = path.join(path.dirname(file), 'last-report.json');
  const prev = readJson(lastFile);
  const report = withDiff(runCheckup(cfg, { lang }), prev);
  report.configFile = tilde(file);
  report.configFound = found;
  try { fs.mkdirSync(path.dirname(lastFile), { recursive: true }); fs.writeFileSync(lastFile, JSON.stringify(report)); } catch (_) { /* a read-only home still gets its report */ }

  let push = null;
  if (a.push) push = await pushReport(report);
  const needsLook = report.summary.high + report.summary.mid > 0 && (report.diff.first || report.diff.new > 0);
  if (a.quiet && !needsLook) return 0;
  if (a.json) console.log(JSON.stringify(push ? { ...report, push } : report));
  else {
    console.log(renderText(report));
    if (push) console.log('\n' + (push.pushed ? (lang === 'zh' ? '已送到「规矩体检」面板。' : 'Sent to the Rules Checkup panel.') : push.reason === 'not_approved'
      ? (lang === 'zh' ? '面板还收不到：插件装好了但还没批准。请在 Mira 的「设置 › 插件 › Mira 插件」里找到「规矩体检」点批准，再跑一次。' : 'The panel cannot take it yet: the plugin is installed but not approved. Approve Rules Checkup under Settings › Plugins › Mira plugins, then run this again.')
      : (lang === 'zh' ? '没能送到面板：' : 'Could not reach the panel: ') + push.reason));
  }
  return a.strict && report.summary.high > 0 ? 1 : 0;
}

const isMain = (() => { try { return process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch (_) { return false; } })();
if (isMain) {
  main().then((code) => { process.exitCode = code; }, (e) => { console.error('rules-checkup: ' + e.message); process.exitCode = e.code === 'usage' ? 64 : 2; });
}
