// Sandboxed functions of Rules Checkup. Plain JS, no module loading.
// The checkup itself runs outside (skills/rules-checkup/scripts/checkup.mjs);
// these carry scan and assistant review results to the panel.

function isReport(r) {
  return !!r && typeof r === 'object' && r.plugin === 'rules-checkup' && r.summary && typeof r.summary === 'object' && Array.isArray(r.findings);
}

function statusOf(report) {
  var s = report.summary;
  var zh = report.lang === 'zh';
  var action = s.action == null ? s.high + s.mid : s.action;
  var reminders = s.reminders == null ? s.low : s.reminders;
  return {
    short: action ? String(action) : zh ? '正常' : 'OK',
    line: zh
      ? '规矩体检：' + action + ' 项待处理，' + reminders + ' 项提醒'
      : 'Rules Checkup: ' + action + ' to address, ' + reminders + ' reminders',
  };
}

// Agent tool rules_checkup_report_result: the fallback road for a report when the
// script could not reach the Mira window by itself.
export async function reportResult(args, ctx) {
  var report = args && args.report;
  if (typeof report === 'string') {
    try { report = JSON.parse(report); } catch (e) { return { ok: false, error: 'report is not valid JSON' }; }
  }
  if (!isReport(report)) return { ok: false, error: 'not a Rules Checkup report: pass the JSON printed by checkup.mjs --json as it is' };
  if (report.findings.length > 300) report.findings = report.findings.slice(0, 300);
  await ctx.space.storage.set('report', report);
  try {
    var st = statusOf(report);
    await ctx.space.status.set('panel', st.short, st.line);
  } catch (e) { /* a status line is a nicety */ }
  return { ok: true, shown: report.findings.length };
}

// The review lives under its own key so pushing a new scan cannot replace it.
export async function reportConflictReview(args, ctx) {
  const { conflicts, unreadable = [] } = args || {};
  const validText = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;
  const validReference = (r) => r && validText(r.file, 600) && Number.isSafeInteger(r.line) && r.line > 0;
  const validConflict = (c) => c && validText(c.title, 160) && validText(c.detail, 500)
    && validText(c.suggestion, 500) && Array.isArray(c.references)
    && c.references.length >= 1 && c.references.length <= 4 && c.references.every(validReference);
  if (!Array.isArray(conflicts) || conflicts.length > 50 || !conflicts.every(validConflict)
    || !Array.isArray(unreadable) || unreadable.length > 50 || !unreadable.every((s) => validText(s, 600))) {
    return { ok: false, error: 'Provide up to 50 conflicts with title, detail, suggestion, and 1–4 file/line references, plus an optional unreadable file list.' };
  }
  const findings = new Map();
  for (const c of conflicts) {
    const references = c.references.map(({ file, line }) => ({ file: file.trim(), line }));
    const id = 'conflict:' + JSON.stringify(references.map(({ file, line }) => file + ':' + line).sort()) + ':' + c.title.trim();
    findings.set(id, {
      id, check: 'conflict', severity: 'mid', title: c.title.trim(),
      detail: c.detail.trim(), hint: c.suggestion.trim(), file: references[0].file, line: references[0].line, references,
    });
  }
  const stored = await ctx.space.storage.get('conflictReview');
  const previous = stored && typeof stored === 'object' && 'value' in stored ? stored.value : stored;
  const known = new Set((previous?.findings || []).map((f) => f.id));
  const review = { generatedAt: new Date().toISOString(), findings: [...findings.values()], unreadable };
  await ctx.space.storage.set('conflictReview', review);
  return { ok: true, shown: findings.size, newConflicts: review.findings.filter((f) => !known.has(f.id)).length };
}
