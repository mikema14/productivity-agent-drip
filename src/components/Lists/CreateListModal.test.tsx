import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CreateListModal from './CreateListModal';
import { useListsStore } from '../../stores/listsStore';

describe('CreateListModal', () => {
  const createList = vi.fn(async (_list: unknown) => 'new-list');
  beforeEach(() => {
    createList.mockClear();
    useListsStore.setState({ createList });
  });

  it('Escape closes the window without saving a list', async () => {
    const onClose = vi.fn();
    render(<CreateListModal onClose={onClose} />);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(createList).not.toHaveBeenCalled();
  });

  it('Escape with a typed name still closes without creating', async () => {
    const onClose = vi.fn();
    render(<CreateListModal onClose={onClose} />);
    await userEvent.type(screen.getByPlaceholderText('List name'), 'Ops');
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(createList).not.toHaveBeenCalled();
  });
});
