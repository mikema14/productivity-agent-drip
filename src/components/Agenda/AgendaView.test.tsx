import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaView from './AgendaView';
import type { AgendaStatus } from '../../types';
import { useLogStore } from '../../stores/logStore';
import { useAgendaStore } from './desk/agendaStore';
import { todayString } from '../DailyLog/reviewLogic';
import { useListsStore } from '../../stores/listsStore';
import { useDayStore } from './desk/useTodayData';

const URL = 'http://127.0.0.1:8766/?from=drip';

// since M6 the desk opens first; these five tests are about the Classic page, so they ask for it (the tests themselves are unchanged)
beforeEach(() => { localStorage.setItem('drip.agenda.look', 'classic'); });
afterEach(() => {
  delete window.agendaAPI;
  vi.useRealTimers();
});

describe('AgendaView', () => {
  it('shows the Agenda page once the server is ready', async () => {
    window.agendaAPI = { status: vi.fn(async (): Promise<AgendaStatus> => ({ state: 'ready', url: URL })), restart: vi.fn() };
    render(<AgendaView onNavigate={vi.fn()} />);
    const frame = await screen.findByTitle('Agenda');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame).toHaveAttribute('src', URL);
  });

  it('waits while the server starts, then shows the page', async () => {
    const states: AgendaStatus[] = [{ state: 'starting', url: URL }, { state: 'ready', url: URL }];
    window.agendaAPI = { status: vi.fn(async (): Promise<AgendaStatus> => states.shift() ?? { state: 'ready', url: URL }), restart: vi.fn() };
    render(<AgendaView onNavigate={vi.fn()} />);
    expect(await screen.findByText('Starting the Agenda…')).toBeInTheDocument();
    expect(await screen.findByTitle('Agenda', undefined, { timeout: 2500 })).toBeInTheDocument();
  });

  it('shows the error and restarts on click when the server stopped', async () => {
    const user = userEvent.setup();
    const restart = vi.fn(async (): Promise<AgendaStatus> => ({ state: 'starting', url: URL }));
    window.agendaAPI = { status: vi.fn(async (): Promise<AgendaStatus> => ({ state: 'failed', url: URL, error: 'Agenda server stopped (exit 1)' })), restart };
    render(<AgendaView onNavigate={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Agenda server stopped (exit 1)');
    await user.click(screen.getByRole('button', { name: 'Restart Agenda' }));
    expect(restart).toHaveBeenCalledTimes(1);
  });

  it('without the bridge says where the Agenda runs and loads nothing', async () => {
    render(<AgendaView onNavigate={vi.fn()} />);
    expect(await screen.findByText(/runs in the installed Drip/)).toBeInTheDocument();
    expect(screen.queryByTitle('Agenda')).toBeNull();
  });

  it('a logged card on the page opens Review on today; messages from other origins are ignored', async () => {
    window.agendaAPI = { status: vi.fn(async (): Promise<AgendaStatus> => ({ state: 'ready', url: URL })), restart: vi.fn() };
    const onNavigate = vi.fn();
    useLogStore.getState().setSelectedDate('2026-01-02');
    render(<AgendaView onNavigate={onNavigate} />);
    await screen.findByTitle('Agenda');
    window.dispatchEvent(new MessageEvent('message', { origin: 'http://evil.test', data: { type: 'drip:navigate', view: 'review' } }));
    expect(onNavigate).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent('message', { origin: 'http://127.0.0.1:8766', data: { type: 'drip:navigate', view: 'review' } }));
    expect(onNavigate).toHaveBeenCalledWith('daily-log');
    expect(useLogStore.getState().selectedDate).toBe(todayString());
  });

  it('the Overview opens with its List | Board switch, and the Board works, even when the Agenda server is not running', async () => {
    localStorage.removeItem('drip.agenda.look');
    useAgendaStore.setState({ view: 'overview', overviewMode: 'list' }); // the sidebar's Overview opens as a list
    window.agendaAPI = { status: vi.fn(async (): Promise<AgendaStatus> => ({ state: 'failed', url: URL, error: 'Agenda server stopped (exit 1)' })), restart: vi.fn() };
    render(<AgendaView onNavigate={vi.fn()} />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Board' })); // the switch is there with the server off
    expect(await screen.findByTestId('plan-subheader')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Restart Agenda' })).toBeNull();
    useAgendaStore.setState({ view: 'waiting', overviewMode: 'list' });
  });

  it('Later and Today open with the server off too: the plan items are listed, with one line saying the cards are missing', async () => {
    localStorage.removeItem('drip.agenda.look');
    window.agendaAPI = { status: vi.fn(async (): Promise<AgendaStatus> => ({ state: 'failed', url: URL, error: 'Agenda server stopped (exit 1)' })), restart: vi.fn() };
    const item = (id: string, title: string, column: 'today' | 'this_week') => ({ id, list_id: 'l1', title, task_id: null, column, order: 0, completed: 0, archived: 0, completed_at: null, description: null, subtasks: '[]', billable: 1, created_at: '2026-11-27T07:00:00.000Z', today_since: null });
    useListsStore.setState({ lists: [{ id: 'l1', name: 'Acme', color: '#3b82f6', icon_path: null, task_id: null, order: 0, archived: 0, billable: 1, created_at: '' }] as never, items: [item('i1', 'Weekly summary', 'this_week'), item('i2', 'Pricing update', 'today')] as never });
    useDayStore.setState({ planLoaded: true, date: '2026-11-27' });
    useAgendaStore.setState({ view: 'later', now: null, error: 'Agenda server stopped (exit 1)' });
    const view = render(<AgendaView onNavigate={vi.fn()} />);
    expect((await screen.findAllByText('Weekly summary')).length).toBeGreaterThan(0);
    expect(screen.getByRole('status')).toHaveTextContent('not answering');
    expect(screen.queryByRole('button', { name: 'Restart Agenda' })).toBeNull();
    view.unmount();
    useAgendaStore.setState({ view: 'today' });
    render(<AgendaView onNavigate={vi.fn()} />);
    expect((await screen.findAllByText('Pricing update')).length).toBeGreaterThan(0);
    useAgendaStore.setState({ view: 'waiting', now: null, error: null });
    useListsStore.setState({ lists: [], items: [] });
  });
});
