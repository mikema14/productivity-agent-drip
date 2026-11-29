import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Settings from './Settings';

// The restyle (C8) must not change what Save writes: the same 13 keys as after C1, then the shadow switch (14), in the same order. C11: the two OpenRouter keys stay stored (their
// loaded values are written back as they were) but their fields are no longer on the screen.
const SAVED_KEYS = [
  'apiBaseUrl', 'apiKey', 'calendarUrl', 'pomodoroFocus', 'defaultBillable', 'workdayEndTime', 'enableBoundaryCheck',
  'openRouterApiKey', 'openRouterModel', 'show_tray_icon', 'sessionEndOverlay', 'raycastFocusEnabled', 'idleNudgeEnabled', 'shadowEnabled',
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

  it('the shadow switch is off by default and is written as typed', async () => {
    const save = vi.fn(async () => undefined);
    window.timerAPI.saveSettings = save as unknown as typeof window.timerAPI.saveSettings;
    window.timerAPI.getSettings = vi.fn(async () => null) as unknown as typeof window.timerAPI.getSettings;
    window.timerAPI.toggleTray = vi.fn(async () => undefined) as unknown as typeof window.timerAPI.toggleTray;
    window.timerAPI.setOverlayEnabled = vi.fn(async () => undefined) as unknown as typeof window.timerAPI.setOverlayEnabled;
    render(<Settings />);
    await screen.findByText('Save Settings');
    const box = screen.getByRole('checkbox', { name: /first draft for new cards/i }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    await userEvent.setup().click(box);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save Settings' }));
    await screen.findByText('Settings saved successfully!');
    const written = Object.fromEntries(save.mock.calls.map(c => c as unknown as [string, string]));
    expect(written.shadowEnabled).toBe('true');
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

  it('the four switches (menu bar, session-end card, idle nudge, Raycast Focus) are written as typed and reach their bridges (D5)', async () => {
    const save = vi.fn(async () => undefined);
    const toggleTray = vi.fn(async () => undefined);
    const setOverlay = vi.fn(async () => undefined);
    window.timerAPI.saveSettings = save as unknown as typeof window.timerAPI.saveSettings;
    window.timerAPI.toggleTray = toggleTray as unknown as typeof window.timerAPI.toggleTray;
    window.timerAPI.setOverlayEnabled = setOverlay as unknown as typeof window.timerAPI.setOverlayEnabled;
    window.timerAPI.getSettings = vi.fn(async () => null) as unknown as typeof window.timerAPI.getSettings;
    render(<Settings />);
    await screen.findByText('Save Settings');
    const user = userEvent.setup();
    const box = (name: RegExp) => screen.getByRole('checkbox', { name });
    const before = { tray: (box(/menu bar icon/i) as HTMLInputElement).checked, overlay: (box(/session-end overlay/i) as HTMLInputElement).checked, nudge: (box(/nothing is running/i) as HTMLInputElement).checked, raycast: (box(/Raycast Focus with focus/i) as HTMLInputElement).checked };
    for (const name of [/menu bar icon/i, /session-end overlay/i, /nothing is running/i, /Raycast Focus with focus/i]) await user.click(box(name));
    await user.click(screen.getByRole('button', { name: 'Save Settings' }));
    await screen.findByText('Settings saved successfully!');
    const written = Object.fromEntries(save.mock.calls.map(c => c as unknown as [string, string]));
    expect([written.show_tray_icon, written.sessionEndOverlay, written.idleNudgeEnabled, written.raycastFocusEnabled]).toEqual([String(!before.tray), String(!before.overlay), String(!before.nudge), String(!before.raycast)]);
    expect(toggleTray).toHaveBeenCalledWith(!before.tray);
    expect(setOverlay).toHaveBeenCalledWith(!before.overlay);
  });
});
