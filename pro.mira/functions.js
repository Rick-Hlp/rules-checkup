// Sandboxed functions of Rules Checkup. Plain JS, no module loading.
// The checkup itself runs outside (skills/rules-checkup/scripts/checkup.mjs);
// these only carry its report to the panel and keep the panel's small state.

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
