'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

export type SelectOption = { value: string; label: string; hint?: string; disabled?: boolean };

export type SelectProps = {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  size?: 'sm' | 'md';
  /** Applied to the wrapper; use for width / layout (e.g. w-full, w-28, flex-1). */
  className?: string;
  /** Extra classes for the trigger button (padding, height, rounding overrides). */
  buttonClassName?: string;
  /** Extra classes for the popover menu (e.g. min width). */
  menuClassName?: string;
  /** Renders a hidden input so FormData-based forms keep working. */
  name?: string;
  id?: string;
};

export function Select({
  value,
  onChange,
  options,
  ariaLabel,
  placeholder = 'Select…',
  disabled,
  required,
  size = 'md',
  className = '',
  buttonClassName = '',
  menuClassName = '',
  name,
  id,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [openUp, setOpenUp] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const reactId = useId();
  const listboxId = `${id ?? reactId}-listbox`;

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const close = useCallback((returnFocus = true) => {
    setOpen(false);
    setActiveIndex(-1);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  const openMenu = useCallback(() => {
    if (disabled) return;
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect && typeof window !== 'undefined') {
      const spaceBelow = window.innerHeight - rect.bottom;
      setOpenUp(spaceBelow < 272 && rect.top > spaceBelow);
    }
    const firstEnabled = options.findIndex((o) => !o.disabled);
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : firstEnabled);
    setOpen(true);
  }, [disabled, options, selectedIndex]);

  // Close on outside mousedown.
  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) close(false);
    }
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [open, close]);

  // Keep the active option scrolled into view.
  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    if (!list || !el) return;
    // Scroll only the menu, never the page.
    if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop - 4;
    else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight + 4;
  }, [open, activeIndex]);

  // Close if it becomes disabled while open.
  useEffect(() => {
    if (disabled && open) close(false);
  }, [disabled, open, close]);

  function choose(index: number) {
    const opt = options[index];
    if (!opt || opt.disabled) return;
    if (opt.value !== value) onChange(opt.value);
    close(true);
  }

  function move(from: number, step: 1 | -1) {
    if (options.length === 0) return -1;
    let i = from;
    for (let n = 0; n < options.length; n++) {
      i = (i + step + options.length) % options.length;
      if (!options[i]?.disabled) return i;
    }
    return from;
  }

  function edge(which: 'start' | 'end') {
    if (which === 'start') return options.findIndex((o) => !o.disabled);
    for (let i = options.length - 1; i >= 0; i--) if (!options[i]?.disabled) return i;
    return -1;
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActiveIndex((i) => move(i < 0 ? -1 : i, 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActiveIndex((i) => move(i < 0 ? options.length : i, -1));
        break;
      case 'Home':
        e.preventDefault();
        setActiveIndex(edge('start'));
        break;
      case 'End':
        e.preventDefault();
        setActiveIndex(edge('end'));
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (activeIndex >= 0) choose(activeIndex);
        else close(true);
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        close(true);
        break;
      case 'Tab':
        close(false);
        break;
    }
  }

  const sizeClasses = size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3 text-xs';

  return (
    <div ref={wrapperRef} className={twMerge('relative inline-block', className)}>
      {name !== undefined && <input type="hidden" name={name} value={value} required={required} />}
      <button
        ref={buttonRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined}
        aria-label={ariaLabel}
        aria-required={required || undefined}
        disabled={disabled}
        onClick={() => (open ? close(true) : openMenu())}
        onKeyDown={onKeyDown}
        className={twMerge(
          'w-full inline-flex items-center justify-between gap-2 bg-white border border-[#E6E8EC] rounded-xl text-[#111827] hover:bg-[#F9FAFB] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#E85D3F]/30 disabled:opacity-60 disabled:cursor-not-allowed transition-colors',
          sizeClasses,
          buttonClassName
        )}
      >
        <span className={`truncate text-left ${selected ? '' : 'text-[#9CA3AF]'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`w-3.5 h-3.5 text-[#6B7280] shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          tabIndex={-1}
          className={twMerge(
            'absolute left-0 z-50 min-w-full w-max max-w-[min(24rem,90vw)] max-h-64 overflow-y-auto bg-white border border-[#E6E8EC] rounded-xl shadow-lg p-1',
            openUp ? 'bottom-full mb-1' : 'top-full mt-1',
            menuClassName
          )}
        >
          {options.length === 0 ? (
            <div className="px-2.5 py-1.5 text-xs text-[#9CA3AF]">No options</div>
          ) : (
            options.map((opt, index) => {
              const isSelected = opt.value === value;
              const isActive = index === activeIndex;
              return (
                <div
                  key={`${opt.value}-${index}`}
                  id={`${listboxId}-opt-${index}`}
                  data-index={index}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={opt.disabled || undefined}
                  onMouseEnter={() => !opt.disabled && setActiveIndex(index)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(index)}
                  className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[#111827] ${
                    opt.disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:bg-[#F9FAFB]'
                  } ${isSelected ? 'bg-[#F3F4F6] font-medium' : isActive ? 'bg-[#F9FAFB]' : ''}`}
                >
                  <span className="flex-1 min-w-0">
                    <span className="block truncate">{opt.label}</span>
                    {opt.hint && <span className="block truncate text-[10px] text-[#6B7280] font-normal">{opt.hint}</span>}
                  </span>
                  {isSelected && <Check aria-hidden="true" className="w-3.5 h-3.5 text-[#E85D3F] shrink-0" />}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

export default Select;
