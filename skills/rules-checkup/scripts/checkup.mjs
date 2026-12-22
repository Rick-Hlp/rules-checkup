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
//   node checkup.mjs --rule-files --json   list resolved rule inputs without scanning or writing state
//   node checkup.mjs --config FILE --lang zh|en --strict

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.3.2';
const PLUGIN_NAME = 'rules-checkup';
const DAY = 864e5;

// ───────────────────────── paths & config ─────────────────────────

const pathApi = (platform) => platform === 'win32' ? path.win32 : path.posix;
const homeDir = (env, platform) => (platform === 'win32' ? env.USERPROFILE || (env.HOMEDRIVE && env.HOMEPATH && env.HOMEDRIVE + env.HOMEPATH) : env.HOME) || os.homedir();
const slash = (s) => s.replace(/\\/g, '/');
const pathKey = (p) => process.platform === 'win32' ? p.toLowerCase() : p;

function resolveHome(p, env, platform) {
  const s = slash(p);
  const expanded = s === '~' || s.startsWith('~/') ? homeDir(env, platform) + s.slice(1) : s;
  return pathApi(platform).resolve(expanded);
}

export function mirasimHome(env = process.env, platform = process.platform) {
  const root = env.MIRASIM_HOME?.trim() || '~/.mirasim';
  return resolveHome(root, env, platform);
}

export function dataDir(env = process.env, platform = process.platform, exists = fs.existsSync) {
  if (env.RULES_CHECKUP_HOME?.trim()) return expand(env.RULES_CHECKUP_HOME.trim(), env, platform);
  const api = pathApi(platform);
  const legacy = api.join(homeDir(env, platform), '.config', PLUGIN_NAME);
  const appData = env.APPDATA?.trim();
  const xdg = env.XDG_CONFIG_HOME?.trim();
  let preferred = legacy;
  if (platform === 'win32') preferred = api.join(appData || api.join(homeDir(env, platform), 'AppData', 'Roaming'), PLUGIN_NAME);
  if (platform === 'linux' && xdg && api.isAbsolute(xdg)) preferred = api.join(xdg, PLUGIN_NAME);
  if (!exists(api.join(preferred, 'config.json')) && exists(api.join(legacy, 'config.json'))) return legacy;
  return preferred;
}

export function expand(p, env = process.env, platform = process.platform) {
  const s = slash(String(p || ''));
  if (s === '~/.mirasim' || s.startsWith('~/.mirasim/')) {
    return pathApi(platform).resolve(mirasimHome(env, platform) + s.slice('~/.mirasim'.length));
  }
  return resolveHome(s, env, platform);
}

export function tilde(p) {
  const h = expand('~');
  return pathKey(p) === pathKey(h) || pathKey(p).startsWith(pathKey(h + path.sep)) ? '~' + slash(p.slice(h.length)) : p;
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
  notesHistoryHeadings: ['Done'],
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
  try { user = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); found = true; } catch (e) {
    if (e.code !== 'ENOENT') throw Object.assign(new Error('config is not valid JSON: ' + file + ' — ' + e.message), { code: 'bad_config' });
  }
  const cfg = { ...DEFAULT_CONFIG, ...user };
  cfg.sessions = { ...DEFAULT_CONFIG.sessions, ...(user.sessions || {}) };
  cfg.memory = { ...DEFAULT_CONFIG.memory, ...(user.memory || {}) };
  for (const k of ['ruleFiles', 'notesHistoryHeadings', 'seatLists', 'memoryDirs', 'watchNames', 'ignore']) if (!Array.isArray(cfg[k])) cfg[k] = DEFAULT_CONFIG[k];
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
  return new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$', process.platform === 'win32' ? 'iu' : 'u');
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

const readText = (f) => { try { return fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'); } catch (_) { return null; } };
const readJson = (f) => { try { return JSON.parse(readText(f)); } catch (_) { return null; } };
const cut = (s, n = 140) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return [...t].length > n ? [...t].slice(0, n).join('') + '…' : t; };
const excerpt = (line) => cut(line
  .replace(/(?:\b(?:authorization|bearer|api[ _-]?key|access[ _-]?token|token|password|secret|credential)\b|密钥|密码|口令)\s*(?:[:=：]|\bis\b)?\s*.+/iu, '[redacted]')
  .replace(/(["'`])(?:\/Users\/|\/home\/|[A-Z]:[\\/]Users[\\/])[^\r\n]+?\1/gi, '[path]')
  .replace(/\b(?:https?|wss?):\/\/[^\s<>"')`]+/gi, '[url]')
  .replace(/(?:\/Users\/|\/home\/|[A-Z]:[\\/]Users[\\/])[^\s<>"'`]+/gi, '[path]')
  .replace(/\b(?:[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:codex|claude|acp):[\w-]+|(?:usr_|dm-ai-)[\w+#.-]+)\b/gi, '[redacted]')
  .replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[redacted]'), 160);

// ATX headings close a section only at the same (or a higher) level.
function historyLines(lines, headings) {
  const skipped = new Set();
  let depth = 0, fence = null;
  for (const [i, line] of lines.entries()) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
    } else if (marker) {
      fence = marker[1];
    } else {
      const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*\r?$/.exec(line);
      if (heading) {
        const level = heading[1].length;
        if (level <= depth) depth = 0;
        const title = heading[2].replace(/\s+#+$/, '').trim().toLowerCase();
        if (!depth && headings.has(title)) depth = level;
      }
    }
    if (depth) skipped.add(i);
  }
  return skipped;
}
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fid = (...parts) => crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 10);
const num = (n) => Number(n).toLocaleString('en-US');

function ruleInputs(cfg, missing = () => {}) {
  const inputs = new Map();
  for (const spec of cfg.ruleFiles || []) {
    if (!spec?.path) continue;
    const ex = (spec.exclude || []).map(globRe);
    const hits = glob(spec.path).filter((f) => !ex.some((re) => re.test(path.basename(f))) && !/\.bak[-.\w]*$/i.test(f));
    if (!hits.length && !/[*?]/.test(spec.path)) missing(spec.path);
    for (const file of hits) {
      try { if (!fs.statSync(file).isFile()) continue; } catch (_) { continue; }
      const key = pathKey(file);
      const previous = inputs.get(key);
      inputs.set(key, { file: previous?.file || file, spec: { ...previous?.spec, ...spec } });
    }
  }
  return [...inputs.values()];
}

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
  const findings = new Map();
  const usage = [];
  const checked = { roster: null, assistants: 0, disabled: 0, gone: 0, ruleFiles: 0, seatLists: 0, memoryDirs: 0, memoryFiles: 0, sessions: 0 };
  const notes = [];
  const add = (f) => {
    f.id = fid(f.check, f.file || '', f.key || f.title);
    delete f.key;
    if (!findings.has(f.id)) findings.set(f.id, f);
  };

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
  const live = new Map(roster.map((a) => [a.id.toLowerCase(), a]));
  const gone = new Map();
  const rememberGone = (id, name) => {
    const key = id.toLowerCase();
    if (live.has(key)) return;
    if (!gone.has(key)) gone.set(key, { id, names: new Set() });
    if (name) gone.get(key).names.add(name);
  };
  if (rosterJson && cfg.rosterBackups) {
    for (const f of glob(cfg.rosterBackups)) {
      for (const a of rosterOf(readJson(f) || {})) rememberGone(a.id, a.name);
    }
  }
  for (const w of cfg.watchNames || []) {
    const id = String(w).trim();
    if (id) rememberGone(id, id);
  }

  // rule files
  const files = [];
  const inputs = ruleInputs(cfg, (p) => notes.push(L('配置里的文件不存在，已跳过：' + p, 'Listed file not found, skipped: ' + p)));
  for (const { file, spec } of inputs) {
    const text = readText(file);
    if (text != null) files.push({ file, spec, text, lines: text.split('\n') });
  }
  checked.ruleFiles = files.length;

  if (rosterJson) {
    // notes with no owner
    for (const { file, spec } of files) {
      if (spec.kind !== 'notes') continue;
      const id = path.basename(file).replace(/\.md$/i, '');
      if (live.has(id.toLowerCase())) continue;
      rememberGone(id);
      add({
        check: 'roster', severity: 'low', file: tilde(file), key: 'orphan',
        title: L('这份笔记没有主人：' + path.basename(file), 'Notes with no owner: ' + path.basename(file)),
        detail: L('名册里没有叫「' + id + '」的助手，这份笔记不会再被谁读到。', 'No assistant "' + id + '" is on the roster, so nobody reads these notes any more.'),
        hint: L('确认不用了就归档；如果是助手改了名，把文件名改成新的 id。', 'Archive it if it is no longer needed; if the assistant was renamed, rename the file to the new id.'),
      });
    }
    checked.gone = gone.size;

    const aliases = new Map();
    for (const [id, names] of Object.entries(cfg.aliases || {})) {
      if (!Array.isArray(names)) continue;
      const key = id.toLowerCase();
      aliases.set(key, [...(aliases.get(key) || []), ...names]);
    }
    const aliasOf = (id) => aliases.get(id.toLowerCase()) || [];
    const goneM = [...gone.values()].map((g) => ({ g, re: matcherFor(g.id, [...g.names, ...aliasOf(g.id)]) }));
    const liveM = roster.map((a) => ({ a, re: matcherFor(a.id, [a.name, ...aliasOf(a.id)]) }));
    const headings = new Set((cfg.notesHistoryHeadings ?? DEFAULT_CONFIG.notesHistoryHeadings)
      .filter((h) => typeof h === 'string').map((h) => h.trim().toLowerCase()).filter(Boolean));

    for (const { file, lines, spec } of files) {
      const selfId = spec.kind === 'notes' ? path.basename(file).replace(/\.md$/i, '').toLowerCase() : null;
      if (selfId && !live.has(selfId)) continue; // already reported as notes with no owner
      const ghost = new Map();
      const saidOff = new Map();
      const stillOn = new Map();
      const history = selfId && headings.size ? historyLines(lines, headings) : new Set();
      lines.forEach((line, i) => {
        if (history.has(i) || !line.trim()) return;
        for (const { g, re } of goneM) {
          if (g.id.toLowerCase() === selfId) continue;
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
          evidence: excerpt(at[0].line),
          hint: L('把这几处换成现在在岗的助手，或删掉这一段。', 'Point these places at an assistant that exists, or remove them.'),
        });
      }
      for (const { a, at } of saidOff.values()) {
        add({
          check: 'status', severity: 'high', file: tilde(file), line: at[0].n, key: 'saidOff:' + a.id,
          title: L('这里说「' + a.name + '」停用了，名册里其实是启用的', 'Says "' + a.name + '" is switched off, but the roster has it on'),
          detail: L('共 ' + at.length + ' 处（第 ' + where(at) + ' 行）。以名册的实时状态为准；同一行里提到多个助手时可能是误报，请看一眼原文。', at.length + ' place(s) (line ' + where(at) + '). The roster is the truth; a line naming several assistants may be a false alarm — read it.'),
          evidence: excerpt(at[0].line),
          hint: L('把「停用」的说法删掉或改成现状。', 'Remove the "switched off" wording or bring it up to date.'),
        });
      }
      for (const { a, at } of stillOn.values()) {
        add({
          check: 'status', severity: 'high', file: tilde(file), line: at[0].n, key: 'stillOn:' + a.id,
          title: L('「' + a.name + '」在名册里已停用，这里还当它在用', '"' + a.name + '" is switched off on the roster but still used here'),
          detail: L('共 ' + at.length + ' 处（第 ' + where(at) + ' 行）。', at.length + ' place(s) (line ' + where(at) + ').'),
          evidence: excerpt(at[0].line),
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
          if (Array.isArray(o)) { o.forEach((v, i) => walk(v, [...trail, String(i)])); return; }
          if (!o || typeof o !== 'object') return;
          for (const [k, v] of Object.entries(o)) {
            if (keys.has(k) && Array.isArray(v)) {
              if (k === 'forbidden') continue;
              for (const id of v) {
                if (typeof id !== 'string') continue;
                const at = [...trail, k].join(' › ');
                const a = live.get(id.toLowerCase());
                if (!a) {
                  add({ check: 'roster', severity: 'high', file: tilde(f), key: 'seat:' + at + ':' + id,
                    title: L('席位表里的「' + id + '」不在名册里', 'Seat list names "' + id + '", which is not on the roster'),
                    detail: L('位置：' + at + '。按这张表选人会选到一个不存在的助手。', 'At ' + at + '. Picking from this list picks an assistant that does not exist.'),
                    hint: L('换成在岗助手的 id，或从表里删掉。', 'Replace it with a live id or remove it.') });
                } else if (a.disabled) {
                  add({ check: 'status', severity: 'high', file: tilde(f), key: 'seatOff:' + at + ':' + a.id,
                    title: L('席位表里的「' + a.name + '」已停用', 'Seat list names "' + a.name + '", which is switched off'),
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
      ['maxLines', !text || text.endsWith('\n') ? lines.length - 1 : lines.length, L('行', 'lines')],
      ['maxChars', [...text].length, L('个字符', 'characters')],
      ['maxItems', lines.filter((l) => /^\s*\d+[.、)）]\s*\S/.test(l)).length, L('条', 'numbered rules')],
    ];
    for (const [key, have, unit] of measures) {
      const max = Number(spec[key]);
      if (!(max > 0)) continue;
      if (have > max) {
        const notesFile = spec.kind === 'notes';
        add({ check: 'limit', severity: 'mid', ...(notesFile ? { section: 'reminder', kind: 'notes' } : {}), file: tilde(file), key,
          title: L(path.basename(file) + ' 超长了：' + num(have) + ' ' + unit + '（上限 ' + num(max) + '）', path.basename(file) + ' is over its limit: ' + num(have) + ' ' + unit + ' (limit ' + num(max) + ')'),
          detail: L('超出 ' + num(have - max) + ' ' + unit + '。写得越长，助手每次开工要读的就越多，也越容易漏看。', num(have - max) + ' over. The longer it is, the more every assistant reads on every start — and the more it misses.'),
          hint: notesFile
            ? L('把 ## Done 中较早的完整历史条目移到同目录对应的 *.archive.md 或 _archive/，保留最近约 15 条和全部现行教训与规则。保留原有归档内容；没有可归档的历史就先说明。', 'Move older complete entries from ## Done to the matching *.archive.md or _archive/ beside the notes. Keep about 15 recent entries and all active lessons and rules. Preserve existing archives; report if there is no suitable history.')
            : L('把过时的挪去归档，重复的合成一句。', 'Archive what is out of date and merge what repeats.'),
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
  const recentDays = Number(sc.recentDays) > 0 ? Number(sc.recentDays) : 7;
  const since = now - recentDays * DAY;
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
        const active = rec.runState === 'running' && now - st.mtimeMs <= DAY;
        long.push({ agent: path.basename(agentDir), id: n, used, title, at: st.mtimeMs, active });
      }
    }
  }
  long.sort((a, b) => b.used - a.used);
  for (const s of long) {
    const entry = { check: 'session', file: tilde(path.join(sdir, s.agent, s.id)), key: s.agent + ':' + s.id,
      title: L('会话太长了：约 ' + num(Math.round(s.used / 1000)) + 'k（上限 ' + num(Math.round(maxCtx / 1000)) + 'k）', 'Session is very long: about ' + num(Math.round(s.used / 1000)) + 'k tokens (limit ' + num(Math.round(maxCtx / 1000)) + 'k)'),
      detail: L('「' + s.title + '」· ' + s.agent + ' · 最后活动 ' + new Date(s.at).toLocaleString('zh-CN', { hour12: false }) + (s.active ? ' · 还在跑。' : '。'),
        '"' + s.title + '" · ' + s.agent + ' · last active ' + new Date(s.at).toLocaleString('en-US', { hour12: false }) + (s.active ? ' · still running.' : '.')),
      hint: s.active
        ? L('让它写几行交接摘要，然后新开一个会话接着做。', 'Have it write a short hand-over, then continue in a fresh session.')
        : L('下次遇到长任务，可以早点交接并另开会话。', 'For the next long task, consider handing over to a fresh session earlier.'),
      meter: { have: s.used, max: maxCtx } };
    if (s.active) add({ ...entry, severity: 'mid' });
    else {
      const { key, ...reference } = entry;
      usage.push({ ...reference, id: fid(entry.check, entry.file, key) });
    }
  }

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
        while ((m = re.exec(index))) {
          let target = m[1];
          try { target = decodeURIComponent(target); } catch (_) { /* a literal percent in the filename */ }
          linked.add(pathKey(slash(target).replace(/^\.\//, '')));
        }
        const basenames = new Set(all.map(pathKey));
        const missing = [...linked].filter((n) => !n.includes('/') && !basenames.has(n));
        const unlisted = all.filter((n) => !linked.has(pathKey(n)));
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
      evidence: excerpt(expired[0].line),
      hint: L('过期的删掉或挪去归档；还要用就改日期。', 'Delete or archive what expired; change the date if it still holds.') });
    if (stale.length) add({ check: 'memory', severity: 'low', file: tilde(file), line: stale[0].n, key: 'stale',
      title: L(path.basename(file) + ' 里有 ' + stale.length + ' 条「临时」的话已经放了 ' + staleDays + ' 天以上', path.basename(file) + ' has ' + stale.length + ' "temporary" line(s) older than ' + staleDays + ' days'),
      detail: L('第 ' + stale.slice(0, 6).map((x) => x.n).join('、') + ' 行。临时的话放久了会被当成长期规矩。', 'Line ' + stale.slice(0, 6).map((x) => x.n).join(', ') + '. A temporary note left long enough gets read as a standing rule.'),
      evidence: excerpt(stale[0].line),
      hint: L('还算数就去掉「临时」的说法，不算数就删。', 'If it still holds, drop the "temporary" wording; if not, delete it.') });
  }

  // wrap up
  const ignore = new Set(cfg.ignore || []);
  const kept = [...findings.values()].filter((f) => !ignore.has(f.id));
  const recentUsage = usage.filter((f) => !ignore.has(f.id));
  const rank = { high: 0, mid: 1, low: 2 };
  kept.sort((a, b) => rank[a.severity] - rank[b.severity] || String(a.file).localeCompare(String(b.file)));
  for (const f of kept) f.section ||= f.severity === 'low' ? 'reminder' : 'action';
  const count = (s) => kept.filter((f) => f.severity === s).length;
  const action = kept.filter((f) => f.section === 'action').length;
  const summary = { high: count('high'), mid: count('mid'), low: count('low'), total: kept.length,
    action, reminders: kept.length - action, recentUsage: recentUsage.length, ignored: findings.size + usage.length - kept.length - recentUsage.length };
  const filesOverLimit = (section) => new Set(kept.filter((f) => f.check === 'limit' && f.severity === 'mid' && f.section === section).map((f) => f.file)).size;
  const penalties = {
    routing: Math.min(72, summary.high * 12),
    ruleSize: Math.min(9, filesOverLimit('action') * 3),
    notesSize: Math.min(4, filesOverLimit('reminder')),
    activeSessions: Math.min(9, kept.filter((f) => f.check === 'session').length * 3),
    memory: Math.min(6, kept.filter((f) => f.check === 'memory' && f.severity === 'mid').length * 2),
    minor: Math.min(2, summary.low * 0.5),
  };
  const lost = Object.values(penalties).reduce((a, b) => a + b, 0);
  summary.score = Math.max(0, Math.round(100 - lost));
  summary.penalties = penalties;
  summary.byCheck = Object.fromEntries(['roster', 'status', 'limit', 'session', 'memory'].map((c) => [c, kept.filter((f) => f.check === c).length]));
  return {
    plugin: PLUGIN_NAME, version: VERSION, format: 1, lang, generatedAt: new Date(now).toISOString(), evidenceRedacted: true,
    summary, checked, notes, findings: kept, usage: recentUsage.slice(0, 20),
    settings: {
      maxContextTokens: maxCtx, recentDays, staleDays, warnRatio: ratio,
      ruleFiles: (cfg.ruleFiles || []).filter((s) => s?.path).map((s) => ({ path: s.path, maxLines: s.maxLines, maxChars: s.maxChars, maxItems: s.maxItems, kind: s.kind })),
      seatLists: (cfg.seatLists || []).filter((s) => s?.path).map((s) => s.path), memoryDirs: cfg.memoryDirs || [], roster: cfg.roster,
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
  const before = new Map((Array.isArray(prev?.findings) ? prev.findings : []).map((f) => [f.id, f]));
  const history = new Set((prev?.usage || []).map((f) => f.id));
  const first = !prev;
  let fresh = 0;
  for (const f of report.findings) { f.isNew = !first && !before.has(f.id); if (f.isNew) fresh++; }
  const nowIds = new Set([...report.findings, ...(report.usage || [])].map((f) => f.id));
  const resolved = [...before.values()].filter((f) => !nowIds.has(f.id) && !(f.check === 'session' && !prev?.usage)).length;
  const newAction = first ? 0 : report.findings.filter((f) => f.section === 'action' && (f.isNew || history.has(f.id) || before.get(f.id)?.section === 'reminder')).length;
  report.diff = { first, new: fresh, newAction, resolved, previousAt: prev ? prev.generatedAt : null };
  return report;
}

export function renderText(r) {
  const zh = r.lang === 'zh';
  const L = (a, b) => (zh ? a : b);
  const out = [];
  const s = r.summary;
  if (!s.total) out.push(L('规矩体检：一切正常，没有要处理的。', 'Rules Checkup: all clear, nothing to do.'));
  else out.push(L('规矩体检：' + s.action + ' 项待处理（' + s.high + ' 项高危），' + s.reminders + ' 项提醒。健康分 ' + s.score + '。',
    'Rules Checkup: ' + s.action + ' to address (' + s.high + ' high risk), ' + s.reminders + ' reminders. Score ' + s.score + '.'));
  if (r.diff && !r.diff.first) out.push(L('比上次：新增 ' + r.diff.new + ' 项，已解决 ' + r.diff.resolved + ' 项。', 'Since last run: ' + r.diff.new + ' new, ' + r.diff.resolved + ' resolved.'));
  const c = r.checked;
  out.push(L('查了：' + c.assistants + ' 个助手（' + c.disabled + ' 个停用）、' + c.ruleFiles + ' 份规则与笔记、' + c.memoryFiles + ' 份记忆、最近的 ' + c.sessions + ' 个会话。',
    'Checked: ' + c.assistants + ' assistants (' + c.disabled + ' off), ' + c.ruleFiles + ' rule and note files, ' + c.memoryFiles + ' memories, ' + c.sessions + ' recent sessions.'));
  const sections = [
    [L('【需要处理】', '[To address]'), r.findings.filter((f) => f.section === 'action')],
    [L('【提醒】', '[Reminders]'), r.findings.filter((f) => f.section === 'reminder')],
    [L('【近期用量参考 · 不计分】', '[Recent usage · not scored]'), r.usage || []],
  ];
  for (const [head, list] of sections) {
    if (!list.length) continue;
    out.push('', head);
    list.forEach((f, i) => {
      out.push((i + 1) + '. ' + (f.isNew ? L('（新）', '(new) ') : '') + (f.severity === 'high' ? L('高危｜', 'High risk | ') : '') + f.title);
      if (f.detail) out.push('   ' + f.detail);
      if (f.file) out.push('   ' + L('位置：', 'Where: ') + f.file + (f.line ? ':' + f.line : ''));
      if (f.evidence) out.push('   ' + L('原文：', 'Text: ') + f.evidence);
      if (f.hint) out.push('   ' + L('怎么办：', 'What to do: ') + f.hint);
    });
  }
  if (s.recentUsage > (r.usage || []).length) out.push(L('近期用量共 ' + s.recentUsage + ' 项，列出用量最高的 20 项。', s.recentUsage + ' recent usage entries; showing the top 20.'));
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
    else if (k === '--rule-files') a.ruleFiles = true;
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
  if (fs.existsSync(file)) { backup = file + '.bak-' + stamp(); fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL); }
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
  if (a.ruleFiles) {
    const missing = [];
    const files = ruleInputs(cfg, (p) => missing.push(p)).map(({ file, spec }) => ({ path: file, kind: spec.kind || 'rule' }));
    console.log(JSON.stringify({ configFile: file, configFound: found, files, missing }));
    return 0;
  }

  if (a.init) {
    if (found) { console.log('config kept as it is: ' + file); return 0; }
    writeConfig(file, DEFAULT_CONFIG);
    console.log('config written: ' + file);
    return 0;
  }
  if (a.set.length) {
    const raw = found ? readJson(file) : structuredClone(DEFAULT_CONFIG);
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
  const needsLook = report.diff.first ? report.findings.length > 0 : report.diff.new > 0 || report.diff.newAction > 0;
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
