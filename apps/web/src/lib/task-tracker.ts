export type TrackedTaskStatus = 'running' | 'completed' | 'failed';

export interface TrackedTask {
  id: string;
  suite?: 'seo' | 'security';
  label: string;
  detail?: string;
  status: TrackedTaskStatus;
  href?: string;
  updatedAt: number;
}

type Listener = (tasks: TrackedTask[]) => void;

const taskMap = new Map<string, TrackedTask>();
const listeners = new Set<Listener>();

function emit() {
  const snapshot = Array.from(taskMap.values()).sort(
    (a, b) => b.updatedAt - a.updatedAt
  );
  for (const fn of listeners) {
    fn(snapshot);
  }
}

export function startTrackedTask(input: {
  id: string;
  suite?: 'seo' | 'security';
  label: string;
  detail?: string;
  href?: string;
}) {
  taskMap.set(input.id, {
    ...input,
    status: 'running',
    updatedAt: Date.now(),
  });
  emit();
}

export function finishTrackedTask(
  id: string,
  status: 'completed' | 'failed',
  updates?: {
    suite?: 'seo' | 'security';
    label?: string;
    detail?: string;
    href?: string;
  }
) {
  const existing = taskMap.get(id);
  taskMap.set(id, {
    id,
    suite: updates?.suite ?? existing?.suite,
    label: updates?.label ?? existing?.label ?? 'Background Task',
    detail: updates?.detail ?? existing?.detail,
    href: updates?.href ?? existing?.href,
    status,
    updatedAt: Date.now(),
  });
  emit();
}

export function dismissTrackedTask(id: string) {
  if (taskMap.delete(id)) {
    emit();
  }
}

export function subscribeTrackedTasks(listener: Listener): () => void {
  listeners.add(listener);
  listener(
    Array.from(taskMap.values()).sort((a, b) => b.updatedAt - a.updatedAt)
  );
  return () => {
    listeners.delete(listener);
  };
}
