import React, { useEffect, useId, useRef, useState } from 'react';
import { FileText, GitFork, MoreHorizontal, Trash2 } from 'lucide-react';

interface PersonProfileActionsProps {
  personId: string;
  isReadOnly: boolean;
  hasAncestors: boolean;
  onOpenReport?: () => void;
  onDeletePerson?: () => void;
  onDeleteAncestors: () => void;
}

export const PersonProfileActions: React.FC<PersonProfileActionsProps> = ({
  personId, isReadOnly, hasAncestors, onOpenReport, onDeletePerson, onDeleteAncestors
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => setIsOpen(false), [personId, isReadOnly]);

  useEffect(() => {
    if (!isOpen) return;
    menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const closeOutside = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [isOpen]);

  const closeWithFocus = () => {
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const run = (action: () => void) => {
    closeWithFocus();
    action();
  };

  if (!onOpenReport && (isReadOnly || (!onDeletePerson && !hasAncestors))) return null;

  const itemClass = 'w-full px-3 py-2.5 text-left text-sm flex items-center gap-2 rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-amber-500 disabled:opacity-40 disabled:cursor-not-allowed';

  return (
    <div ref={containerRef} className="relative" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOpen(false);
    }}>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Додаткові дії"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        onClick={() => setIsOpen((open) => !open)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setIsOpen(true);
          }
        }}
        className="p-2 rounded-lg text-stone-500 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-amber-500"
        title="Додаткові дії"
      >
        <MoreHorizontal className="w-5 h-5" />
      </button>
      {isOpen && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Дії з особою"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              closeWithFocus();
              return;
            }
            if (event.key === 'Tab') {
              closeWithFocus();
              return;
            }
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
            const index = items.indexOf(document.activeElement as HTMLButtonElement);
            let next: number;
            if (event.key === 'ArrowDown') next = (index + 1) % items.length;
            else if (event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = items.length - 1;
            else return;
            event.preventDefault();
            items[next]?.focus();
          }}
          className="absolute right-0 top-full mt-2 z-20 w-60 max-w-[calc(100vw-2rem)] p-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1a1e24] shadow-lg text-stone-700 dark:text-stone-200"
        >
          {onOpenReport && (
            <button type="button" role="menuitem" tabIndex={-1} className={itemClass} onClick={() => run(onOpenReport)}>
              <FileText className="w-4 h-4" /> Звіт про особу
            </button>
          )}
          {!isReadOnly && (
            <>
              {onOpenReport && <div role="separator" className="my-1 border-t border-stone-100 dark:border-stone-700" />}
              <button
                type="button" role="menuitem" tabIndex={-1}
                disabled={!hasAncestors}
                title={!hasAncestors ? 'У цієї особи немає висхідних предків' : undefined}
                className={`${itemClass} text-rose-600 dark:text-rose-400`}
                onClick={() => run(onDeleteAncestors)}
              >
                <GitFork className="w-4 h-4" /> Видалити предків
              </button>
              {onDeletePerson && (
                <button type="button" role="menuitem" tabIndex={-1} className={`${itemClass} text-rose-600 dark:text-rose-400`} onClick={() => run(onDeletePerson)}>
                  <Trash2 className="w-4 h-4" /> Видалити особу
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
