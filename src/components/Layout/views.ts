/**
 * View ids are unchanged from the sidebar era so nothing persisted or
 * deep-linked breaks; the sidebar only relabels and regroups them.
 */
export type ViewId = 'agenda' | 'timer' | 'daily-log' | 'progress' | 'settings' | 'lists' | 'all-lists';

export interface NavItem {
  id: 'timer' | 'review' | 'plan' | 'insights' | 'settings';
  label: string;
  /** The view a click navigates to. */
  target: ViewId;
  /** Views for which this item is highlighted; defaults to `[target]`. */
  matches?: ViewId[];
}

/** Sidebar group "Time": the day loop's running and closing steps. */
export const TIME_ITEMS: NavItem[] = [
  { id: 'timer', label: 'Now', target: 'timer' },
  { id: 'review', label: 'Review', target: 'daily-log' },
];

/** Items that stay until their views move into the Agenda (Plan in C10, Insights in C11). */
export const MORE_ITEMS: NavItem[] = [
  { id: 'plan', label: 'Plan', target: 'all-lists', matches: ['all-lists', 'lists'] },
  { id: 'insights', label: 'Insights', target: 'progress' },
];

export const SETTINGS_ITEM: NavItem = { id: 'settings', label: 'Settings', target: 'settings' };

export function isNavItemActive(item: NavItem, view: ViewId): boolean {
  return (item.matches ?? [item.target]).includes(view);
}
