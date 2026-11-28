import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaView from './AgendaView';
import { useAgendaStore } from './desk/agendaStore';
import type { AgendaStatus } from '../../types';

const URL = 'http://127.0.0.1:8766/?from=drip';

beforeEach(() => {
  localStorage.clear();
  useAgendaStore.setState({ now: null, error: null, selectedId: null, view: 'waiting', search: '' });
});
afterEach(() => { useAgendaStore.getState().stopPolling(); });

describe('AgendaView: Classic or desk', () => {
  it('opens Classic by default and switches to the desk and back; the choice is remembered', async () => {
    const user = userEvent.setup();
    window.agendaAPI = { ...window.agendaAPI!, status: vi.fn(async (): Promise<AgendaStatus> => ({ state: 'ready', url: URL })) };
    const first = render(<AgendaView onNavigate={vi.fn()} />);
    expect(await screen.findByTitle('Agenda')).toHaveAttribute('src', URL);
    await user.click(screen.getByRole('button', { name: 'Try the new desk' }));
    expect(await screen.findByTestId('agenda-desk')).toBeInTheDocument();
    expect(screen.queryByTitle('Agenda')).toBeNull();
    first.unmount();
    render(<AgendaView onNavigate={vi.fn()} />);
    expect(await screen.findByTestId('agenda-desk')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Classic' }));
    expect(await screen.findByTitle('Agenda')).toBeInTheDocument();
    expect(localStorage.getItem('drip.agenda.look')).toBe('classic');
  });

  it('while the server is off the gate is shown whatever the look', async () => {
    localStorage.setItem('drip.agenda.look', 'desk');
    render(<AgendaView onNavigate={vi.fn()} />);
    expect(await screen.findByText(/runs in the installed Drip/)).toBeInTheDocument();
    expect(screen.queryByTestId('agenda-desk')).toBeNull();
  });
});
