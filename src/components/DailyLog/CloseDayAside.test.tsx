import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import CloseDayAside, { type CloseDayAsideProps } from './CloseDayAside';

vi.mock('./TodaysThree', () => ({ default: () => <section aria-label="Today">TodayStub</section> }));

function renderAside(overrides: Partial<CloseDayAsideProps> = {}) {
  render(<CloseDayAside isToday locked={false} savedReflection={null} {...overrides} />);
}

describe('CloseDayAside', () => {
  it('is labelled Close the day · Optional and carries no tomorrow line, reflection or End day (C1)', () => {
    renderAside();
    const aside = screen.getByRole('complementary', { name: 'Close the day' });
    expect(aside).toHaveTextContent(/Close the day\s*Optional/);
    expect(aside.textContent).not.toMatch(/Tomorrow|Starts with|End day/);
    expect(screen.queryByLabelText('One line on today')).toBeNull();
    expect(screen.queryByRole('button', { name: 'End day' })).toBeNull();
  });

  it('renders Today only on today\'s review', () => {
    renderAside();
    expect(screen.getByRole('region', { name: 'Today' })).toBeInTheDocument();
    renderAside({ isToday: false });
    expect(screen.getAllByRole('region', { name: 'Today' })).toHaveLength(1);
  });

  it('a past day that was not locked renders no aside at all (not just a heading)', () => {
    renderAside({ isToday: false });
    expect(screen.queryByRole('complementary', { name: 'Close the day' })).toBeNull();
  });

  it('locked earlier: Day ended and the saved reflection read-only', () => {
    renderAside({ locked: true, savedReflection: 'Shipped the thing' });
    expect(screen.getByText('Day ended')).toBeInTheDocument();
    expect(screen.getByTestId('saved-reflection')).toHaveTextContent('Shipped the thing');
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
