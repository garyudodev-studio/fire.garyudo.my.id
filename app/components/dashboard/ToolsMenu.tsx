'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';

/**
 * Shared "Tools" dropdown used by the staff dashboard pages (masterlist,
 * inspections, reports, improvements, PIC directory). Matches the masterlist
 * ledger look: ghost trigger with sliders icon, dark-first token menu,
 * outside-click + Escape dismissal and focus return to the trigger.
 */

export type ToolsMenuIcon = 'export' | 'template' | 'import' | 'print' | 'checklist' | 'tag';

export interface ToolsMenuItem {
  icon: ToolsMenuIcon;
  label: string;
  hint?: string;
  onClick: () => void;
  disabled?: boolean;
}

export interface ToolsMenuSection {
  title: string;
  items: ToolsMenuItem[];
}

const iconProps = {
  width: 14,
  height: 14,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

function MenuIcon({ name }: { name: ToolsMenuIcon }) {
  switch (name) {
    case 'export':
      return (
        <svg {...iconProps}>
          <path d="M12 15V3M8 7l4-4 4 4" />
          <path d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
        </svg>
      );
    case 'template':
      return (
        <svg {...iconProps}>
          <path d="M12 3v12M8 11l4 4 4-4" />
          <path d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
        </svg>
      );
    case 'import':
      return (
        <svg {...iconProps}>
          <path d="M12 3v12M8 11l4 4 4-4" />
          <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
        </svg>
      );
    case 'print':
      return (
        <svg {...iconProps}>
          <path d="M6 9V2h12v7" />
          <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
          <rect x="6" y="14" width="12" height="8" rx="1" />
        </svg>
      );
    case 'checklist':
      return (
        <svg {...iconProps}>
          <path d="M9 5h9M9 12h9M9 19h9" />
          <path d="m3.5 5 1.2 1.2L7 3.8" />
          <path d="m3.5 12 1.2 1.2L7 10.8" />
          <path d="m3.5 19 1.2 1.2L7 17.8" />
        </svg>
      );
    case 'tag':
      return (
        <svg {...iconProps}>
          <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z" />
          <circle cx="7.5" cy="7.5" r="1.5" />
        </svg>
      );
  }
}

export function ToolsMenu({
  sections,
  id,
  align = 'right',
  disabled = false,
}: {
  sections: ToolsMenuSection[];
  id?: string;
  align?: 'left' | 'right';
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [menuLeft, setMenuLeft] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const fallbackId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const menuId = id ?? `tools-menu-${fallbackId}`;

  const positionMenu = useCallback(() => {
    const trigger = triggerRef.current;
    const root = rootRef.current;
    if (!trigger || !root) return;
    const triggerRect = trigger.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const menuWidth = Math.min(256, window.innerWidth - 16);
    const preferred = align === 'left' ? triggerRect.left : triggerRect.right - menuWidth;
    const clamped = Math.max(8, Math.min(preferred, window.innerWidth - menuWidth - 8));
    setMenuLeft(clamped - rootRect.left);
  }, [align]);

  const handleToggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    positionMenu();
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', positionMenu);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', positionMenu);
    };
  }, [open, positionMenu]);

  const hasItems = sections.some((section) => section.items.length > 0);
  if (!hasItems) return null;

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        className="btn btn-ghost h-9 cursor-pointer gap-1.5 px-2.5 py-1.5 text-xs"
      >
        <svg {...iconProps} width={14} height={14}>
          <line x1="4" y1="21" x2="4" y2="14" />
          <line x1="4" y1="10" x2="4" y2="3" />
          <line x1="12" y1="21" x2="12" y2="12" />
          <line x1="12" y1="8" x2="12" y2="3" />
          <line x1="20" y1="21" x2="20" y2="16" />
          <line x1="20" y1="12" x2="20" y2="3" />
          <line x1="1" y1="14" x2="7" y2="14" />
          <line x1="9" y1="8" x2="15" y2="8" />
          <line x1="17" y1="16" x2="23" y2="16" />
        </svg>
        Tools
        <svg
          {...iconProps}
          width={13}
          height={13}
          className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          className="staff-menu absolute top-full z-30 mt-1.5 w-64 max-w-[calc(100vw-2rem)]"
          style={menuLeft !== null ? { left: menuLeft } : undefined}
        >
          {sections.map((section, sectionIndex) => (
            <React.Fragment key={section.title}>
              {sectionIndex > 0 && <div className="my-1 border-t border-line" />}
              <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-medium text-ink-500">{section.title}</p>
              {section.items.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    item.onClick();
                  }}
                  disabled={item.disabled}
                  title={item.hint}
                  className="flex min-h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink-200 transition-colors hover:bg-ink-800 hover:text-ink-100 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-200"
                >
                  <span className="shrink-0 text-ink-500">
                    <MenuIcon name={item.icon} />
                  </span>
                  <span className="min-w-0 flex-1">{item.label}</span>
                </button>
              ))}
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
