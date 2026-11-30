import type { AgendaCard, PlanColumn } from './agendaApi';

/**
 * What a new card offers and what every action is called. The names are the texts of today's buttons, and one name goes
 * into one `/api/click` line whether it was a click or a key (plan, risk 5: the usage numbers must stay comparable).
 */
export const LABEL = {
  run: 'Run step',
  other: 'Other step',
  seen: 'Seen, nothing',
  later: 'Later',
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
  approveLessons: 'Approve all',
  lessonsDrop: 'Not for me',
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
  drop: 'Drop',
} as const;

/** The click lines of the three shadow keys: what the usage log keeps next to the counted `shadow` event. */
export const SHADOW_CLICK = { use: 'Shadow: Use', edit: 'Shadow: Edit', ignore: 'Shadow: Ignore' } as const;
export type ShadowChoice = keyof typeof SHADOW_CLICK;

export type ActKind = 'seen' | 'dismiss' | 'ignore' | 'done' | 'sent' | 'notime' | 'promote';

/** The `/api/act` action, the toast words of today's page, and whether the server can take it back (`restore` only takes a dismissed card, and "seen" is stored as dismissed). */
export const ACT: Record<ActKind, { action: string; label: string; toast: string; undo: boolean }> = {
  seen: { action: 'seen', label: LABEL.seen, toast: 'Seen, the card is gone.', undo: true },
  dismiss: { action: 'dismiss', label: LABEL.dismiss, toast: 'Hidden. Write feedback so the filter can be tuned.', undo: true },
  ignore: { action: 'dismiss', label: LABEL.ignore, toast: 'Hidden', undo: true },
  done: { action: 'done', label: LABEL.done, toast: 'Done. The card is below in Log time.', undo: false },
  sent: { action: 'done', label: LABEL.sentInTeams, toast: 'Done. The card is below in Log time.', undo: false },
  notime: { action: 'notime', label: LABEL.noTime, toast: 'No time', undo: false },
  promote: { action: 'promote', label: LABEL.toCard, toast: 'Moved to the cards', undo: false },
};

/** Later (H, then 1 / 2 / 3): the plan column the card becomes an item in. The click line is always "Later". */
export const LATER_CHOICES: ReadonlyArray<{ to: PlanColumn; label: string; key: '1' | '2' | '3' }> = [
  { to: 'today', label: 'Today', key: '1' },
  { to: 'this_week', label: 'This week', key: '2' },
  { to: 'backlog', label: 'Backlog', key: '3' },
];

export interface NewCardButtons {
  /** "Run step" (Enter): there is a step and the agent did not say "nothing, seen". */
  run: boolean;
  /** "Other step" (S). */
  other: boolean;
  /** "Seen, nothing" (E). */
  seen: boolean;
  /** When the agent said "nothing, seen", that button is the main one. */
  seenIsMain: boolean;
  /** "Later" (H): opens the choice Today / This week / Backlog (nothing is sent until one is chosen). */
  later: boolean;
  dismiss: boolean;
}

const NONE: NewCardButtons = { run: false, other: false, seen: false, seenIsMain: false, later: false, dismiss: false };

/** The buttons (and so the keys) of a new card, the same as today's page: while the agent still suggests the step only Later and Not for me are there. */
export function newCardButtons(c: AgendaCard | null | undefined): NewCardButtons {
  if (!c || c.state !== 'new') return NONE;
  const step = c.suggested_step;
  if (c.step_source === 'pending') return { ...NONE, later: true, dismiss: true };
  const seenStep = !!step && step.agent_step === 'nothing, seen';
  return { run: !!step && !seenStep, other: true, seen: true, seenIsMain: seenStep, later: true, dismiss: true };
}
