import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getAdminDb } from '@seo/db';
import { competitorPageSnapshots, competitorPageWatches } from '@seo/db/schema';
import { sha256Hex } from '@seo/providers';

const ChangeDetectionPayloadSchema = z.object({
  watch_url: z.string().url(),
  current_snapshot: z.string().max(10_000).optional(),
  title: z.string().max(300).optional(),
  diff_summary: z.string().max(1_000).optional(),
});

function verifySignature(rawBody: string, headerSig: string | null, secret: string): boolean {
  if (!headerSig) return false;
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const provided = headerSig.replace(/^sha256=/i, '').trim();
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Authenticated HMAC-SHA256 webhook for dgtlmoon/changedetection.io Docker sidecar.
 */
export async function POST(req: Request) {
  const secret = process.env.CHANGEDETECTION_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { error: 'Webhook secret not configured' },
      { status: 503 }
    );
  }

  const rawBody = await req.text();
  const sig = req.headers.get('x-changedetection-signature');
  if (!verifySignature(rawBody, sig, secret)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const parsed = ChangeDetectionPayloadSchema.safeParse(JSON.parse(rawBody));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const db = getAdminDb();
  const watches = await db
    .select()
    .from(competitorPageWatches)
    .where(
      and(
        eq(competitorPageWatches.watchUrl, parsed.data.watch_url),
        eq(competitorPageWatches.isActive, true)
      )
    );

  const hash = sha256Hex([parsed.data.watch_url, parsed.data.current_snapshot ?? Date.now()]);
  const wordCount = (parsed.data.current_snapshot ?? '')
    .split(/\s+/)
    .filter(Boolean).length;

  let recorded = 0;
  for (const w of watches) {
    await db
      .update(competitorPageWatches)
      .set({
        lastContentHash: hash,
        lastTitle: parsed.data.title ?? w.lastTitle,
        lastWordCount: wordCount || w.lastWordCount,
        lastCheckedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(competitorPageWatches.id, w.id));

    await db.insert(competitorPageSnapshots).values({
      organizationId: w.organizationId,
      projectId: w.projectId,
      watchId: w.id,
      contentHash: hash,
      pageTitle: parsed.data.title ?? w.lastTitle,
      wordCount,
      changedFromPrev: true,
      diffSummary:
        parsed.data.diff_summary ?? 'External ChangeDetection.io diff alert received.',
    });
    recorded += 1;
  }

  return NextResponse.json({ ok: true, recorded });
}
