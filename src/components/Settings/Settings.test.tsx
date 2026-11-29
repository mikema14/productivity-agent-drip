import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Settings from './Settings';

// The restyle (C8) must not change what Save writes: the same 13 keys as after C1, in the same order. C11: the two OpenRouter keys stay stored (their
// loaded values are written back as they were) but their fields are no longer on the screen.
const SAVED_KEYS = [
  'apiBaseUrl', 'apiKey', 'calendarUrl', 'pomodoroFocus', 'defaultBillable', 'workdayEndTime', 'enableBoundaryCheck',
  'openRouterApiKey', 'openRouterModel', 'show_tray_icon', 'sessionEndOverlay', 'raycastFocusEnabled', 'idleNudgeEnabled',
];

describe('Settings', () => {
  it('Save writes exactly the same settings keys as before the restyle', async () => {
    const save = vi.fn(async () => undefined);
    window.timerAPI.saveSettings = save as unknown as typeof window.timerAPI.saveSettings;
    window.timerAPI.toggleTray = vi.fn(async () => undefined) as unknown as typeof window.timerAPI.toggleTray;
    window.timerAPI.setOverlayEnabled = vi.fn(async () => undefined) as unknown as typeof window.timerAPI.setOverlayEnabled;
    render(<Settings />);
    await screen.findByText('Save Settings');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save Settings' }));
    await screen.findByText('Settings saved successfully!');
    expect(save.mock.calls.map(c => (c as unknown as string[])[0])).toEqual(SAVED_KEYS);
  });

  it('has no OpenRouter fields or AI Insights section any more (C11), and writes the stored values back unchanged', async () => {
    const save = vi.fn(async () => undefined);
    window.timerAPI.saveSettings = save as unknown as typeof window.timerAPI.saveSettings;
    window.timerAPI.getSettings = vi.fn(async (key: string) => (key === 'openRouterApiKey' ? 'sk-or-kept' : key === 'openRouterModel' ? 'kept/model' : null)) as unknown as typeof window.timerAPI.getSettings;
    window.timerAPI.toggleTray = vi.fn(async () => undefined) as unknown as typeof window.timerAPI.toggleTray;
    window.timerAPI.setOverlayEnabled = vi.fn(async () => undefined) as unknown as typeof window.timerAPI.setOverlayEnabled;
    render(<Settings />);
    await screen.findByText('Save Settings');
    expect(screen.queryByText(/OpenRouter/i)).toBeNull();
    expect(screen.queryByText('AI Insights')).toBeNull();
    expect(screen.queryByPlaceholderText('sk-or-...')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save Settings' }));
    await screen.findByText('Settings saved successfully!');
    const written = Object.fromEntries(save.mock.calls.map(c => c as unknown as [string, unknown]));
    expect([written.openRouterApiKey, written.openRouterModel]).toEqual(['sk-or-kept', 'kept/model']);
  });
});
