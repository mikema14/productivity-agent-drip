import type { AgendaCard } from './agendaApi';

/**
 * What a new card offers and what every action is called. The names are the texts of today's buttons, and one name goes
 * into one `/api/click` line whether it was a click or a key (plan, risk 5: the usage numbers must stay comparable).
 */
export const LABEL = {
  run: 'Run step',
  other: 'Other step',
  seen: 'Seen, nothing',
  snooze: 'Snooze',
  dismiss: 'Not for me',
  launch: 'Run',
  cancel: 'Cancel',
  undo: 'Undo',
  refresh: 'Refresh',
  now: 'Now',
  backlog: 'Backlog',
  feedbackOpen: 'Feedback on the card',
  feedbackSave: 'Save',
  approveEasy8: 'Approve and post',
  approveMail: 'Approve and create draft in Outlook',
  edit: 'Edit',
  saveEdit: 'Save edit',
  reply: 'Reply in your own words',
  redo: 'Redo',
  answer: 'Answer',
  openChat: 'Open chat',
  ignore: 'Ignore',
  copy: 'Copy text',
  done: 'Done',
  sentInTeams: 'Sent in Teams',
  tryAgain: 'Try again',
  log: 'Log',
  noTime: 'No time',
  openReview: 'Open Review',
  toCard: 'To card',
  stepRules: 'Step rules',
  focus: 'Focus',
} as const;

export type ActKind = 'seen' | 'snooze' | 'dismiss' | 'ignore' | 'done' | 'sent' | 'notime' | 'promote';

/** The `/api/act` action, the toast words of today's page, and whether the server can take it back (`restore` only takes a dismissed card, and "seen" is stored as dismissed). */
export const ACT: Record<ActKind, { action: string; label: string; toast: string; undo: boolean }> = {
  seen: { action: 'seen', label: LABEL.seen, toast: 'Seen, the card is gone.', undo: true },
  snooze: { action: 'snooze', label: LABEL.snooze, toast: 'Snoozed until tomorrow', undo: false },
  dismiss: { action: 'dismiss', label: LABEL.dismiss, toast: 'Hidden. Write feedback so the filter can be tuned.', undo: true },
  ignore: { action: 'dismiss', label: LABEL.ignore, toast: 'Hidden', undo: true },
  done: { action: 'done', label: LABEL.done, toast: 'Done. The card is below in Log time.', undo: false },
  sent: { action: 'done', label: LABEL.sentInTeams, toast: 'Done. The card is below in Log time.', undo: false },
  notime: { action: 'notime', label: LABEL.noTime, toast: 'No time', undo: false },
  promote: { action: 'promote', label: LABEL.toCard, toast: 'Moved to the cards', undo: false },
};

export interface NewCardButtons {
  /** "Run step" (Enter): there is a step and the agent did not say "nothing, seen". */
  run: boolean;
  /** "Other step" (S). */
  other: boolean;
  /** "Seen, nothing" (E). */
  seen: boolean;
  /** When the agent said "nothing, seen", that button is the main one. */
  seenIsMain: boolean;
  snooze: boolean;
  dismiss: boolean;
}

const NONE: NewCardButtons = { run: false, other: false, seen: false, seenIsMain: false, snooze: false, dismiss: false };

/** The buttons (and so the keys) of a new card, the same as today's page: while the agent still suggests the step only Snooze and Not for me are there. */
export function newCardButtons(c: AgendaCard | null | undefined): NewCardButtons {
  if (!c || c.state !== 'new') return NONE;
  const step = c.suggested_step;
  if (c.step_source === 'pending') return { ...NONE, snooze: true, dismiss: true };
  const seenStep = !!step && step.agent_step === 'nothing, seen';
  return { run: !!step && !seenStep, other: true, seen: true, seenIsMain: seenStep, snooze: true, dismiss: true };
}
