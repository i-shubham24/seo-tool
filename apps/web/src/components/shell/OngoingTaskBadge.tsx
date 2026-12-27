'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Compass,
  Loader2,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import {
  dismissTrackedTask,
  finishTrackedTask,
  subscribeTrackedTasks,
  type TrackedTask,
} from '@/lib/task-tracker';
import type { PlatformSuite } from '@/lib/suite-switcher';

interface OngoingTaskBadgeProps {
  suite: PlatformSuite;
  brandName: string;
  /** Optional server-known active background runs (e.g. queued/running audits). */
  serverActiveTasks?: Array<{
    id: string;
    label: string;
    detail?: string;
    href?: string;
  }>;
}

/**
 * Floating bottom-right AssignXperts status badge acknowledging ongoing scans,
 * codebase audits, or AI tasks so long operations never feel invisible.
 */
export function OngoingTaskBadge({
  suite,
  brandName,
  serverActiveTasks = [],
}: OngoingTaskBadgeProps) {
  const [clientTasks, setClientTasks] = useState<TrackedTask[]>([]);
  const [dismissedServerIds, setDismissedServerIds] = useState<Set<string>>(
    () => new Set()
  );
  const prevServerTasksRef = useRef<
    Map<string, { label: string; detail?: string; href?: string }>
  >(new Map());

  useEffect(() => {
    return subscribeTrackedTasks(setClientTasks);
  }, []);

  // When a server-reported queued/running background task finishes and disappears from props,
  // convert it into a local Done acknowledgement card instead of silently vanishing.
  useEffect(() => {
    const currentMap = new Map(
      serverActiveTasks.map((s) => [s.id, { label: s.label, detail: s.detail, href: s.href }])
    );
    for (const [prevId, prevMeta] of prevServerTasksRef.current.entries()) {
      if (!currentMap.has(prevId) && !dismissedServerIds.has(prevId)) {
        finishTrackedTask(prevId, 'completed', {
          suite,
          label: `${prevMeta.label.replace(/\s*\([^)]*\)$/, '')} Complete`,
          detail: 'Click to inspect refreshed findings',
          href: prevMeta.href,
        });
      }
    }
    prevServerTasksRef.current = currentMap;
  }, [dismissedServerIds, serverActiveTasks, suite]);

  // Merge local interactive tasks for this suite with server-reported running/queued jobs
  const mergedTasks: TrackedTask[] = clientTasks.filter(
    (t) => (t.suite ?? 'seo') === suite
  );
  for (const s of serverActiveTasks) {
    if (dismissedServerIds.has(s.id)) continue;
    if (!mergedTasks.some((t) => t.id === s.id)) {
      mergedTasks.push({
        id: s.id,
        suite,
        label: s.label,
        detail: s.detail,
        href: s.href,
        status: 'running',
        updatedAt: Date.now(),
      });
    }
  }

  if (mergedTasks.length === 0) return null;

  const isSecurity = suite === 'security';
  const accentBg = isSecurity ? '#D97757' : '#4361EE';

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[90] flex flex-col gap-2 max-w-[340px] w-[calc(100vw-2rem)] sm:w-auto"
    >
      {mergedTasks.slice(0, 3).map((task) => (
        <div
          key={task.id}
          className="flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-white border border-[#E6E8EC] shadow-xl animate-[pop-in_240ms_ease]"
        >
          {/* Animated AssignXperts Brand Logo Emblem */}
          <div className="relative shrink-0">
            <div
              className="w-9 h-9 rounded-full flex items-center justify-center text-white shadow-sm"
              style={{ backgroundColor: accentBg }}
            >
              {isSecurity ? (
                <ShieldAlert className="w-4 h-4" />
              ) : (
                <Compass className="w-4 h-4" />
              )}
            </div>
            {task.status === 'running' && (
              <span
                className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-white flex items-center justify-center border border-[#E6E8EC]"
                aria-hidden="true"
              >
                <Loader2
                  className="w-2.5 h-2.5 animate-spin"
                  style={{ color: accentBg }}
                />
              </span>
            )}
            {task.status === 'completed' && (
              <span
                className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-white flex items-center justify-center"
                aria-hidden="true"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
              </span>
            )}
            {task.status === 'failed' && (
              <span
                className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-white flex items-center justify-center"
                aria-hidden="true"
              >
                <XCircle className="w-3.5 h-3.5 text-[#DC2626]" />
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280] truncate">
                {brandName} ·{' '}
                {task.status === 'running'
                  ? 'Running'
                  : task.status === 'completed'
                  ? 'Done'
                  : 'Failed'}
              </span>
            </div>
            <div className="text-xs font-semibold text-[#111827] truncate">
              {task.href ? (
                <Link href={task.href} className="hover:underline">
                  {task.label}
                </Link>
              ) : (
                task.label
              )}
            </div>
            {task.detail && (
              <div className="text-[11px] text-[#6B7280] truncate">
                {task.detail}
              </div>
            )}
          </div>

          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => {
              dismissTrackedTask(task.id);
              setDismissedServerIds((prev) => new Set(prev).add(task.id));
            }}
            className="p-1 rounded-lg text-[#9CA3AF] hover:text-[#111827] hover:bg-[#F3F4F6] cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
