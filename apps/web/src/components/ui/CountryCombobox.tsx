'use client';

import { useMemo, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

/** ISO 3166-1 alpha-2 codes offered as target markets (names come from Intl). */
const COUNTRY_CODES = [
  'AU', 'IN', 'US', 'GB', 'CA', 'NZ', 'IE', 'AE', 'SG', 'ZA',
  'AR', 'AT', 'BD', 'BE', 'BH', 'BR', 'CH', 'CL', 'CN', 'CO', 'CZ', 'DE', 'DK', 'EG', 'ES',
  'FI', 'FR', 'GH', 'GR', 'HK', 'HU', 'ID', 'IL', 'IT', 'JP', 'KE', 'KR', 'KW', 'LK', 'MX',
  'MY', 'NG', 'NL', 'NO', 'NP', 'OM', 'PE', 'PH', 'PK', 'PL', 'PT', 'QA', 'RO', 'SA', 'SE',
  'TH', 'TR', 'TW', 'UA', 'VN',
] as const;

const PINNED = 10; // first entries shown as "Common"

function flag(code: string) {
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

export function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

interface Props {
  value: string;
  onChange: (code: string) => void;
  id?: string;
}

/** Searchable country picker: type a name or ISO code, choose with mouse or keyboard. */
export function CountryCombobox({ value, onChange, id }: Props) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const all = useMemo(
    () => COUNTRY_CODES.map((code, i) => ({ code, name: countryName(code), pinned: i < PINNED })),
    []
  );
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all
      .filter((c) => c.code.toLowerCase() === q || c.name.toLowerCase().includes(q))
      .sort((a, b) => Number(b.code.toLowerCase() === q) - Number(a.code.toLowerCase() === q) || Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)));
  }, [all, query]);

  function choose(code: string) {
    onChange(code);
    setQuery('');
    setOpen(false);
  }

  const selected = all.find((c) => c.code === value);

  return (
    <div className="relative">
      <div className="relative">
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id ?? 'country'}-list`}
          aria-autocomplete="list"
          autoComplete="off"
          value={open ? query : selected ? `${flag(selected.code)}  ${selected.name} (${selected.code})` : value}
          placeholder="Search country, e.g. India or AU"
          onFocus={() => {
            setOpen(true);
            setActive(0);
          }}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, results.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter' && open) {
              e.preventDefault();
              if (results[active]) choose(results[active].code);
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
          className="w-full pl-3 pr-8 py-2 text-sm border border-[#E6E8EC] rounded-xl"
        />
        <ChevronDown className="w-4 h-4 text-[#9CA3AF] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      </div>
      {open && (
        <ul
          ref={listRef}
          id={`${id ?? 'country'}-list`}
          role="listbox"
          className="absolute z-50 mt-1 w-full max-h-60 overflow-auto bg-white border border-[#E6E8EC] rounded-xl shadow-lg py-1 text-sm"
        >
          {results.length === 0 && <li className="px-3 py-2 text-xs text-[#6B7280]">No matching country</li>}
          {results.map((c, i) => (
            <li
              key={c.code}
              role="option"
              aria-selected={c.code === value}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(c.code);
              }}
              onMouseEnter={() => setActive(i)}
              className={`flex items-center gap-2 px-3 py-1.5 cursor-pointer ${i === active ? 'bg-[#F3F4F6]' : ''} ${
                !query && i === PINNED ? 'border-t border-[#F3F4F6] mt-1 pt-2' : ''
              }`}
            >
              <span>{flag(c.code)}</span>
              <span className="flex-1 text-[#111827]">{c.name}</span>
              <span className="text-[11px] text-[#9CA3AF]">{c.code}</span>
              {c.code === value && <Check className="w-3.5 h-3.5 text-[#4361EE]" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
