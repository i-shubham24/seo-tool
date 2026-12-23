import { assertClientSafeAuditCopy, sanitizeAuditReportCopy } from './report-copy.js';
import {
  AUDIT_WORKFLOW_STEPS,
  categoryLabel,
  formatCrawlDate,
  scopeAndMethodText,
} from './report-docx.js';
import { SEVERITY_ACTION, type ClientAuditReport } from './report-normalizer.js';

/**
 * Client-facing audit as self-contained HTML (no external assets, no scripts). Used for
 * browser view and for PDF rendering. Sanitized and leak-checked like the DOCX export.
 */

function esc(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const SEV_STYLE = {
  critical: 'background:#FEE2E2;color:#B91C1C',
  warning: 'background:#FEF3C7;color:#92400E',
  info: 'background:#DBEAFE;color:#1E40AF',
} as const;

export function buildAuditReportHtml(report: ClientAuditReport): string {
  const s = (t: string | null | undefined) => esc(sanitizeAuditReportCopy(t ?? ''));
  const chip = (sev: keyof typeof SEV_STYLE) =>
    `<span class="chip" style="${SEV_STYLE[sev]}">${sev === 'info' ? 'Info / Optional' : sev === 'critical' ? 'Critical' : 'Warning'}</span>`;

  const rows = report.fixes
    .map(
      (f, i) => `<tr><td>${i + 1}</td><td>${chip(f.severity)}</td><td>${s(f.title)} <span class="mute">(${s(categoryLabel(f.category))})</span></td><td>${s(f.scope)}</td><td>${f.affectedPages}</td><td></td><td></td></tr>`
    )
    .join('');

  const details = report.fixes
    .map((f, i) => {
      const evidence = f.evidence.length
        ? `<p><strong>Errors found:</strong></p><ul>${f.evidence.map((e) => `<li>${s(e.label)} <span class="mute">(${e.pages} page${e.pages === 1 ? '' : 's'})</span></li>`).join('')}</ul>`
        : '';
      const urls = f.urls.slice(0, 15);
      const more = f.affectedPages - urls.length;
      return `<section class="fix">
<h2>${i + 1}. ${s(f.title)}</h2>
<p>${chip(f.severity)} <span class="mute">${s(SEVERITY_ACTION[f.severity])} · ${s(f.scope)} · ${s(categoryLabel(f.category))} · ${f.affectedPages} page${f.affectedPages === 1 ? '' : 's'} affected</span></p>
${f.description ? `<p><strong>What this checks:</strong> ${s(f.description)}</p>` : ''}
${evidence}
${f.recommendation ? `<p><strong>How to fix:</strong> ${s(f.recommendation)}</p>` : ''}
${f.guidance ? `<p><strong>Action guidance:</strong> ${s(f.guidance)}</p>` : ''}
${f.scope !== 'Page-specific' ? `<p class="mute"><em>${s(f.scope)} fix: one shared code change resolves every page below.</em></p>` : ''}
${urls.length ? `<p><strong>Affected pages:</strong></p><ul class="urls">${urls.map((u) => `<li>${s(u.replace(/^https?:\/\//, ''))}</li>`).join('')}</ul>` : ''}
${more > 0 ? `<p class="mute"><em>…and ${more} more. The full list is in the platform under Site Health → Issues.</em></p>` : ''}
<p class="ref">Reference: ${s(f.ruleId)}</p>
</section>`;
    })
    .join('\n');

  const cats = Object.entries(report.categoryScores)
    .sort((a, b) => a[1] - b[1])
    .map(([k, v]) => `<tr><td>${s(categoryLabel(k))}</td><td class="${v < 90 ? 'low' : ''}">${v}</td></tr>`)
    .join('');

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${s(report.projectName)} technical SEO audit</title>
<style>
body{font-family:Arial,Helvetica,sans-serif;color:#111827;max-width:900px;margin:32px auto;padding:0 16px;font-size:14px;line-height:1.5}
h1{font-size:26px;margin:0 0 4px} h2{font-size:17px;margin:28px 0 6px} .mute{color:#6B7280;font-size:12px}
table{border-collapse:collapse;width:100%;margin:12px 0} th,td{border:1px solid #D1D5DB;padding:6px 8px;text-align:left;vertical-align:top;font-size:12px} th{background:#F3F4F6}
.chip{display:inline-block;padding:1px 6px;border-radius:4px;font-weight:700;font-size:11px;white-space:nowrap}
.scores td{font-size:20px;font-weight:700} .low{color:#B91C1C;font-weight:700}
.fix{border-bottom:1px solid #D1D5DB;padding-bottom:12px;page-break-inside:avoid} .urls{font-size:12px} .ref{color:#6B7280;font-size:11px}
@media print{body{margin:0}.fix{page-break-inside:auto}}
</style></head><body>
<h1>${s(report.projectName)}: technical SEO audit</h1>
<p class="mute">${s(report.domain)} · crawled ${s(formatCrawlDate(report.crawlDate))} · ${report.pagesAudited} pages audited</p>
<table class="scores"><tr><th>Health score</th><th>AI-search readiness</th><th>Pages audited</th><th>llms.txt</th></tr>
<tr><td>${report.healthScore ?? 'n/a'} / 100</td><td>${report.aiReadinessScore ?? 'n/a'} / 100</td><td>${report.pagesAudited}</td><td>${report.hasLlmsTxt === null ? 'Unknown' : report.hasLlmsTxt ? 'Found' : 'Missing'}</td></tr></table>
${cats ? `<h2>Scores by area (lowest first)</h2><table><tr><th>Area</th><th>Score</th></tr>${cats}</table>` : ''}
<h2>How to work through this</h2><ol>${AUDIT_WORKFLOW_STEPS.map((t) => `<li>${s(t)}</li>`).join('')}</ol>
<h2>Fix list</h2>
<table><tr><th>#</th><th>Priority</th><th>Problem</th><th>Scope</th><th>Pages</th><th>Owner</th><th>Status</th></tr>${rows}</table>
<h2>Fix details</h2>
${details}
<h2>Scope and method</h2><p>${s(scopeAndMethodText(report))}</p>
</body></html>`;

  assertClientSafeAuditCopy(html.replace(/<[^>]+>/g, ' '));
  return html;
}
