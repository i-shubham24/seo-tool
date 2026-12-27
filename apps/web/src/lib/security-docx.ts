import { Document, HeadingLevel, Packer } from 'docx';
import { docxHeading, docxPara, makeDocxTable } from '@/lib/docx-helpers';

const SECURITY_ORANGE_HEX = 'D97757';

export interface SecurityDocxIssue {
  severity: string;
  category: string;
  ruleId: string;
  cweId: string | null;
  owaspRef: string | null;
  urlOrFile: string;
  title: string;
  evidenceMasked: string | null;
  recommendation: string | null;
  aiFixJson: unknown;
}

export interface SecurityDocxChecklistRow {
  checklistScope: string;
  itemKey: string;
  section: string;
  title: string;
  status: string;
  verificationMode: string;
  evidenceSummary: string | null;
}

export async function buildSecurityPlaybookDocx(input: {
  projectName: string;
  domain: string;
  overallScore: number | null;
  grade: string | null;
  issues: SecurityDocxIssue[];
  checklistItems: SecurityDocxChecklistRow[];
  generatedAtIso: string;
}): Promise<Buffer> {
  const openIssues = input.issues;
  const prodItems = input.checklistItems.filter(
    (c) => c.checklistScope === 'production_103'
  );
  const prodPassed = prodItems.filter((c) => c.status === 'pass').length;
  const prodFailedOrWarn = prodItems.filter(
    (c) => c.status === 'fail' || c.status === 'warn'
  );

  const archItems = input.checklistItems.filter(
    (c) => c.checklistScope === 'architecture_resilience'
  );
  const archGaps = archItems.filter(
    (c) => c.status === 'fail' || c.status === 'warn' || c.status === 'pending'
  );

  const agentSpec = {
    schema: 'assignxperts.security.playbook.v1',
    domain: input.domain,
    score: input.overallScore,
    grade: input.grade,
    openFindings: openIssues.slice(0, 60).map((f) => ({
      severity: f.severity,
      ruleId: f.ruleId,
      cweId: f.cweId,
      target: f.urlOrFile,
      title: f.title,
      recommendation: f.recommendation,
      aiFix: f.aiFixJson ?? null,
    })),
    failingChecklistItems: [...prodFailedOrWarn, ...archGaps]
      .slice(0, 60)
      .map((c) => ({
        scope: c.checklistScope,
        itemKey: c.itemKey,
        title: c.title,
        status: c.status,
      })),
  };

  const doc = new Document({
    sections: [
      {
        children: [
          docxHeading(
            `Security & Hardening Playbook — ${input.projectName}`,
            HeadingLevel.TITLE,
            SECURITY_ORANGE_HEX
          ),
          docxPara(
            `Target: ${input.domain} | Security Score: ${input.overallScore ?? 'N/A'}/100 (${input.grade ?? '—'}) | Generated: ${input.generatedAtIso.slice(0, 10)}`
          ),
          docxPara(
            `Confidentiality Guarantee: All detected tokens/credentials in this document are strictly masked and SHA-256 tagged. Built by AssignXperts Security Suite (Gemini-Only AI).`,
            { bold: true }
          ),

          docxHeading(
            '1. Executive Posture & Pre-Launch Summary',
            HeadingLevel.HEADING_1,
            SECURITY_ORANGE_HEX
          ),
          makeDocxTable(
            ['Metric', 'Value'],
            [
              ['Overall Security Score', `${input.overallScore ?? 'Not scanned'}/100 (${input.grade ?? '—'})`],
              ['Total Findings in Latest Run', String(openIssues.length)],
              [
                'Critical / High Findings',
                String(
                  openIssues.filter(
                    (i) => i.severity === 'critical' || i.severity === 'high'
                  ).length
                ),
              ],
              ['103-Point Pre-Launch Passed', `${prodPassed} / ${prodItems.length}`],
              ['Architecture & Ops Checks', `${archItems.filter((a) => a.status === 'pass').length} / ${archItems.length} passing`],
            ],
            SECURITY_ORANGE_HEX
          ),

          docxHeading(
            '2. Prioritized Security & Code Findings',
            HeadingLevel.HEADING_1,
            SECURITY_ORANGE_HEX
          ),
          openIssues.length > 0
            ? makeDocxTable(
                ['Severity', 'Rule / CWE', 'Location', 'Issue & Remediation'],
                openIssues.slice(0, 50).map((f) => [
                  f.severity.toUpperCase(),
                  `${f.ruleId}${f.cweId ? ` (${f.cweId})` : ''}`,
                  f.urlOrFile,
                  `${f.title} — ${f.recommendation ?? ''}`,
                ]),
                SECURITY_ORANGE_HEX
              )
            : docxPara('No open security findings recorded in the latest scan.'),

          docxHeading(
            '3. AI Patch Snippets (Gemini Remediation Coach)',
            HeadingLevel.HEADING_1,
            SECURITY_ORANGE_HEX
          ),
          ...(() => {
            const withFix = openIssues.filter(
              (f) => f.aiFixJson && typeof f.aiFixJson === 'object'
            );
            if (withFix.length === 0) {
              return [
                docxPara(
                  'No Gemini AI patch snippets generated yet. Click "Gemini Fix" on any finding in the Security Findings tab to include exact code patches here.'
                ),
              ];
            }
            return withFix.slice(0, 15).flatMap((f) => {
              const fix = f.aiFixJson as {
                patchSnippet?: string;
                rootCauseSummary?: string;
              };
              return [
                docxPara(`${f.title} (${f.ruleId})`, { bold: true }),
                docxPara(fix.rootCauseSummary ?? ''),
                docxPara(fix.patchSnippet ?? '', { mono: true, size: 17 }),
              ];
            });
          })(),

          docxHeading(
            '4. Pre-Launch Checklist Gaps (103-Point + Architecture)',
            HeadingLevel.HEADING_1,
            SECURITY_ORANGE_HEX
          ),
          prodFailedOrWarn.length > 0
            ? makeDocxTable(
                ['Item', 'Section', 'Status', 'Evidence / Next Check'],
                prodFailedOrWarn.slice(0, 40).map((c) => [
                  `${c.itemKey}: ${c.title}`,
                  c.section,
                  c.status.toUpperCase(),
                  c.evidenceSummary ?? 'Requires manual or staging QA verification',
                ]),
                SECURITY_ORANGE_HEX
              )
            : docxPara('All scanned 103-point items currently pass or remain pending manual verification.'),

          docxHeading(
            '5. Machine-Readable Spec for Coding Agents',
            HeadingLevel.HEADING_1,
            SECURITY_ORANGE_HEX
          ),
          docxPara(JSON.stringify(agentSpec, null, 2), { mono: true, size: 16 }),
        ],
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
