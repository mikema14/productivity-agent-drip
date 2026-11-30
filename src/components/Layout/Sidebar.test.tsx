import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Sidebar from './Sidebar';
import type { ViewId } from './views';
import { useAgendaStore } from '../Agenda/desk/agendaStore';
import { shiftDate, todayString } from '../DailyLog/reviewLogic';
import { resetTimer, setTimer } from '../../test/timerState';
import { fixtureNow } from '../Agenda/desk/testData';
import type { ShadowSummary } from '../Agenda/desk/agendaApi';

const ORDER = ['Today', 'Running', 'Later', 'Log time', 'For info', 'Overview', 'History', 'Now', 'Review', 'Settings'];
/** Visible button names without the numbers, in order; Refresh, Feedback, Classic and the hide toggle are tools, not places. */
const names = (buttons: HTMLElement[]) => buttons.map(b => (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s*(\d+|\d\d:\d\d|\d+ to log)$/, '')).filter(n => ORDER.includes(n));

function renderSidebar(view: ViewId = 'timer') {
  const onNavigate = vi.fn();
  const { unmount } = render(<Sidebar view={view} onNavigate={onNavigate} />);
  const nav = screen.getByRole('navigation', { name: 'Primary' });
  return { onNavigate, nav, unmount, buttons: within(nav).getAllByRole('button') };
}
const placeOf = (nav: HTMLElement, name: string) => within(nav).getAllByRole('button').find(b => (b.textContent ?? '').startsWith(name))!;

beforeEach(() => { localStorage.clear(); window.innerWidth = 1200; });
afterEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'today', search: '', command: null });
  resetTimer();
  window.logAPI.getUnloggedCount = vi.fn(async () => 0);
});

describe('Sidebar', () => {
  it('renders Today, Running, Later, Log time, For info, Overview, History, Now, Review, Settings in order (no Waiting on you, no Plan, no Insights) with aria-current on the active one only', () => {
    const { buttons } = renderSidebar('timer');
    expect(names(buttons)).toEqual(ORDER);
    const current = buttons.filter(b => b.hasAttribute('aria-current'));
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute('aria-current', 'page');
    expect(current[0].textContent).toContain('Now');
  });

  it('is the one navigation, at most 220 px wide', () => {
    renderSidebar();
    expect(screen.getAllByRole('navigation')).toHaveLength(1);
    expect(screen.getByRole('navigation', { name: 'Primary' }).style.width).toBe('220px');
  });

  it('shows the active marker only inside the active item', () => {
    const { nav } = renderSidebar('daily-log');
    const marks = screen.getAllByTestId('sidebar-active');
    expect(marks).toHaveLength(1);
    expect(placeOf(nav, 'Review')).toContainElement(marks[0]);
  });

  it('clicking each place navigates to its view (an Agenda view opens the Agenda)', async () => {
    const user = userEvent.setup();
    const { onNavigate, nav } = renderSidebar();
    for (const n of ORDER) await user.click(placeOf(nav, n));
    expect(onNavigate.mock.calls.map(c => c[0])).toEqual(['agenda', 'agenda', 'agenda', 'agenda', 'agenda', 'agenda', 'agenda', 'timer', 'daily-log', 'settings']);
  });

  it('History is one of the Agenda views, has no count, and Insights is gone (C11)', async () => {
    const user = userEvent.setup();
    const { nav } = renderSidebar('timer');
    expect(placeOf(nav, 'History').textContent).toBe('History');
    expect(within(nav).queryByRole('button', { name: /Insights/ })).toBeNull();
    await user.click(placeOf(nav, 'History'));
    expect(useAgendaStore.getState().view).toBe('history');
    expect(useAgendaStore.getState().command?.kind).toBe('view');
  });

  it('an Agenda view item sets the view in the store', async () => {
    const user = userEvent.setup();
    const { nav } = renderSidebar('timer');
    await user.click(placeOf(nav, 'Log time'));
    expect(useAgendaStore.getState().view).toBe('log');
    expect(useAgendaStore.getState().command?.kind).toBe('view');
  });

  it('on the Agenda exactly the open view is current, nothing else', () => {
    useAgendaStore.setState({ view: 'running' });
    const { nav, buttons } = renderSidebar('agenda');
    expect(placeOf(nav, 'Running')).toHaveAttribute('aria-current', 'page');
    expect(buttons.filter(b => b.hasAttribute('aria-current'))).toHaveLength(1);
  });

  it('is a window drag region with no-drag buttons', () => {
    const { nav, buttons } = renderSidebar();
    const appRegion = (el: HTMLElement) => (el.style as unknown as Record<string, string>).WebkitAppRegion;
    expect(appRegion(nav)).toBe('drag');
    buttons.forEach(b => expect(appRegion(b)).toBe('no-drag'));
  });
});

describe('Sidebar Agenda numbers', () => {
  // The numbers use the count rule of the desk (new, waiting, stuck, not posted), not the server's `counts.waiting` alone.
  function serve(waiting: number, serverCount = waiting) {
    const states = ['new', 'waiting', 'stuck', 'approve_failed'];
    const cards = Array.from({ length: waiting }, (_, i) => ({ id: i + 1, state: states[i % 4], source: 'easy8', title: `Card ${i + 1}` }));
    cards.push({ id: 99, state: 'running', source: 'easy8', title: 'Running one' }); // running is not counted as waiting
    window.agendaAPI = {
      ...window.agendaAPI!,
      request: vi.fn(async () => ({ status: 200, data: { cards, info: [], to_log: [], logged: [], counts: { waiting: serverCount, cards: cards.length, info: 0, to_log: 0 } } })) as never,
    };
  }

  it('shows the same count as the Agenda list header (stuck and not posted included), not the server count alone', async () => {
    serve(11, 9); // the fixture: the server says 9, the desk rule says 11
    const { nav } = renderSidebar('timer');
    await waitFor(() => expect(placeOf(nav, 'Today')).toHaveTextContent('11 waiting'));
    expect(placeOf(nav, 'Running')).toHaveTextContent('1');
  });

  it('has no Waiting on you item; Today carries the number of cards waiting on you and is the first place', async () => {
    serve(3);
    const { nav, buttons } = renderSidebar('timer');
    expect(within(nav).queryByRole('button', { name: /Waiting on you/ })).toBeNull();
    expect(names(buttons)[0]).toBe('Today');
    await waitFor(() => expect(placeOf(nav, 'Today')).toHaveTextContent('3 waiting'));
  });

  it('shows a quiet Drip backlog link with the open notes next to Feedback; it opens the notes through the Feedback command', async () => {
    window.agendaAPI = {
      ...window.agendaAPI!,
      request: vi.fn(async () => ({ status: 200, data: { cards: [], info: [], to_log: [], logged: [], counts: { waiting: 0, cards: 0, info: 0, to_log: 0 }, sources: {}, notes_open: 4 } })) as never,
    };
    const user = userEvent.setup();
    const { nav } = renderSidebar('timer');
    const link = await within(nav).findByRole('button', { name: 'Drip backlog 4' });
    await user.click(link);
    expect(useAgendaStore.getState().command?.kind).toBe('feedback');
  });

  it('shows 0 at zero (the view rows always carry their number)', async () => {
    serve(0);
    const { nav } = renderSidebar('timer');
    await waitFor(() => expect(useAgendaStore.getState().now).not.toBeNull());
    expect(placeOf(nav, 'Today')).toHaveTextContent('0 waiting');
  });

  it('shows no numbers when the server does not answer', async () => {
    window.agendaAPI = { ...window.agendaAPI!, request: vi.fn(async () => ({ status: 0, data: { ok: false, error: 'The Agenda server does not answer.' } })) as never };
    const { nav } = renderSidebar('timer');
    await waitFor(() => expect(useAgendaStore.getState().error).not.toBeNull());
    expect(placeOf(nav, 'Today').querySelector('.c')).toBeNull();
    expect(within(nav).getByRole('alert')).toHaveTextContent('does not answer');
  });
});

describe('Sidebar Time group', () => {
  it('Review shows "12 to log" when the read says 12 and nothing when it says 0', async () => {
    window.logAPI.getUnloggedCount = vi.fn(async () => 12);
    const first = renderSidebar('timer');
    await waitFor(() => expect(placeOf(first.nav, 'Review')).toHaveTextContent('12 to log'));
    expect(screen.getByTestId('sidebar-unlogged')).toHaveAttribute('title', '12 to log in the last 14 days');
    // the window: 14 local dates, today included
    const [from, to] = (window.logAPI.getUnloggedCount as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(to).toBe(todayString());
    expect(from).toBe(shiftDate(todayString(), -13));
    first.unmount();
    window.logAPI.getUnloggedCount = vi.fn(async () => 0);
    const second = renderSidebar('timer');
    await waitFor(() => expect(window.logAPI.getUnloggedCount).toHaveBeenCalled());
    expect(placeOf(second.nav, 'Review').querySelector('.c')).toBeNull();
    expect(screen.queryByTestId('sidebar-unlogged')).toBeNull();
  });

  it('Now shows the running time as mm:ss, and nothing while idle or paused; a click goes to Now', async () => {
    const user = userEvent.setup();
    setTimer({ status: 'focus', isPaused: false, remainingSeconds: 754 });
    const { nav, onNavigate } = renderSidebar('daily-log');
    expect(screen.getByTestId('sidebar-timer')).toHaveTextContent('12:34');
    expect(placeOf(nav, 'Now')).toContainElement(screen.getByTestId('sidebar-timer'));
    await user.click(placeOf(nav, 'Now'));
    expect(onNavigate).toHaveBeenLastCalledWith('timer');
    act(() => setTimer({ isPaused: true }));
    expect(screen.queryByTestId('sidebar-timer')).toBeNull();
    act(() => setTimer({ isPaused: false, status: 'idle' }));
    expect(screen.queryByTestId('sidebar-timer')).toBeNull();
  });
});

describe('Sidebar footer', () => {
  it('Step rules, Feedback and Classic send their command and open the Agenda; Refresh does not leave the screen', async () => {
    const user = userEvent.setup();
    window.agendaAPI = {
      ...window.agendaAPI!,
      request: vi.fn(async (_m: string, path: string) => path === '/api/rules'
        ? { status: 200, data: { ok: true, rules: [{ id: 'a', when: [], step: null }, { id: 'b', when: [], step: null }] } }
        : { status: 200, data: { cards: [], info: [], to_log: [], logged: [], counts: { waiting: 0, cards: 0, info: 0, to_log: 0 }, sources: {} } }) as never,
    };
    const { nav, onNavigate } = renderSidebar('timer');
    await user.click(await within(nav).findByRole('button', { name: /Step rules · 2/ }));
    expect(useAgendaStore.getState().command?.kind).toBe('rules');
    await user.click(within(nav).getByRole('button', { name: 'Feedback' }));
    expect(useAgendaStore.getState().command?.kind).toBe('feedback');
    await user.click(within(nav).getByRole('button', { name: 'Classic' }));
    expect(useAgendaStore.getState().command?.kind).toBe('classic');
    expect(onNavigate.mock.calls.map(c => c[0])).toEqual(['agenda', 'agenda', 'agenda']);
    await user.click(within(nav).getByRole('button', { name: 'Refresh' }));
    expect(onNavigate).toHaveBeenCalledTimes(3);
  });
});

describe('Sidebar hide and narrow window', () => {
  it('the toggle hides the sidebar and brings it back; the choice is remembered', async () => {
    const user = userEvent.setup();
    const first = renderSidebar();
    await user.click(screen.getByRole('button', { name: 'Hide navigation' }));
    expect(screen.queryByRole('navigation', { name: 'Primary' })).toBeNull();
    expect(localStorage.getItem('drip.sidebar.hidden')).toBe('1');
    first.unmount();
    render(<Sidebar view="timer" onNavigate={vi.fn()} />);
    expect(screen.queryByRole('navigation', { name: 'Primary' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show navigation' }));
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    expect(localStorage.getItem('drip.sidebar.hidden')).toBe('0');
  });

  it('below 1000 px it starts hidden, opens over the content, and closes on a choice, on Esc and on the scrim', async () => {
    window.innerWidth = 800;
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    render(<Sidebar view="timer" onNavigate={onNavigate} />);
    expect(screen.queryByRole('navigation', { name: 'Primary' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show navigation' }));
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(nav.className).toContain('fixed');
    await user.click(placeOf(nav, 'Review'));
    expect(onNavigate).toHaveBeenCalledWith('daily-log');
    expect(screen.queryByRole('navigation', { name: 'Primary' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show navigation' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('navigation', { name: 'Primary' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show navigation' }));
    await user.click(screen.getByTestId('sidebar-scrim'));
    expect(screen.queryByRole('navigation', { name: 'Primary' })).toBeNull();
    expect(localStorage.getItem('drip.sidebar.hidden')).toBeNull(); // a narrow window does not change the remembered choice
  });

  describe('the shadow status line', () => {
    const SUMMARY: ShadowSummary = { on: true, paused: false, hold: false, running: 1, today: 3, days: 14, drafts_today: 3, ready: 7, ready_before_open: 6, shown: 6, used: 2, edited: 3, ignored: 1, flagged: 1, runs: 8, failed: 1 };
    const withShadow = (patch: Partial<ShadowSummary> | null) => {
      const now = fixtureNow();
      now.shadow = patch ? { ...SUMMARY, ...patch } : undefined;
      useAgendaStore.setState({ now });
    };

    it('is not there while the shadow is off', () => {
      withShadow({ on: false });
      renderSidebar();
      expect(screen.queryByTestId('sidebar-shadow')).toBeNull();
    });

    it('says how many runs work and how many drafts came today, and drops "working" at 0', () => {
      withShadow({});
      const { unmount } = renderSidebar();
      expect(screen.getByTestId('sidebar-shadow').textContent).toBe('Shadow: 1 working · 3 drafts today');
      unmount();
      withShadow({ running: 0 });
      renderSidebar();
      expect(screen.getByTestId('sidebar-shadow').textContent).toBe('Shadow: 3 drafts today');
    });

    it('a pause after failures and a usage-limit hold show in the alert colour', () => {
      withShadow({ paused: true });
      const { unmount } = renderSidebar();
      const paused = screen.getByTestId('sidebar-shadow');
      expect(paused.textContent).toBe('Shadow paused after 3 failed runs');
      expect(paused.style.color).toBe('var(--b-red)');
      unmount();
      withShadow({ hold: true });
      renderSidebar();
      const hold = screen.getByTestId('sidebar-shadow');
      expect(hold.textContent).toBe('Shadow on hold until the usage limit resets');
      expect(hold.style.color).toBe('var(--b-red)');
    });

    it('a click opens Settings', async () => {
      withShadow({});
      const { onNavigate } = renderSidebar();
      await userEvent.setup().click(screen.getByTestId('sidebar-shadow'));
      expect(onNavigate).toHaveBeenCalledWith('settings');
    });
  });
});
