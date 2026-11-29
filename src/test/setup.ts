import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

// jsdom has no layout, so scrollIntoView is missing.
Element.prototype.scrollIntoView = vi.fn();

/**
 * Minimal stubs for the preload bridges the Timer, Rail, Lists panel and Review touch.
 * Tests override individual methods (e.g. `window.logAPI.searchTasks = vi.fn(...)`) as needed.
 */
function installBridgeStubs() {
  window.logAPI = {
    searchTasks: vi.fn(async () => []),
    getCachedTasks: vi.fn(async () => []),
    getCachedTask: vi.fn(async () => null),
    getRecentTasks: vi.fn(async () => []),
    getRankedRecentTasks: vi.fn(async () => []),
    getCalendarProposals: vi.fn(async () => []),
    getAdhocEntries: vi.fn(async () => []),
    getSessions: vi.fn(async () => []),
    getTaskMinutesByRange: vi.fn(async () => ({})),
    updateSession: vi.fn(async () => undefined),
    deleteSession: vi.fn(async () => undefined),
    addAdhocEntry: vi.fn(async () => 'new-adhoc'),
    updateAdhocEntry: vi.fn(async () => undefined),
    deleteAdhocEntry: vi.fn(async () => undefined),
    updateCalendarProposal: vi.fn(async () => undefined),
    acceptCalendarProposal: vi.fn(async () => undefined),
    dismissCalendarProposal: vi.fn(async () => undefined),
    getTemplates: vi.fn(async () => []),
    getUnloggedCount: vi.fn(async () => 0),
    cacheTask: vi.fn(async () => undefined),
  } as unknown as Window['logAPI'];

  window.timerAPI = {
    getSettings: vi.fn(async (key: string) =>
      key === 'apiBaseUrl' ? 'https://example.test' : key === 'apiKey' ? 'test-key' : null
    ),
    saveSettings: vi.fn(async () => undefined),
    getIssue: vi.fn(async () => {
      throw new Error('Issue not found');
    }),
    // Review posts through this IPC stub only; the fetch trap below catches any other path.
    postTimeEntry: vi.fn(async () => 1001),
    openExternal: vi.fn(async () => undefined),
    taskIdAction: vi.fn(async () => undefined),
    getSessions: vi.fn(async () => []),
    getLastSessionWithTask: vi.fn(async () => null),
    startMainTimer: vi.fn(async () => ({ raycastFocus: false })),
    stopMainTimer: vi.fn(async () => undefined),
    pauseMainTimer: vi.fn(async () => undefined),
    resumeMainTimer: vi.fn(async () => undefined),
    extendMainTimer: vi.fn(async () => undefined),
    updateTrayTime: vi.fn(async () => undefined),
    showNotification: vi.fn(async () => undefined),
    showSessionOverlay: vi.fn(async () => ({ shown: false })),
    hideSessionOverlay: vi.fn(async () => undefined),
    getDaysSinceLastLog: vi.fn(async () => null),
    fetchCalendarFeed: vi.fn(async () => ({ data: '', fetchedAt: 0, fromCache: true })),
    onCalendarFeedUpdated: vi.fn(() => () => {}),
    // Main-process event subscriptions registered at App boot
    onTimerTick: vi.fn(),
    onTimerComplete: vi.fn(),
    onTimerExtended: vi.fn(),
    onIdleCommand: vi.fn(),
    onUrlStartFocus: vi.fn(),
    onOverlayAction: vi.fn(),
    onUrlTimerAction: vi.fn(),
    // Idle nudge pause (Now header line + Resume)
    getIdleNudgePause: vi.fn(async () => null),
    resumeIdleNudges: vi.fn(async () => undefined),
    onIdleNudgePauseChanged: vi.fn(() => () => {}),
  } as unknown as Window['timerAPI'];

  window.listsAPI = {
    getLists: vi.fn(async () => []),
    getArchivedLists: vi.fn(async () => []),
    getListItems: vi.fn(async () => []),
    getAllListItems: vi.fn(async () => []),
    getBillableForTask: vi.fn(async () => true),
    archiveOldCompleted: vi.fn(async () => 0),
    unarchiveList: vi.fn(async () => undefined),
    archiveList: vi.fn(async () => undefined),
    updateList: vi.fn(async () => undefined),
    createListItem: vi.fn(async () => 'new-id'),
    updateListItem: vi.fn(async () => undefined),
    deleteListItem: vi.fn(async () => undefined),
  } as unknown as Window['listsAPI'];

  // Agenda: status + the one IPC (plan M1). Tests override `request` to feed cards; the default answers with nothing.
  window.agendaAPI = {
    status: vi.fn(async () => ({ state: 'off' as const, url: 'http://127.0.0.1:8766/?from=drip' })),
    restart: vi.fn(async () => ({ state: 'off' as const, url: 'http://127.0.0.1:8766/?from=drip' })),
    request: vi.fn(async () => ({ status: 200, data: {} })),
  } as unknown as Window['agendaAPI'];

  window.dashboardAPI = {
    getDailyIntentions: vi.fn(async () => null),
    setDailyIntentions: vi.fn(async () => undefined),
    isDayLocked: vi.fn(async () => false),
    getShutdownRitual: vi.fn(async () => null),
    saveShutdownRitual: vi.fn(async () => undefined),
    unlockDay: vi.fn(async () => undefined),
    computeWeeklySummary: vi.fn(async () => undefined),
    getShutdownReflectionsInRange: vi.fn(async () => []),
  } as unknown as Window['dashboardAPI'];
}

beforeEach(() => {
  installBridgeStubs();
  vi.mocked(Element.prototype.scrollIntoView).mockClear();
  // Safety net (PHASE3_PLAN.md §3.2): nothing under test may reach the network
  // directly. Every legitimate call goes through the IPC stubs above.
  globalThis.fetch = vi.fn(() => {
    throw new Error('network call in test');
  }) as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
});
