import { LABEL } from './deskActions';

export interface ToastState {
  key: number;
  message: string;
  error?: boolean;
  /** Card id to bring back with "Undo". */
  undoId?: number;
  /** What Undo asks the server: `restore` (default) takes back a hidden card, `unlater` a card Later put in the plan. */
  undoAction?: 'restore' | 'unlater';
  /** Time was logged: offer "Open Review". */
  review?: boolean;
}

interface Props {
  toast: ToastState | null;
  onUndo: (id: number, action?: 'restore' | 'unlater') => void;
  onReview?: () => void;
}

/** The notice at the bottom of the desk: what happened, and "Undo" for the one-key actions the server can take back. */
export default function Toast({ toast, onUndo, onReview }: Props) {
  if (!toast) return null;
  return (
    <div className={`ad-toast${toast.error ? ' err' : ''}`} role={toast.error ? 'alert' : 'status'}>
      <span className="t">{toast.message}</span>
      {toast.undoId !== undefined ? (
        <button type="button" className="ad-btn" onClick={() => onUndo(toast.undoId as number, toast.undoAction)}>{LABEL.undo}</button>
      ) : null}
      {toast.review && onReview ? (
        <button type="button" className="ad-btn" data-key="G R" onClick={onReview}>{LABEL.openReview}</button>
      ) : null}
    </div>
  );
}
