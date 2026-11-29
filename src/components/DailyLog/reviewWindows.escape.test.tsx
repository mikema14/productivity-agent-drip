import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AddEntryModal from './AddEntryModal';
import TemplateManagerModal from './TemplateManagerModal';

describe('Escape closes the windows of Review (C12)', () => {
  it('the new-entry window closes on Escape', async () => {
    const onClose = vi.fn();
    render(<AddEntryModal onClose={onClose} onAdd={vi.fn()} />);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Escape inside the task field closes its suggestions first, then the window', async () => {
    const onClose = vi.fn();
    const task = { task_id: '990001', title: 'Acme export fails', project_id: 1, project_name: 'Acme', last_seen_at: '2026-11-29T08:00:00.000Z' };
    window.logAPI.getRecentTasks = vi.fn(async () => [task]) as unknown as Window['logAPI']['getRecentTasks'];
    render(<AddEntryModal onClose={onClose} onAdd={vi.fn()} />);
    const field = screen.getByPlaceholderText('e.g., 643749');
    await userEvent.click(field);
    await screen.findByText('Acme export fails');
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText('Acme export fails')).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the template manager closes on Escape; with its edit window open, Escape closes only that one', async () => {
    const onClose = vi.fn();
    render(<TemplateManagerModal isOpen onClose={onClose} />);
    await screen.findByRole('heading', { name: 'Manage Templates' });
    await userEvent.click(screen.getByRole('button', { name: /add template/i }));
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('button', { name: /save/i })).toBeNull());
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
