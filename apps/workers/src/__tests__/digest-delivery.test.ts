import { afterEach, describe, expect, it } from 'vitest';
import {
  buildDigestText,
  digestTextToHtml,
  parseEmailRecipients,
  postWebhook,
  previousWeekRange,
  sendEmailViaResend,
} from '../digest-delivery.js';

const ORIGINAL = {
  key: process.env.RESEND_API_KEY,
  from: process.env.DIGEST_EMAIL_FROM,
  sidecars: process.env.MOCK_SIDECARS,
};

afterEach(() => {
  for (const [k, v] of [
    ['RESEND_API_KEY', ORIGINAL.key],
    ['DIGEST_EMAIL_FROM', ORIGINAL.from],
    ['MOCK_SIDECARS', ORIGINAL.sidecars],
  ] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('M9 Monday digest delivery', () => {
  it('computes the previous Monday–Sunday week in UTC', () => {
    // Monday 2026-12-21 08:00 UTC → previous week 14th–20th
    expect(previousWeekRange(new Date('2026-12-21T08:00:00Z'))).toEqual({
      periodStart: '2026-12-14',
      periodEnd: '2026-12-20',
    });
    // Sunday still maps to the week before the current one
    expect(previousWeekRange(new Date('2026-12-27T23:00:00Z'))).toEqual({
      periodStart: '2026-12-14',
      periodEnd: '2026-12-20',
    });
  });

  it('parses, validates and dedupes recipient lists', () => {
    expect(parseEmailRecipients('a@x.com, b@x.com;bad, a@x.com  c@y.io')).toEqual([
      'a@x.com',
      'b@x.com',
      'c@y.io',
    ]);
    expect(parseEmailRecipients(null)).toEqual([]);
  });

  it('builds digest text and safe HTML', () => {
    const text = buildDigestText({
      projectName: 'Aurex',
      domain: 'aurex.com.au',
      reportTitle: 'Weekly SEO Progress Report',
      periodStart: '2026-12-14',
      periodEnd: '2026-12-20',
      doneTasks: ['Fix <title> on /brakes'],
      nextWeekTasks: ['Refresh /tail-lifts'],
      reportLink: 'https://app.example.com/agency/projects/p/reports',
    });
    expect(text).toContain('*Done This Week:*');
    expect(text).toContain('• Refresh /tail-lifts');
    const html = digestTextToHtml(text);
    expect(html).toContain('&lt;title&gt;');
    expect(html).not.toContain('<title>');
    expect(html).toContain('<a href="https://app.example.com/agency/projects/p/reports">');
  });

  it('rejects non-https and internal webhook targets without calling fetch', async () => {
    process.env.MOCK_SIDECARS = 'true'; // skip DNS; syntactic SSRF checks still apply
    let called = 0;
    const fetchImpl = async () => {
      called += 1;
      return { ok: true, status: 200 };
    };
    expect((await postWebhook('http://hooks.example.com/x', 't', {}, fetchImpl)).result).toBe('failed');
    expect((await postWebhook('https://127.0.0.1/hook', 't', {}, fetchImpl)).result).toBe('failed');
    expect((await postWebhook('https://redis/hook', 't', {}, fetchImpl)).result).toBe('failed');
    expect(called).toBe(0);
    expect((await postWebhook('https://hooks.example.com/x', 't', {}, fetchImpl)).result).toBe('sent');
    expect(called).toBe(1);
  });

  it('skips email gracefully when Resend is not configured, sends when it is', async () => {
    delete process.env.RESEND_API_KEY;
    const sent: Array<{ url: string; body: string }> = [];
    const fetchImpl = async (url: string, init: RequestInit) => {
      sent.push({ url, body: String(init.body) });
      return { ok: true, status: 200 };
    };
    const skipped = await sendEmailViaResend({ to: ['a@x.com'], subject: 's', text: 't' }, fetchImpl);
    expect(skipped.result).toBe('skipped');
    expect(sent).toHaveLength(0);

    process.env.RESEND_API_KEY = 're_test_123';
    process.env.DIGEST_EMAIL_FROM = 'SEO Digest <digest@example.com>';
    const noRecipients = await sendEmailViaResend({ to: [], subject: 's', text: 't' }, fetchImpl);
    expect(noRecipients.result).toBe('skipped');

    const ok = await sendEmailViaResend(
      { to: ['a@x.com'], subject: 'Weekly', text: '*Hi*', pdfPath: '/definitely/missing.pdf' },
      fetchImpl
    );
    expect(ok.result).toBe('sent');
    expect(sent[0]!.url).toBe('https://api.resend.com/emails');
    const body = JSON.parse(sent[0]!.body) as Record<string, unknown>;
    expect(body.to).toEqual(['a@x.com']);
    expect(body.text).toBe('Hi');
    expect(body.attachments).toBeUndefined(); // missing PDF → sent without attachment
  });
});
