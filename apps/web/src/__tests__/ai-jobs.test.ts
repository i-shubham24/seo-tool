import { beforeEach, describe, expect, it } from 'vitest';
import { clearAiJobs, getAiJob, startAiJob } from '@/lib/ai-jobs';

// Slow AI tasks run as background jobs so Cloudflare's 100s limit cannot 524 them.

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => clearAiJobs());

describe('ai jobs', () => {
  it('runs in the background and stores the result for its own organisation only', async () => {
    let release: (v: unknown) => void = () => {};
    const id = startAiJob('org-a', 'fixes:p1', () => new Promise((r) => (release = r)));
    expect(getAiJob('org-a', id)).toEqual({ status: 'running' });
    expect(getAiJob('org-b', id)).toBeNull();
    release({ output: 'plan' });
    await tick();
    expect(getAiJob('org-a', id)).toEqual({ status: 'done', result: { output: 'plan' } });
  });

  it('reuses a running job instead of paying for a second AI call', () => {
    const a = startAiJob('org-a', 'fixes:p1', () => new Promise(() => {}));
    const b = startAiJob('org-a', 'fixes:p1', () => new Promise(() => {}));
    const c = startAiJob('org-a', 'geo:p1', () => new Promise(() => {}));
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });

  it('turns failures into a status and plain message', async () => {
    const id = startAiJob('org-a', 'fixes:p1', async () => {
      throw Object.assign(new Error('Monthly AI budget reached'), { name: 'AiBudgetExceededError' });
    });
    await tick();
    await tick();
    const state = getAiJob('org-a', id);
    expect(state?.status).toBe('error');
  });
});
