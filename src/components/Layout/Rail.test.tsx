import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Rail from './Rail';
import type { ViewId } from './views';
import { useAgendaStore } from '../Agenda/desk/agendaStore';

function renderRail(view: ViewId = 'timer') {
  const onNavigate = vi.fn();
  const { unmount } = render(<Rail view={view} onNavigate={onNavigate} />);
  const nav = screen.getByRole('navigation', { name: 'Primary' });
  return { onNavigate, nav, unmount, buttons: within(nav).getAllByRole('button') };
}

describe('Rail', () => {
  it('renders Agenda, Now, Plan, Review, Insights, Settings in order with aria-current on the active one only', () => {
    const { buttons } = renderRail('timer');
    expect(buttons.map(b => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Agenda', 'Now', 'Plan', 'Review', 'Insights', 'Settings']);
    expect(buttons[1]).toHaveAttribute('aria-current', 'page');
    buttons.filter((_, i) => i !== 1).forEach(b => expect(b).not.toHaveAttribute('aria-current'));
  });

  it('shows the LED only inside the active item', () => {
    const { buttons } = renderRail('daily-log');
    const leds = screen.getAllByTestId('rail-led');
    expect(leds).toHaveLength(1);
    expect(buttons[3]).toContainElement(leds[0]);
  });

  it('clicking each item navigates to its target view', async () => {
    const user = userEvent.setup();
    const { onNavigate, buttons } = renderRail();
    for (const b of buttons) await user.click(b);
    expect(onNavigate.mock.calls.map(c => c[0])).toEqual(['agenda', 'timer', 'all-lists', 'daily-log', 'progress', 'settings']);
  });

  it('Plan is active for both lists views', () => {
    for (const view of ['lists', 'all-lists'] as const) {
      const { buttons, unmount } = renderRail(view);
      expect(buttons[2]).toHaveAttribute('aria-current', 'page');
      expect(buttons[1]).not.toHaveAttribute('aria-current');
      unmount();
    }
  });

  it('is a window drag region with no-drag buttons', () => {
    const { nav, buttons } = renderRail();
    const appRegion = (el: HTMLElement) => (el.style as unknown as Record<string, string>).WebkitAppRegion;
    expect(appRegion(nav)).toBe('drag');
    buttons.forEach(b => expect(appRegion(b)).toBe('no-drag'));
  });
});

describe('Rail Agenda badge', () => {
  afterEach(() => {
    useAgendaStore.getState().stopPolling();
    useAgendaStore.setState({ now: null, error: null, selectedId: null, open: false });
  });

  // The badge uses the count rule of the desk (new, waiting, stuck, not posted), not the server's `counts.waiting` alone.
  function serve(waiting: number, serverCount = waiting) {
    const states = ['new', 'waiting', 'stuck', 'approve_failed'];
    const cards = Array.from({ length: waiting }, (_, i) => ({ id: i + 1, state: states[i % 4], source: 'easy8', title: `Card ${i + 1}` }));
    cards.push({ id: 99, state: 'running', source: 'easy8', title: 'Running one' }); // running is not counted
    window.agendaAPI = {
      ...window.agendaAPI!,
      request: vi.fn(async () => ({ status: 200, data: { cards, info: [], to_log: [], logged: [], counts: { waiting: serverCount, cards: cards.length, info: 0, to_log: 0 } } })) as never,
    };
  }

  it('shows the same count as the Agenda view nav (stuck and not posted included), not the server count alone', async () => {
    serve(11, 9); // the fixture: the server says 9, the desk rule says 11
    const { buttons } = renderRail('timer');
    await waitFor(() => expect(screen.getByTestId('rail-badge')).toHaveTextContent('11'));
    expect(buttons[0]).toContainElement(screen.getByTestId('rail-badge'));
    expect(buttons[0]).toHaveAccessibleName('Agenda, 11 waiting');
    expect(screen.getAllByTestId('rail-badge')).toHaveLength(1);
  });

  it('shows nothing at zero', async () => {
    serve(0);
    renderRail('timer');
    await waitFor(() => expect(useAgendaStore.getState().now).not.toBeNull());
    expect(screen.queryByTestId('rail-badge')).toBeNull();
  });

  it('shows nothing when the server does not answer', async () => {
    window.agendaAPI = { ...window.agendaAPI!, request: vi.fn(async () => ({ status: 0, data: { ok: false, error: 'The Agenda server does not answer.' } })) as never };
    renderRail('timer');
    await waitFor(() => expect(useAgendaStore.getState().error).not.toBeNull());
    expect(screen.queryByTestId('rail-badge')).toBeNull();
  });
});
