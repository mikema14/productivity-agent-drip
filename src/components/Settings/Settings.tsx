import { useState, useEffect } from 'react';

export default function Settings() {
  const [settings, setSettings] = useState({
    apiBaseUrl: 'https://es.easyproject.com',
    apiKey: '',
    calendarUrl: '',
    pomodoroFocus: 25,
    defaultBillable: true,
    workdayEndTime: '18:00',
    enableBoundaryCheck: false,
    openRouterApiKey: '',
    openRouterModel: 'anthropic/claude-4.5-sonnet-20250929',
    showTrayIcon: false,
    sessionEndOverlay: true,
    raycastFocusEnabled: true,
    idleNudgeEnabled: true,
  });

  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isTestingApi, setIsTestingApi] = useState(false);

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      const apiBaseUrl = await window.timerAPI.getSettings('apiBaseUrl') || 'https://es.easyproject.com';
      const apiKey = await window.timerAPI.getSettings('apiKey') || '';
      const calendarUrl = await window.timerAPI.getSettings('calendarUrl') || '';
      const pomodoroFocus = parseInt(await window.timerAPI.getSettings('pomodoroFocus') || '25');
      const defaultBillable = (await window.timerAPI.getSettings('defaultBillable') || 'true') === 'true';
      const workdayEndTime = await window.timerAPI.getSettings('workdayEndTime') || '18:00';
      const enableBoundaryCheck = (await window.timerAPI.getSettings('enableBoundaryCheck') || 'false') === 'true';
      const openRouterApiKey = await window.timerAPI.getSettings('openRouterApiKey') || '';
      const openRouterModel = await window.timerAPI.getSettings('openRouterModel') || 'anthropic/claude-4.5-sonnet-20250929';
      const showTrayIcon = (await window.timerAPI.getSettings('show_tray_icon') || 'false') === 'true';
      const sessionEndOverlay = (await window.timerAPI.getSettings('sessionEndOverlay') || 'true') === 'true';
      const raycastFocusEnabled = (await window.timerAPI.getSettings('raycastFocusEnabled') || 'true') === 'true';
      const idleNudgeEnabled = (await window.timerAPI.getSettings('idleNudgeEnabled') || 'true') === 'true';

      setSettings({
        apiBaseUrl,
        apiKey,
        calendarUrl,
        pomodoroFocus,
        defaultBillable,
        workdayEndTime,
        enableBoundaryCheck,
        openRouterApiKey,
        openRouterModel,
        showTrayIcon,
        sessionEndOverlay,
        raycastFocusEnabled,
        idleNudgeEnabled,
      });
    } catch (error) {
      console.error('Failed to load settings:', error);
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    setSaveMessage(null);

    try {
      await window.timerAPI.saveSettings('apiBaseUrl', settings.apiBaseUrl);
      await window.timerAPI.saveSettings('apiKey', settings.apiKey);
      await window.timerAPI.saveSettings('calendarUrl', settings.calendarUrl);
      await window.timerAPI.saveSettings('pomodoroFocus', settings.pomodoroFocus.toString());
      await window.timerAPI.saveSettings('defaultBillable', settings.defaultBillable.toString());
      await window.timerAPI.saveSettings('workdayEndTime', settings.workdayEndTime);
      await window.timerAPI.saveSettings('enableBoundaryCheck', settings.enableBoundaryCheck.toString());
      await window.timerAPI.saveSettings('openRouterApiKey', settings.openRouterApiKey);
      await window.timerAPI.saveSettings('openRouterModel', settings.openRouterModel);
      await window.timerAPI.saveSettings('show_tray_icon', settings.showTrayIcon.toString());
      await window.timerAPI.toggleTray(settings.showTrayIcon);
      await window.timerAPI.saveSettings('sessionEndOverlay', settings.sessionEndOverlay.toString());
      await window.timerAPI.setOverlayEnabled(settings.sessionEndOverlay);
      await window.timerAPI.saveSettings('raycastFocusEnabled', settings.raycastFocusEnabled.toString());
      await window.timerAPI.saveSettings('idleNudgeEnabled', settings.idleNudgeEnabled.toString());

      setSaveMessage({ type: 'success', text: 'Settings saved successfully!' });
      setTimeout(() => setSaveMessage(null), 3000);
    } catch (error) {
      setSaveMessage({ type: 'error', text: 'Failed to save settings' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestApi = async () => {
    console.log('Test Connection clicked');

    if (!settings.apiKey) {
      console.log('No API key provided');
      setSaveMessage({ type: 'error', text: 'Please enter an API key first' });
      return;
    }

    setIsTestingApi(true);
    setSaveMessage(null);

    try {
      // Use the standard Redmine endpoint to verify authentication
      // This is better than testing with a specific issue ID
      const url = `${settings.apiBaseUrl}/users/current.json`;
      console.log('Testing API connection to:', url);
      console.log('Using API key:', settings.apiKey.substring(0, 10) + '...');

      // Use Electron's net module via IPC instead of fetch to avoid CORS
      const result = await window.timerAPI.testApiConnection?.(settings.apiBaseUrl, settings.apiKey);

      if (result) {
        console.log('API test successful:', result);
        setSaveMessage({
          type: 'success',
          text: `API connection successful! Authenticated as: ${result.user.firstname} ${result.user.lastname}`
        });
      }
    } catch (error) {
      console.error('API test error:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';

      if (errorMessage.includes('401') || errorMessage.includes('Invalid API key')) {
        setSaveMessage({ type: 'error', text: 'Invalid API key' });
      } else if (errorMessage.includes('404')) {
        setSaveMessage({ type: 'error', text: 'API endpoint not found - check base URL' });
      } else {
        setSaveMessage({
          type: 'error',
          text: `Failed to connect: ${errorMessage}`
        });
      }
    } finally {
      console.log('Test completed');
      setIsTestingApi(false);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="px-8 pt-8 pb-6">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-display font-bold text-txt-primary tracking-tight">Settings</h1>
          <div className="h-px flex-1 bg-gradient-to-r from-drip-border to-transparent" />
        </div>
      </div>

      <div className="flex-1 overflow-auto p-6">
        <div className="max-w-2xl space-y-8">
          {/* API Settings */}
          <section>
            <h2 className="text-lg font-display font-semibold text-txt-primary mb-4">Easy Project API</h2>
            <div className="space-y-4 bg-transparent border border-drip-border rounded-md p-6">
              <div>
                <label className="block uppercase tracking-wider text-xs text-txt-muted mb-2">
                  API Base URL
                </label>
                <input
                  type="text"
                  value={settings.apiBaseUrl}
                  onChange={(e) => setSettings({ ...settings, apiBaseUrl: e.target.value })}
                  className="w-full px-4 py-2.5 bg-transparent border border-drip-border rounded-md text-txt-primary placeholder-txt-dim focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/50"
                  placeholder="https://es.easyproject.com"
                />
              </div>

              <div>
                <label className="block uppercase tracking-wider text-xs text-txt-muted mb-2">
                  API Key
                </label>
                <input
                  type="password"
                  value={settings.apiKey}
                  onChange={(e) => setSettings({ ...settings, apiKey: e.target.value })}
                  className="w-full px-4 py-2.5 bg-transparent border border-drip-border rounded-md text-txt-primary placeholder-txt-dim focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/50"
                  placeholder="Your Easy Project API key"
                />
                <p className="mt-1 text-xs text-txt-dim">
                  Find your API key in Easy Project under My Account → API access key
                </p>
              </div>

              <button
                onClick={handleTestApi}
                disabled={isTestingApi || !settings.apiKey}
                className="px-4 py-2 text-sm font-medium bg-accent/10 border border-drip-border text-accent-tx hover:bg-accent/20 rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isTestingApi ? 'Testing...' : 'Test Connection'}
              </button>
            </div>
          </section>

          {/* Calendar Settings */}
          <section>
            <h2 className="text-lg font-display font-semibold text-txt-primary mb-4">Calendar Integration</h2>
            <div className="space-y-4 bg-transparent border border-drip-border rounded-md p-6">
              <div>
                <label className="block uppercase tracking-wider text-xs text-txt-muted mb-2">
                  Outlook Calendar ICS URL
                </label>
                <input
                  type="text"
                  value={settings.calendarUrl}
                  onChange={(e) => setSettings({ ...settings, calendarUrl: e.target.value })}
                  className="w-full px-4 py-2.5 bg-transparent border border-drip-border rounded-md text-txt-primary placeholder-txt-dim focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/50"
                  placeholder="https://outlook.office365.com/owa/calendar/..."
                />
                <p className="mt-1 text-xs text-txt-dim">
                  Get this URL from Outlook Calendar → Share → Publish Calendar
                </p>
              </div>
            </div>
          </section>

          {/* Pomodoro Settings */}
          <section>
            <h2 className="text-lg font-display font-semibold text-txt-primary mb-4">Pomodoro Timer</h2>
            <div className="space-y-4 bg-transparent border border-drip-border rounded-md p-6">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block uppercase tracking-wider text-xs text-txt-muted mb-2">
                    Focus Duration (minutes)
                  </label>
                  <input
                    type="number"
                    value={settings.pomodoroFocus}
                    onChange={(e) => setSettings({ ...settings, pomodoroFocus: parseInt(e.target.value) || 25 })}
                    min="1"
                    max="60"
                    className="w-full px-4 py-2.5 bg-transparent border border-drip-border rounded-md text-txt-primary placeholder-txt-dim focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/50"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Time Logging Settings */}
          <section>
            <h2 className="text-lg font-display font-semibold text-txt-primary mb-4">Time Logging</h2>
            <div className="space-y-4 bg-transparent border border-drip-border rounded-md p-6">
              <div className="flex items-center">
                <input
                  type="checkbox"
                  id="defaultBillable"
                  checked={settings.defaultBillable}
                  onChange={(e) => setSettings({ ...settings, defaultBillable: e.target.checked })}
                  className="w-4 h-4 accent-accent border-drip-border bg-transparent rounded focus:ring-accent/30"
                />
                <label htmlFor="defaultBillable" className="ml-2 text-sm font-medium text-txt-secondary">
                  Mark entries as billable by default
                </label>
              </div>

              <div className="pt-4 border-t border-drip-border">
                <h3 className="text-sm font-display font-semibold text-txt-primary mb-3">Workday Boundaries</h3>

                <div className="flex items-center mb-3">
                  <input
                    type="checkbox"
                    id="enableBoundaryCheck"
                    checked={settings.enableBoundaryCheck}
                    onChange={(e) => setSettings({ ...settings, enableBoundaryCheck: e.target.checked })}
                    className="w-4 h-4 accent-accent border-drip-border bg-transparent rounded focus:ring-accent/30"
                  />
                  <label htmlFor="enableBoundaryCheck" className="ml-2 text-sm font-medium text-txt-secondary">
                    Show confirmation when starting work outside preferred hours
                  </label>
                </div>

                <div>
                  <label className="block uppercase tracking-wider text-xs text-txt-muted mb-2">
                    Preferred Workday End Time
                  </label>
                  <input
                    type="time"
                    value={settings.workdayEndTime}
                    onChange={(e) => setSettings({ ...settings, workdayEndTime: e.target.value })}
                    disabled={!settings.enableBoundaryCheck}
                    className="px-4 py-2.5 bg-transparent border border-drip-border rounded-md text-txt-primary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/50 disabled:opacity-40 disabled:text-txt-dim"
                  />
                  <p className="mt-1 text-xs text-txt-dim">
                    You'll be asked to confirm if you start work after this time
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* AI Insights */}
          <section>
            <h2 className="text-lg font-display font-semibold text-txt-primary mb-4">AI Insights</h2>
            <div className="space-y-4 bg-transparent border border-drip-border rounded-md p-6">
              <div>
                <label className="block uppercase tracking-wider text-xs text-txt-muted mb-2">
                  OpenRouter API Key
                </label>
                <input
                  type="password"
                  value={settings.openRouterApiKey}
                  onChange={(e) => setSettings({ ...settings, openRouterApiKey: e.target.value })}
                  className="w-full px-4 py-2.5 bg-transparent border border-drip-border rounded-md text-txt-primary placeholder-txt-dim focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/50"
                  placeholder="sk-or-..."
                />
                <p className="mt-1 text-xs text-txt-dim">
                  Get your API key at openrouter.ai/keys — enables AI-powered work pattern analysis
                </p>
              </div>

              <div>
                <label className="block uppercase tracking-wider text-xs text-txt-muted mb-2">
                  Model
                </label>
                <input
                  type="text"
                  value={settings.openRouterModel}
                  onChange={(e) => setSettings({ ...settings, openRouterModel: e.target.value })}
                  className="w-full px-4 py-2.5 bg-transparent border border-drip-border rounded-md text-txt-primary placeholder-txt-dim focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/50"
                  placeholder="anthropic/claude-4.5-sonnet-20250929"
                />
                <p className="mt-1 text-xs text-txt-dim">
                  OpenRouter model identifier (e.g., anthropic/claude-4.5-sonnet-20250929)
                </p>
              </div>
            </div>
          </section>

          {/* Menu Bar */}
          <section>
            <h2 className="text-lg font-display font-semibold text-txt-primary mb-4">Menu Bar</h2>
            <div className="space-y-4 bg-transparent border border-drip-border rounded-md p-6">
              <div className="flex items-center">
                <input
                  type="checkbox"
                  id="showTrayIcon"
                  checked={settings.showTrayIcon}
                  onChange={(e) => setSettings({ ...settings, showTrayIcon: e.target.checked })}
                  className="w-4 h-4 accent-accent border-drip-border bg-transparent rounded focus:ring-accent/30"
                />
                <label htmlFor="showTrayIcon" className="ml-2 text-sm font-medium text-txt-secondary">
                  Show Electron menu bar icon
                </label>
              </div>
              <p className="text-xs text-txt-dim">
                Enable this if you want the native Electron tray icon in addition to the Raycast menu bar
              </p>
            </div>
          </section>

          {/* Session End Overlay */}
          <section>
            <h2 className="text-lg font-display font-semibold text-txt-primary mb-4">Session End</h2>
            <div className="space-y-4 bg-transparent border border-drip-border rounded-md p-6">
              <div className="flex items-center">
                <input
                  type="checkbox"
                  id="sessionEndOverlay"
                  checked={settings.sessionEndOverlay}
                  onChange={(e) => setSettings({ ...settings, sessionEndOverlay: e.target.checked })}
                  className="w-4 h-4 accent-accent border-drip-border bg-transparent rounded focus:ring-accent/30"
                />
                <label htmlFor="sessionEndOverlay" className="ml-2 text-sm font-medium text-txt-secondary">
                  Show glass session-end overlay
                </label>
              </div>
              <p className="text-xs text-txt-dim">
                A small always-on-top card appears when a focus session ends, even when Drip is hidden.
                With this off, session end only fires a notification.
              </p>
            </div>
          </section>

          {/* Idle Nudge */}
          <section>
            <h2 className="text-lg font-display font-semibold text-txt-primary mb-4">Idle Nudge</h2>
            <div className="space-y-4 bg-transparent border border-drip-border rounded-md p-6">
              <div className="flex items-center">
                <input
                  type="checkbox"
                  id="idleNudgeEnabled"
                  checked={settings.idleNudgeEnabled}
                  onChange={(e) => setSettings({ ...settings, idleNudgeEnabled: e.target.checked })}
                  className="w-4 h-4 accent-accent border-drip-border bg-transparent rounded focus:ring-accent/30"
                />
                <label htmlFor="idleNudgeEnabled" className="ml-2 text-sm font-medium text-txt-secondary">
                  Nudge when nothing is running
                </label>
              </div>
              <p className="text-xs text-txt-dim">
                Mon–Fri 08:00–18:00, while you're at the Mac and not in a calendar event. After 10 idle minutes a
                red card appears. Ignored for 15 more (or 15 minutes after a break ends), Drip starts a 2-minute
                kickoff with Raycast Focus that rolls into a full session.
              </p>
            </div>
          </section>

          {/* Raycast Focus */}
          <section>
            <h2 className="text-lg font-display font-semibold text-txt-primary mb-4">Raycast Focus</h2>
            <div className="space-y-4 bg-transparent border border-drip-border rounded-md p-6">
              <div className="flex items-center">
                <input
                  type="checkbox"
                  id="raycastFocusEnabled"
                  checked={settings.raycastFocusEnabled}
                  onChange={(e) => setSettings({ ...settings, raycastFocusEnabled: e.target.checked })}
                  className="w-4 h-4 accent-accent border-drip-border bg-transparent rounded focus:ring-accent/30"
                />
                <label htmlFor="raycastFocusEnabled" className="ml-2 text-sm font-medium text-txt-secondary">
                  Start Raycast Focus with focus sessions
                </label>
              </div>
              <p className="text-xs text-txt-dim">
                Each focus session starts a matching Raycast Focus session, and pausing, stopping or finishing
                in Drip ends it. Starting a session replaces any Focus session started in Raycast.
              </p>
            </div>
          </section>

          {/* Save Button */}
          <div className="flex items-center gap-4">
            <button
              onClick={handleSave}
              disabled={isSaving}
              className="px-6 py-2.5 text-sm font-display font-medium text-on bg-accent hover:brightness-110 rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSaving ? 'Saving...' : 'Save Settings'}
            </button>

            {saveMessage && (
              <div className={`px-4 py-2 rounded-md text-sm ${
                saveMessage.type === 'success'
                  ? 'bg-break/10 text-break border border-break/20'
                  : 'bg-alert/10 text-alert border border-alert/20'
              }`}>
                {saveMessage.text}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
