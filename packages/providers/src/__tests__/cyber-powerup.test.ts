import { describe, expect, it } from 'vitest';
import {
  buildRecommendedCspPolicy,
  scanCodeFileEntries,
  scanGitCommitHistoryText,
} from '../security/index.js';

describe('Pack 2 — Cyber Power-Up (CSP Builder, IaC Hardening, Git History Secrets)', () => {
  it('generates tailored CSP headers and CDN/app snippets from live HTML', () => {
    const csp = buildRecommendedCspPolicy({
      targetUrl: 'https://www.aurextruckparts.com.au/',
      html: `
        <html>
          <head>
            <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter" />
            <script src="https://www.googletagmanager.com/gtag/js?id=G-123"></script>
          </head>
          <body>
            <img src="https://res.cloudinary.com/demo/image/upload/truck.webp" />
          </body>
        </html>
      `,
    });

    expect(csp.detectedExternalOrigins.scripts).toContain('https://www.googletagmanager.com');
    expect(csp.detectedExternalOrigins.styles).toContain('https://fonts.googleapis.com');
    expect(csp.policyHeader).toContain("default-src 'self'");
    expect(csp.policyHeader).toContain('https://www.googletagmanager.com');
    expect(csp.policyHeader).toContain('https://www.google-analytics.com');
    expect(csp.nginxHeaderLine).toContain('add_header Content-Security-Policy');
    expect(csp.expressHelmetSnippet).toContain('helmet.contentSecurityPolicy');
  });

  it('flags Dockerfile root/:latest/secret baking and exposed docker-compose DB ports', async () => {
    const res = await scanCodeFileEntries(
      [
        {
          path: 'Dockerfile',
          content: 'FROM node:latest\nENV JWT_SECRET=SuperPlainTextJwtSecretValue\nCMD ["node", "server.js"]\n',
        },
        {
          path: 'docker-compose.yml',
          content: 'services:\n  db:\n    image: postgres:16\n    ports:\n      - "5432:5432"\n',
        },
      ],
      { skipOsv: true }
    );

    const rules = new Set(res.findings.map((f) => f.ruleId));
    expect(rules.has('dockerfile-latest-base-image')).toBe(true);
    expect(rules.has('dockerfile-running-as-root')).toBe(true);
    expect(rules.has('dockerfile-secret-arg-env')).toBe(true);
    expect(rules.has('compose-exposed-db-port')).toBe(true);
    expect(res.findings.every((f) => !f.evidenceMasked.includes('SuperPlainTextJwtSecretValue'))).toBe(true);
  });

  it('catches deleted secrets in git commit history diffs and masks raw values', () => {
    const fakeKey = ['AIzaSyDummyDeleted', 'Key1234567890abcdef12'].join('');
    const diff = [
      'commit abc12345deadbeef',
      '--- a/src/config.js',
      '+++ b/src/config.js',
      `+const GEMINI_KEY = "${fakeKey}";`,
    ].join('\n');

    const hits = scanGitCommitHistoryText(diff, 'backend');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.ruleId).toBe('git-history-deleted-secret');
    expect(hits[0]?.evidenceMasked).not.toContain(fakeKey);
  });
});
