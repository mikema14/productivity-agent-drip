import { useEffect, useRef } from 'react';

/** The windows that listen right now, oldest first: Escape closes only the newest, so a window opened over another one goes first. */
const open: symbol[] = [];

/**
 * Escape closes a window (C12). Not when something inside already used the key (a picker or a list that closes first calls
 * `preventDefault`), and only the topmost window answers.
 */
export function useEscapeClose(active: boolean, onClose: () => void): void {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    if (!active) return;
    const me = Symbol('escape-close');
    open.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || open[open.length - 1] !== me) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const i = open.indexOf(me);
      if (i > -1) open.splice(i, 1);
    };
  }, [active]);
}
