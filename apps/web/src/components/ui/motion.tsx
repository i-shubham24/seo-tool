'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Motion primitives (docs/16 §2–3), ported from the Flow app's iOS-style motion set.
 * Server and first client render show zeros / an empty ring, then settle after mount, so
 * there is no hydration mismatch. prefers-reduced-motion is handled by globals.css.
 */

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** Odometer roll: each digit rolls on its own track into place; changed digits flash. */
export function CountUp({ value, className = '' }: { value: string; className?: string }) {
  const [settled, setSettled] = useState(false);
  const [changedMask, setChangedMask] = useState('');
  const prevValue = useRef<string | null>(null);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setSettled(true));
    if (prevValue.current !== null && prevValue.current !== value) {
      const old = prevValue.current;
      const mask = value
        .split('')
        .map((ch, idx) => (ch !== old[idx] ? '1' : '0'))
        .join('');
      const raf2 = requestAnimationFrame(() => setChangedMask(mask));
      const timer = setTimeout(() => setChangedMask(''), 650);
      prevValue.current = value;
      return () => {
        cancelAnimationFrame(raf);
        cancelAnimationFrame(raf2);
        clearTimeout(timer);
      };
    }
    prevValue.current = value;
    return () => cancelAnimationFrame(raf);
  }, [value]);

  const chars = value.split('');
  const digitCount = chars.filter((c) => c >= '0' && c <= '9').length;
  let digitIdx = 0;

  return (
    <span className={`inline-flex items-baseline overflow-hidden leading-none tabular-nums ${className}`} aria-label={value}>
      <span aria-hidden="true" className="inline-flex items-baseline">
        {chars.map((ch, i) => {
          if (ch < '0' || ch > '9') {
            return (
              <span key={`s-${i}`} className="inline-block">
                {ch}
              </span>
            );
          }
          const delayMs = (digitCount - 1 - digitIdx) * 38;
          digitIdx += 1;
          const target = settled ? Number(ch) : 0;
          return (
            <span
              key={`d-${i}`}
              className={`relative inline-block h-[1.06em] w-[0.62em] overflow-hidden rounded-[4px] transition-colors duration-500 ${
                changedMask[i] === '1' ? 'bg-[#EEF1FE] text-[#4361EE]' : ''
              }`}
            >
              <span
                className="flex flex-col items-center will-change-transform"
                style={{
                  transform: `translateY(-${target * 10}%)`,
                  transition: `transform 640ms var(--ease-ios) ${delayMs}ms`,
                }}
              >
                {DIGITS.map((d) => (
                  <span key={d} className="flex h-[1.06em] items-center justify-center leading-none">
                    {d}
                  </span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}

/** Green / amber / red by score, so a ring reads at a glance. */
export function scoreColor(score: number, max = 100): string {
  const pct = (score / max) * 100;
  if (pct >= 80) return '#10B981';
  if (pct >= 50) return '#F59E0B';
  return '#EF4444';
}

/** Score ring: the stroke draws from empty to the score on load. */
export function ScoreRing({
  score,
  max = 100,
  size = 92,
  stroke = 9,
  color,
  display,
  caption,
}: {
  score: number | null;
  max?: number;
  size?: number;
  stroke?: number;
  color?: string;
  /** Text in the middle; defaults to the rounded score. */
  display?: string;
  caption?: string;
}) {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const frac = score === null ? 0 : Math.max(0, Math.min(1, score / max));
  const tone = color ?? (score === null ? '#D1D5DB' : scoreColor(score, max));
  const text = display ?? (score === null ? '—' : String(Math.round(score)));

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--ring-track, #EEF0F4)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={tone}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={drawn ? circ * (1 - frac) : circ}
          style={{ transition: 'stroke-dashoffset 900ms var(--ease-ios) 120ms' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-bold text-[#111827] leading-none">
          {/\d/.test(text) ? <CountUp value={text} /> : text}
        </span>
        {caption && <span className="text-[10px] text-[#6B7280] mt-1">{caption}</span>}
      </div>
    </div>
  );
}

/** Change chip: ↗ green when it went the good way, ↘ red when it went the bad way. */
export function DeltaChip({ value, invert = false, suffix = '%' }: { value: number | null; invert?: boolean; suffix?: string }) {
  if (value === null || !Number.isFinite(value)) return null;
  const good = invert ? value < 0 : value > 0;
  const flat = value === 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums ${
        flat ? 'text-[#6B7280]' : good ? 'text-[#059669]' : 'text-[#DC2626]'
      }`}
    >
      {flat ? '→' : value > 0 ? '↗' : '↘'} {Math.abs(value).toFixed(1).replace(/\.0$/, '')}
      {suffix}
    </span>
  );
}

/** KPI tile: big rolling number, change chip and a coloured bar along the bottom. */
export function KpiTile({
  label,
  value,
  delta,
  deltaInvert,
  deltaSuffix,
  hint,
  bar = '#4361EE',
  icon,
  href,
}: {
  label: string;
  value: string;
  delta?: number | null;
  deltaInvert?: boolean;
  deltaSuffix?: string;
  hint?: ReactNode;
  bar?: string;
  icon?: ReactNode;
  href?: string;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-[#374151] truncate">{label}</span>
        {icon && <span className="text-[#9CA3AF] shrink-0">{icon}</span>}
      </div>
      <div className="mt-2 text-[28px] font-bold text-[#111827] leading-none">
        {/\d/.test(value) ? <CountUp value={value} /> : value}
      </div>
      <div className="mt-2 min-h-[16px] flex items-center gap-2 text-[11px] text-[#6B7280]">
        {delta !== undefined && <DeltaChip value={delta} invert={deltaInvert} suffix={deltaSuffix} />}
        {hint && <span className="truncate">{hint}</span>}
      </div>
    </>
  );
  const className =
    'lift block bg-white border border-[#E6E8EC] rounded-2xl px-4 pt-4 pb-3.5 border-b-[3px] min-w-0';
  const style = { borderBottomColor: bar };
  return href ? (
    <Link href={href} className={className} style={style}>
      {body}
    </Link>
  ) : (
    <div className={className} style={style}>
      {body}
    </div>
  );
}
