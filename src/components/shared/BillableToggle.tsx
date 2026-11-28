interface BillableToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  size?: 'sm' | 'md';
  /** Label shown on the pill. Defaults to "Billable". */
  label?: string;
  disabled?: boolean;
  className?: string;
  /**
   * `pill` (default): the rounded switch used by the timer, lists and editors.
   * `yesno`: Review's 30px key, `Yes` + accent dot / `No` + dim dot (R27).
   */
  variant?: 'pill' | 'yesno';
}

/**
 * Accent pill toggle for the billable flag (Agenda look, Drip v2 C6):
 * active = bg-accent/10 text-accent-tx border-accent/30, inactive = quiet outline.
 * Used everywhere a billable default can be set (timer, lists, items, log entries).
 */
export default function BillableToggle({
  checked,
  onChange,
  size = 'md',
  label = 'Billable',
  disabled = false,
  className = '',
  variant = 'pill',
}: BillableToggleProps) {
  if (variant === 'yesno') {
    return (
      <button
        type="button"
        aria-pressed={checked}
        aria-label={label}
        title={checked ? label : `Not ${label.toLowerCase()}`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`h-[30px] px-2.5 inline-flex items-center gap-2 border rounded-md font-mono text-[10.5px] tracking-[1px] uppercase transition-colors duration-150 disabled:opacity-40 ${
          checked ? 'border-accent/45 text-accent-tx hover:bg-accent/10' : 'border-drip-border text-txt-muted hover:text-txt-primary'
        } ${className}`}
      >
        <span aria-hidden className={`w-1.5 h-1.5 ${checked ? 'bg-accent' : 'bg-txt-dim'}`} />
        {checked ? 'Yes' : 'No'}
      </button>
    );
  }

  const sizing = size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs';

  const stateClasses = checked
    ? 'bg-accent/10 text-accent-tx border-accent/30'
    : 'bg-transparent text-txt-secondary border-drip-border hover:text-txt-primary hover:bg-drip-elevated';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`inline-flex items-center gap-1.5 rounded-full border font-medium transition-all disabled:opacity-40 ${sizing} ${stateClasses} ${className}`}
    >
      {checked && (
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3.5 8.5l3 3 6-6" />
        </svg>
      )}
      <span>{label}</span>
    </button>
  );
}
