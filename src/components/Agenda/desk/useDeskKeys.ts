import { useEffect, useRef } from 'react';

export interface DeskKeyHandlers {
  next: () => void;
  prev: () => void;
  /** ⌘K: focus the search field. */
  search: () => void;
  /** Esc outside a field: one step back (detail → list). Returns true when it did something. */
  back: () => boolean;
}

const isField = (el: EventTarget | Element | null) =>
  el instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);

/**
 * The one key listener of the Agenda desk, alive only while the screen is mounted (plan: keys; pattern of Review).
 * Nothing fires in a text field or while any `role=dialog` is open (Kickoff takeover, later the launch panel).
 * M2 keys: J / ↓ next, K / ↑ previous, ⌘K search, Esc back. Held keys repeat only for J / K (stepping through rows).
 */
export function useDeskKeys(handlers: DeskKeyHandlers) {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const h = ref.current;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        h.search();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isField(e.target) || isField(document.activeElement)) return;
      if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') {
        e.preventDefault();
        h.next();
      } else if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
        e.preventDefault();
        h.prev();
      } else if (e.key === 'Escape' && !e.repeat) {
        if (h.back()) e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
