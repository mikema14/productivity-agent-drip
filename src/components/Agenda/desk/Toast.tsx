import { LABEL } from './deskActions';

export interface ToastState {
  key: number;
  message: string;
  error?: boolean;
  /** Card id to bring back with "Undo". */
  undoId?: number;
}

interface Props {
  toast: ToastState | null;
  onUndo: (id: number) => void;
}

/** The notice at the bottom of the desk: what happened, and "Undo" for the one-key actions the server can take back. */
export default function Toast({ toast, onUndo }: Props) {
  if (!toast) return null;
  return (
    <div className={`ad-toast${toast.error ? ' err' : ''}`} role={toast.error ? 'alert' : 'status'}>
      <span className="t">{toast.message}</span>
      {toast.undoId !== undefined ? (
        <button type="button" className="ad-btn" onClick={() => onUndo(toast.undoId as number)}>{LABEL.undo}</button>
      ) : null}
    </div>
  );
}
