import { useEffect, useRef } from 'react';

/** Keys that belong to the selected card; a key without a handler does nothing. */
export interface CardKeyHandlers {
  run?: () => void;
  other?: () => void;
  seen?: () => void;
  snooze?: () => void;
  dismiss?: () => void;
  feedback?: () => void;
  /** ⌘↵ on a draft (never plain Enter). */
  approve?: () => void;
  /** E on a draft. */
  edit?: () => void;
  /** R on a draft. */
  reply?: () => void;
  /** C: Open chat. */
  chat?: () => void;
}

export interface DeskKeyHandlers {
  next: () => void;
  prev: () => void;
  /** ⌘K: focus the search field. */
  search: () => void;
  /** ⌘R: Refresh. */
  refresh: () => void;
  /** N: the idea line. */
  idea: () => void;
  /** Esc outside a field: one step back (detail → list). Returns true when it did something. */
  back: () => boolean;
  card: CardKeyHandlers;
}

const isField = (el: EventTarget | Element | null) =>
  el instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
const isControl = (el: EventTarget | Element | null) =>
  el instanceof HTMLElement && !!el.closest('button, a, summary, [role="button"]');

/**
 * The one key listener of the Agenda desk, alive only while the screen is mounted (plan: keys; pattern of Review).
 * Nothing fires in a text field, on a focused button or link, or while any `role=dialog` is open (Kickoff takeover,
 * the launch panel). J / K / arrows step through the rows and may repeat when held; every other key ignores
 * auto-repeat, so a held Enter or ⌫ acts once. Approve is never plain Enter: it is ⌘↵ (M4), and a held ⌘↵ acts once.
 */
export function useDeskKeys(handlers: DeskKeyHandlers) {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const h = ref.current;
      const meta = e.metaKey || e.ctrlKey;
      if (meta && !e.altKey && !e.shiftKey && !e.repeat) {
        const k = e.key.toLowerCase();
        if (k === 'k') { e.preventDefault(); h.search(); return; }
        if (k === 'r') { e.preventDefault(); h.refresh(); return; }
      } else if (meta && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'k' || e.key.toLowerCase() === 'r')) {
        e.preventDefault();
        return;
      }
      if (meta && !e.altKey && !e.shiftKey && e.key === 'Enter') {
        // Approve: only with ⌘/Ctrl, never in a field or on a button, and a held key does nothing
        if (isField(e.target) || isField(document.activeElement) || isControl(e.target) || isControl(document.activeElement)) return;
        if (h.card.approve) {
          e.preventDefault();
          if (!e.repeat) h.card.approve();
        }
        return;
      }
      if (meta || e.altKey) return;
      if (isField(e.target) || isField(document.activeElement)) return;
      if (e.key === 'Escape') {
        if (!e.repeat && h.back()) e.preventDefault();
        return;
      }
      if (isControl(e.target) || isControl(document.activeElement)) return;
      if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') {
        e.preventDefault();
        h.next();
        return;
      }
      if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
        e.preventDefault();
        h.prev();
        return;
      }
      if (e.repeat || e.shiftKey) return;
      const c = h.card;
      let fn: (() => void) | undefined;
      switch (e.key) {
        case 'Enter': fn = c.run; break;
        case 's': case 'S': fn = c.other; break;
        case 'e': case 'E': fn = c.seen ?? c.edit; break;
        case 'h': case 'H': fn = c.snooze; break;
        case 'Backspace': fn = c.dismiss; break;
        case 'f': case 'F': fn = c.feedback; break;
        case 'r': case 'R': fn = c.reply; break;
        case 'c': case 'C': fn = c.chat; break;
        case 'n': case 'N': fn = h.idea; break;
        default: return;
      }
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
