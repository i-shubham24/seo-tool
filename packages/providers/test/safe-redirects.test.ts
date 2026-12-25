import { afterEach, describe, expect, it, vi } from 'vitest';
import { InvalidAuditTargetError } from '../src/audit/validate-target.js';
import { fetchFollowingSafely, fetchWithRetry } from '../src/http.js';

const realFetch = globalThis.fetch;

function redirect(to: string, status = 302): Response {
  return new Response(null, { status, headers: { location: to } });
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('SSRF-safe redirect following', () => {
  it('blocks a public page that redirects to the cloud metadata address', async () => {
    globalThis.fetch = vi.fn(async () => redirect('http://169.254.169.254/latest/meta-data/')) as typeof fetch;
    await expect(
      fetchFollowingSafely('https://example.com/sitemap.xml', {}, true)
    ).rejects.toBeInstanceOf(InvalidAuditTargetError);
  });

  it('blocks a redirect to an internal Docker service, and fetchWithRetry does not retry it', async () => {
    const spy = vi.fn(async () => redirect('http://postgres:5432/'));
    globalThis.fetch = spy as typeof fetch;
    await expect(
      fetchWithRetry('https://example.com/', {}, { ssrfGuard: { skipDnsLookup: true }, maxRetries: 3, baseDelayMs: 1 })
    ).rejects.toBeInstanceOf(InvalidAuditTargetError);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('follows safe redirects and drops credentials when the site changes', async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      seen.push({ url, auth: new Headers(init?.headers).get('authorization') });
      if (url === 'https://shop.example.com/a') return redirect('/b', 301);
      if (url === 'https://shop.example.com/b') return redirect('https://other.example.org/c');
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    const res = await fetchFollowingSafely(
      'https://shop.example.com/a',
      { headers: { Authorization: 'Bearer secret' } },
      true
    );
    expect(res.status).toBe(200);
    expect(seen.map((s) => s.url)).toEqual([
      'https://shop.example.com/a',
      'https://shop.example.com/b',
      'https://other.example.org/c',
    ]);
    expect(seen[1]!.auth).toBe('Bearer secret'); // same site keeps it
    expect(seen[2]!.auth).toBeNull(); // different site never gets it
  });

  it('stops after five redirects', async () => {
    let n = 0;
    globalThis.fetch = vi.fn(async () => redirect(`https://example.com/${++n}`)) as typeof fetch;
    await expect(fetchFollowingSafely('https://example.com/0', {}, true)).rejects.toThrow(/Too many redirects/);
  });
});
