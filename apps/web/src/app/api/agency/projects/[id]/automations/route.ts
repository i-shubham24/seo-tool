import { NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import {
  projectAutomations,
  projects,
  seoDriftBaselines,
  seoTasks,
  sitemapWatchSnapshots,
} from '@seo/db/schema';
import {
  captureSeoContract,
  diffSeoContracts,
  fetchAndDiffSitemap,
  type SeoContract,
} from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const patchAutomationSchema = z.object({
  enableNightlySync: z.boolean().optional(),
  enableDecayAutoTasks: z.boolean().optional(),
  enableWeeklyDriftGuard: z.boolean().optional(),
  enableSitemapWatcher: z.boolean().optional(),
  enableMondayDigest: z.boolean().optional(),
  enableIndexnowOnDone: z.boolean().optional(),
  sitemapUrl: z
    .string()
    .trim()
    .url()
    .max(500)
    .nullable()
    .optional(),
});

const runAutopilotSchema = z
  .object({
    runSitemapCheck: z.boolean().optional().default(true),
    runDriftCheck: z.boolean().optional().default(true),
  })
  .optional()
  .default({ runSitemapCheck: true, runDriftCheck: true });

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
        const [project] = await tx
          .select({
            id: projects.id,
            normalizedDomain: projects.normalizedDomain,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) throw new AuthError(404, 'Project not found');

        const [automation] = await tx
          .select()
          .from(projectAutomations)
          .where(eq(projectAutomations.projectId, projectId));

        const snapshots = await tx
          .select({
            id: sitemapWatchSnapshots.id,
            sitemapUrl: sitemapWatchSnapshots.sitemapUrl,
            totalUrls: sitemapWatchSnapshots.totalUrls,
            addedUrlsJson: sitemapWatchSnapshots.addedUrlsJson,
            removedUrlsJson: sitemapWatchSnapshots.removedUrlsJson,
            brokenSampleJson: sitemapWatchSnapshots.brokenSampleJson,
            checkedAt: sitemapWatchSnapshots.checkedAt,
          })
          .from(sitemapWatchSnapshots)
          .where(eq(sitemapWatchSnapshots.projectId, projectId))
          .orderBy(desc(sitemapWatchSnapshots.checkedAt))
          .limit(10);

        return {
          automation: automation ?? {
            projectId,
            enableNightlySync: true,
            enableDecayAutoTasks: false,
            enableWeeklyDriftGuard: false,
            enableSitemapWatcher: false,
            enableMondayDigest: false,
            enableIndexnowOnDone: false,
            sitemapUrl: `https://${project.normalizedDomain}/sitemap.xml`,
            lastRunAt: null,
            lastStatus: null,
          },
          snapshots,
        };
      }
    );

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = patchAutomationSchema.parse(await req.json());

    const updated = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            normalizedDomain: projects.normalizedDomain,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) throw new AuthError(404, 'Project not found');

        const [row] = await tx
          .insert(projectAutomations)
          .values({
            organizationId: project.organizationId,
            projectId,
            enableNightlySync: body.enableNightlySync ?? true,
            enableDecayAutoTasks: body.enableDecayAutoTasks ?? false,
            enableWeeklyDriftGuard: body.enableWeeklyDriftGuard ?? false,
            enableSitemapWatcher: body.enableSitemapWatcher ?? false,
            enableMondayDigest: body.enableMondayDigest ?? false,
            enableIndexnowOnDone: body.enableIndexnowOnDone ?? false,
            sitemapUrl:
              body.sitemapUrl !== undefined
                ? body.sitemapUrl
                : `https://${project.normalizedDomain}/sitemap.xml`,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: projectAutomations.projectId,
            set: {
              ...(body.enableNightlySync !== undefined
                ? { enableNightlySync: body.enableNightlySync }
                : {}),
              ...(body.enableDecayAutoTasks !== undefined
                ? { enableDecayAutoTasks: body.enableDecayAutoTasks }
                : {}),
              ...(body.enableWeeklyDriftGuard !== undefined
                ? { enableWeeklyDriftGuard: body.enableWeeklyDriftGuard }
                : {}),
              ...(body.enableSitemapWatcher !== undefined
                ? { enableSitemapWatcher: body.enableSitemapWatcher }
                : {}),
              ...(body.enableMondayDigest !== undefined
                ? { enableMondayDigest: body.enableMondayDigest }
                : {}),
              ...(body.enableIndexnowOnDone !== undefined
                ? { enableIndexnowOnDone: body.enableIndexnowOnDone }
                : {}),
              ...(body.sitemapUrl !== undefined
                ? { sitemapUrl: body.sitemapUrl }
                : {}),
              updatedAt: new Date(),
            },
          })
          .returning();

        return row;
      }
    );

    return NextResponse.json({ automation: updated });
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
    const rawBody = await req.json().catch(() => ({}));
    const body = runAutopilotSchema.parse(rawBody);

    const prep = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            normalizedDomain: projects.normalizedDomain,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) throw new AuthError(404, 'Project not found');

        const [automation] = await tx
          .select()
          .from(projectAutomations)
          .where(eq(projectAutomations.projectId, projectId));

        const [latestSnap] = await tx
          .select({ urlsJson: sitemapWatchSnapshots.urlsJson })
          .from(sitemapWatchSnapshots)
          .where(eq(sitemapWatchSnapshots.projectId, projectId))
          .orderBy(desc(sitemapWatchSnapshots.checkedAt))
          .limit(1);

        const baselines = await tx
          .select()
          .from(seoDriftBaselines)
          .where(eq(seoDriftBaselines.projectId, projectId));

        return { project, automation, latestSnap, baselines };
      }
    );

    const targetSitemapUrl =
      prep.automation?.sitemapUrl ||
      `https://${prep.project.normalizedDomain}/sitemap.xml`;

    let sitemapDiff: Awaited<ReturnType<typeof fetchAndDiffSitemap>> | null = null;
    let sitemapError: string | null = null;
    if (body.runSitemapCheck) {
      try {
        const prevUrls = Array.isArray(prep.latestSnap?.urlsJson)
          ? (prep.latestSnap.urlsJson as string[])
          : [];
        sitemapDiff = await fetchAndDiffSitemap({
          sitemapUrl: targetSitemapUrl,
          previousUrls: prevUrls,
        });
      } catch (err) {
        sitemapError = err instanceof Error ? err.message : 'Sitemap check failed';
      }
    }

    const driftUpdates: Array<{
      id: string;
      targetUrl: string;
      latestJson: SeoContract;
      driftDetected: boolean;
      driftSummaryJson: unknown[];
    }> = [];

    if (body.runDriftCheck && prep.baselines.length > 0) {
      for (const b of prep.baselines.slice(0, 10)) {
        const captured = await captureSeoContract(b.targetUrl).catch(() => null);
        if (!captured || !captured.reachable) continue;
        const findings = diffSeoContracts(
          b.baselineJson as SeoContract,
          captured.contract
        );
        driftUpdates.push({
          id: b.id,
          targetUrl: b.targetUrl,
          latestJson: captured.contract,
          driftDetected: findings.length > 0,
          driftSummaryJson: findings,
        });
      }
    }

    const result = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        let savedSnapshot = null;
        if (sitemapDiff) {
          const [row] = await tx
            .insert(sitemapWatchSnapshots)
            .values({
              organizationId: prep.project.organizationId,
              projectId,
              sitemapUrl: sitemapDiff.sitemapUrl,
              totalUrls: sitemapDiff.totalUrls,
              urlsJson: sitemapDiff.urls,
              addedUrlsJson: sitemapDiff.addedUrls,
              removedUrlsJson: sitemapDiff.removedUrls,
              brokenSampleJson: sitemapDiff.brokenSample,
              checkedAt: new Date(),
            })
            .returning({
              id: sitemapWatchSnapshots.id,
              sitemapUrl: sitemapWatchSnapshots.sitemapUrl,
              totalUrls: sitemapWatchSnapshots.totalUrls,
              addedUrlsJson: sitemapWatchSnapshots.addedUrlsJson,
              removedUrlsJson: sitemapWatchSnapshots.removedUrlsJson,
            brokenSampleJson: sitemapWatchSnapshots.brokenSampleJson,
              checkedAt: sitemapWatchSnapshots.checkedAt,
            });
          savedSnapshot = row;
        }

        let tasksCreatedCount = 0;
        const autoCreateTasks = prep.automation?.enableDecayAutoTasks ?? false;

        for (const d of driftUpdates) {
          await tx
            .update(seoDriftBaselines)
            .set({
              latestJson: d.latestJson,
              driftDetected: d.driftDetected,
              driftSummaryJson: d.driftSummaryJson,
              lastCheckedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(seoDriftBaselines.id, d.id));

          if (autoCreateTasks && d.driftDetected) {
            const title = `Fix SEO contract drift on ${d.targetUrl}`;
            const [existingTask] = await tx
              .select({ id: seoTasks.id })
              .from(seoTasks)
              .where(
                and(
                  eq(seoTasks.projectId, projectId),
                  eq(seoTasks.title, title),
                  eq(seoTasks.status, 'todo')
                )
              );
            if (!existingTask) {
              await tx.insert(seoTasks).values({
                organizationId: prep.project.organizationId,
                projectId,
                title,
                description: `Autopilot detected ${d.driftSummaryJson.length} SEO contract change(s) against the locked baseline.`,
                category: 'technical',
                priority: 'high',
                status: 'todo',
                effort: 'low',
                source: 'autopilot',
                targetUrl: d.targetUrl,
                weekBucket: 'this_week',
                clientVisible: false,
                createdByUserId: ctx.user.id,
              });
              tasksCreatedCount += 1;
            }
          }
        }

        const driftDetectedCount = driftUpdates.filter((d) => d.driftDetected).length;
        const statusSummary = sitemapError
          ? `sitemap_err:${sitemapError.slice(0, 60)}`
          : `ok (urls=${sitemapDiff?.totalUrls ?? 0}, drift=${driftDetectedCount}/${driftUpdates.length})`;

        const [automation] = await tx
          .insert(projectAutomations)
          .values({
            organizationId: prep.project.organizationId,
            projectId,
            sitemapUrl: targetSitemapUrl,
            lastRunAt: new Date(),
            lastStatus: statusSummary,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: projectAutomations.projectId,
            set: {
              lastRunAt: new Date(),
              lastStatus: statusSummary,
              updatedAt: new Date(),
            },
          })
          .returning();

        return {
          automation,
          snapshot: savedSnapshot,
          sitemapError,
          driftCheckedCount: driftUpdates.length,
          driftDetectedCount,
          tasksCreatedCount,
        };
      }
    );

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
