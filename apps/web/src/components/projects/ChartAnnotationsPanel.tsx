'use client';

import { useState } from 'react';
import { Calendar, Plus, Trash2 } from 'lucide-react';
import { Select } from '@/components/ui/Select';

export interface ChartAnnotation {
  id: string;
  annotationDate: string;
  title: string;
  description: string | null;
  category: string;
  clientVisible: boolean;
}

export function ChartAnnotationsPanel({
  projectId,
  mode,
  initialAnnotations,
  onChanged,
}: {
  projectId: string;
  mode: 'agency' | 'portal';
  initialAnnotations: ChartAnnotation[];
  onChanged: () => void;
}) {
  const [items, setItems] = useState<ChartAnnotation[]>(initialAnnotations);
  const [showForm, setShowForm] = useState(false);
  const [annotationDate, setAnnotationDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('seo_fix');
  const [clientVisible, setClientVisible] = useState(true);
  const [saving, setSaving] = useState(false);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/annotations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          annotationDate,
          title: title.trim(),
          category,
          clientVisible,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { annotation: ChartAnnotation };
        setItems((prev) =>
          [json.annotation, ...prev].sort((a, b) =>
            b.annotationDate.localeCompare(a.annotationDate)
          )
        );
        setTitle('');
        setShowForm(false);
        onChanged();
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    const res = await fetch(`/api/agency/projects/${projectId}/annotations`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) {
      setItems((prev) => prev.filter((i) => i.id !== id));
      onChanged();
    }
  }

  if (mode === 'portal' && items.length === 0) {
    return null;
  }

  return (
    <div className="mt-4 pt-3 border-t border-[#E6E8EC] space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] font-medium text-[#6B7280] flex items-center gap-1.5">
          <Calendar className="w-3.5 h-3.5" />
          Timeline Annotations ({items.length})
        </div>
        {mode === 'agency' && (
          <button
            type="button"
            onClick={() => setShowForm((s) => !s)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E6E8EC] bg-white hover:bg-[#F9FAFB] text-[11px] font-medium text-[#111827] cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            {showForm ? 'Cancel' : 'Add Note'}
          </button>
        )}
      </div>

      {showForm && mode === 'agency' && (
        <form
          onSubmit={(e) => void handleAdd(e)}
          className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] flex flex-wrap items-center gap-2 text-xs"
        >
          <input
            type="date"
            required
            value={annotationDate}
            onChange={(e) => setAnnotationDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[#E6E8EC] bg-white"
          />
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Deployed Product schema & fixed H1s"
            className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-[#E6E8EC] bg-white"
          />
          <Select
            ariaLabel="Annotation category"
            value={category}
            onChange={setCategory}
            options={[
              { value: 'seo_fix', label: 'SEO Fix' },
              { value: 'content', label: 'Content' },
              { value: 'technical', label: 'Technical' },
              { value: 'backlinks', label: 'Backlinks' },
              { value: 'algorithm_update', label: 'Algorithm Update' },
            ]}
            size="sm"
            className="w-40"
            buttonClassName="rounded-lg"
          />
          <label className="inline-flex items-center gap-1 text-[11px] text-[#374151]">
            <input
              type="checkbox"
              checked={clientVisible}
              onChange={(e) => setClientVisible(e.target.checked)}
            />
            Client visible
          </label>
          <button
            type="submit"
            disabled={saving}
            className="px-3 py-1.5 rounded-lg bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] font-medium cursor-pointer disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
        </form>
      )}

      {items.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {items.slice(0, 8).map((item) => (
            <div
              key={item.id}
              className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#FAFAFB] border border-[#E6E8EC] text-[11px]"
            >
              <span className="font-medium text-[#E85D3F] tabular-nums">
                {item.annotationDate}
              </span>
              <span className="text-[#111827]">{item.title}</span>
              {mode === 'agency' && !item.clientVisible && (
                <span className="text-[10px] text-[#6B7280]">(internal)</span>
              )}
              {mode === 'agency' && (
                <button
                  type="button"
                  onClick={() => void handleDelete(item.id)}
                  aria-label="Delete annotation"
                  className="text-[#9CA3AF] hover:text-[#B91C1C] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
