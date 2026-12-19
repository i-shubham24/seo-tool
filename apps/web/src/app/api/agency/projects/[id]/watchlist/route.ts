import { NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import {
  competitorPageSnapshots,
  competitorPageWatches,
  projects,
} from '@seo/db/schema';
import {
  fetchOnPageSnapshot,
  normalizeDomain,
  sha256Hex,
} from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { deleteByIdSchema, uuidParamSchema } from '@/lib/schemas';

const createWatchSchema = z.object({
  watchUrl: z.string().url(),
  label: z.string().trim().min(2).max(120).optional(),
  competitorDomain: z.string().trim().max(253).optional(),
});

const checkWatchSchema = z.object({
  watchId: z.string().uuid(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const data = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const watches = await tx
          .select()
          .from(competitorPageWatches)
          .where(eq(competitorPageWatches.projectId, projectId))
          .orderBy(desc(competitorPageWatches.createdAt));

        const snapshots = await tx
          .select()
          .from(competitorPageSnapshots)
          .where(eq(competitorPageSnapshots.projectId, projectId))
          .orderBy(desc(competitorPageSnapshots.capturedAt))
          .limit(30);

        return { watches, snapshots };
      }
    );

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const raw = (await req.json()) as Record<string, unknown>;

    // Action A: Run live snapshot check on an existing watch
    if (typeof raw.watchId === 'string') {
      const body = checkWatchSchema.parse(raw);
      const watch = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        async (tx) => {
          const [row] = await tx
            .select()
            .from(competitorPageWatches)
            .where(
              and(
                eq(competitorPageWatches.id, body.watchId),
                eq(competitorPageWatches.projectId, projectId)
              )
            );
          return row ?? null;
        }
      );
      if (!watch) throw new AuthError(404, 'Watch not found');

      const snap = await fetchOnPageSnapshot(watch.watchUrl);
      const contentHash = sha256Hex([
        watch.watchUrl,
        snap.title ?? '',
        snap.h1Texts.join('|'),
        snap.wordCount,
        snap.jsonLdTypes.join(','),
      ]);
      const changed = Boolean(
        watch.lastContentHash && watch.lastContentHash !== contentHash
      );

      const diffParts: string[] = [];
      if (watch.lastTitle && snap.title && watch.lastTitle !== snap.title) {
        diffParts.push(`Title: "${watch.lastTitle}" → "${snap.title}"`);
      }
      if (
        watch.lastWordCount !== null &&
        Math.abs(snap.wordCount - watch.lastWordCount) >= 50
      ) {
        diffParts.push(`Words: ${watch.lastWordCount} → ${snap.wordCount}`);
      }

      const saved = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        async (tx) => {
          await tx
            .update(competitorPageWatches)
            .set({
              lastContentHash: contentHash,
              lastTitle: snap.title ?? watch.lastTitle,
              lastWordCount: snap.wordCount,
              lastCheckedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(competitorPageWatches.id, watch.id));

          const [snapRow] = await tx
            .insert(competitorPageSnapshots)
            .values({
              organizationId: watch.organizationId,
              projectId: watch.projectId,
              watchId: watch.id,
              contentHash,
              pageTitle: snap.title,
              wordCount: snap.wordCount,
              changedFromPrev: changed,
              diffSummary:
                diffParts.length > 0
                  ? diffParts.join(' · ')
                  : changed
                    ? 'Content structure or JSON-LD changed since last check.'
                    : 'No meaningful change detected.',
            })
            .returning();
          return snapRow;
        }
      );

      return NextResponse.json({ snapshot: saved, changed });
    }

    // Action B: Create a new competitor watch
    const body = createWatchSchema.parse(raw);
    const domain = normalizeDomain(body.competitorDomain || body.watchUrl);
    const snap = await fetchOnPageSnapshot(body.watchUrl);
    const contentHash = sha256Hex([
      body.watchUrl,
      snap.title ?? '',
      snap.h1Texts.join('|'),
      snap.wordCount,
      snap.jsonLdTypes.join(','),
    ]);

    const created = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id, organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) throw new AuthError(404, 'Project not found');

        const [row] = await tx
          .insert(competitorPageWatches)
          .values({
            organizationId: project.organizationId,
            projectId,
            competitorDomain: domain,
            watchUrl: body.watchUrl,
            label: body.label ?? `${domain} page`,
            lastContentHash: contentHash,
            lastTitle: snap.title,
            lastWordCount: snap.wordCount,
            lastCheckedAt: new Date(),
            isActive: true,
          })
          .returning();

        if (row) {
          await tx.insert(competitorPageSnapshots).values({
            organizationId: project.organizationId,
            projectId,
            watchId: row.id,
            contentHash,
            pageTitle: snap.title,
            wordCount: snap.wordCount,
            changedFromPrev: false,
            diffSummary: 'Initial baseline snapshot captured.',
          });
        }
        return row;
      }
    );

    return NextResponse.json({ watch: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = deleteByIdSchema.parse(await req.json());

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .delete(competitorPageWatches)
          .where(
            and(
              eq(competitorPageWatches.id, body.id),
              eq(competitorPageWatches.projectId, projectId)
            )
          )
    );

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
