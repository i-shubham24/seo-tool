import { randomUUID } from 'node:crypto';
import { handleApiError } from '@/lib/rbac';

/**
 * Slow AI tasks (Gemini fix plans, GEO audits) can run longer than Cloudflare's ~100 second
 * limit, which turns the request into a 524. Instead the POST starts the work here and
 * returns a job id at once; the browser polls until it is done.
 *
 * Jobs live in this web process's memory: one web container, short-lived results, and a
 * restart simply means pressing the button again.
 */

type JobState =
  | { status: 'running' }
  | { status: 'done'; result: unknown }
  | { status: 'error'; httpStatus: number; error: string };

interface Job {
  id: string;
  orgId: string;
  dedupeKey: string;
  startedAt: number;
  state: JobState;
}

const JOB_TTL_MS = 15 * 60 * 1000;
const globalStore = globalThis as unknown as { __seoAiJobs?: Map<string, Job> };
const jobs: Map<string, Job> =
  globalStore.__seoAiJobs ?? (globalStore.__seoAiJobs = new Map());

function sweep(now: number) {
  for (const [id, job] of jobs) {
    if (now - job.startedAt > JOB_TTL_MS) jobs.delete(id);
  }
}

/** Starts `work` in the background (or reuses a running job with the same key). */
export function startAiJob(
  orgId: string,
  dedupeKey: string,
  work: () => Promise<unknown>
): string {
  const now = Date.now();
  sweep(now);
  for (const job of jobs.values()) {
    if (
      job.orgId === orgId &&
      job.dedupeKey === dedupeKey &&
      job.state.status === 'running'
    )
      return job.id;
  }
  const job: Job = {
    id: randomUUID(),
    orgId,
    dedupeKey,
    startedAt: now,
    state: { status: 'running' },
  };
  jobs.set(job.id, job);
  void work().then(
    (result) => {
      job.state = { status: 'done', result };
    },
    async (err: unknown) => {
      const res = handleApiError(err);
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      job.state = {
        status: 'error',
        httpStatus: res.status,
        error: body.error ?? 'The AI task failed',
      };
    }
  );
  return job.id;
}

/** Job state for its own organisation only; anything else reads as not found. */
export function getAiJob(orgId: string, jobId: string): JobState | null {
  sweep(Date.now());
  const job = jobs.get(jobId);
  if (!job || job.orgId !== orgId) return null;
  return job.state;
}

/** For tests. */
export function clearAiJobs() {
  jobs.clear();
}

/** Shared GET handler: `?job=<id>` → 202 while running, the result when done, or the error. */
export async function aiJobStatusResponse(req: Request): Promise<Response> {
  const { NextResponse } = await import('next/server');
  const { requireAgencyRole } = await import('@/lib/rbac');
  const { z } = await import('zod');
  try {
    const ctx = await requireAgencyRole(req);
    const jobId = z
      .string()
      .uuid()
      .parse(new URL(req.url).searchParams.get('job'));
    const state = getAiJob(ctx.orgId, jobId);
    if (!state)
      return NextResponse.json(
        { error: 'This AI task has expired. Please run it again.' },
        { status: 404 }
      );
    if (state.status === 'running')
      return NextResponse.json({ status: 'running' }, { status: 202 });
    if (state.status === 'error')
      return NextResponse.json(
        { error: state.error },
        { status: state.httpStatus }
      );
    return NextResponse.json(state.result);
  } catch (err) {
    return handleApiError(err);
  }
}
