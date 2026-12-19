import fs from 'node:fs/promises';
import path from 'node:path';

export function getReportsStorageDir(): string {
  return path.resolve(process.env.REPORTS_STORAGE_DIR ?? '/data/reports');
}

/**
 * Canonicalizes `storagePath` and enforces that it resides strictly inside
 * `REPORTS_STORAGE_DIR` (preventing path-traversal attacks via forged DB rows or paths).
 * Returns `null` if invalid or outside the storage root.
 */
export async function resolveExistingReportPdfPath(
  storagePath: string | null | undefined,
  baseDir = getReportsStorageDir()
): Promise<string | null> {
  if (!storagePath || !storagePath.trim()) {
    return null;
  }

  const rootResolved = path.resolve(baseDir);
  const candidateResolved = path.isAbsolute(storagePath)
    ? path.resolve(storagePath)
    : path.resolve(rootResolved, storagePath);

  if (
    candidateResolved !== rootResolved &&
    !candidateResolved.startsWith(`${rootResolved}${path.sep}`)
  ) {
    return null;
  }

  if (!candidateResolved.toLowerCase().endsWith('.pdf')) {
    return null;
  }

  try {
    const realRoot = await fs.realpath(rootResolved);
    const realFile = await fs.realpath(candidateResolved);
    if (!realFile.startsWith(`${realRoot}${path.sep}`)) {
      return null;
    }
    const stat = await fs.stat(realFile);
    if (!stat.isFile()) {
      return null;
    }
    return realFile;
  } catch {
    return null;
  }
}

export function sanitizeDownloadFilename(rawTitle: string, reportId: string): string {
  const safeBase = rawTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${safeBase || `report-${reportId}`}.pdf`;
}
