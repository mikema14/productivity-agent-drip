import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'accent' | 'amber' | 'light' | 'outline' | 'ghost' | 'danger' | 'text' | 'text-danger';
type Size = 'md' | 'sm';

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variant?: Variant;
  size?: Size;
  /** Key hint rendered after the label, e.g. `↵`. */
  kbd?: string;
  children: ReactNode;
}

const VARIANT: Record<Variant, string> = {
  // Primary key (Begin focus): the app's violet-blue accent, like the Agenda's primary buttons.
  accent: 'bg-accent text-on hover:brightness-110',
  // The break key (Start break): amber is kept for it, with the timer state.
  amber: 'bg-focus text-drip-bg hover:brightness-110',
  // Solid neutral key: the primary key of the calm running state (PAUSE / RESUME).
  light: 'bg-txt-primary text-drip-bg hover:brightness-95',
  outline: 'bg-transparent text-txt-primary border border-drip-border hover:bg-drip-elevated hover:border-txt-dim',
  ghost: 'bg-transparent text-txt-muted border border-drip-border hover:text-txt-primary hover:bg-drip-elevated',
  danger: 'bg-transparent text-txt-muted border border-drip-border hover:text-alert hover:border-alert/40 hover:bg-alert/10',
  // Quiet text keys: no border, no drop edge (+5 MIN / CANCEL in the calm running state).
  text: 'bg-transparent text-txt-secondary hover:text-txt-primary',
  'text-danger': 'bg-transparent text-txt-muted hover:text-alert',
};

const SIZE: Record<Size, string> = {
  md: 'h-10 px-4 text-[13px] gap-3',
  sm: 'h-7 px-2.5 text-[12px] gap-2',
};

/** Agenda-style button: Inter label, rounded, flat; a key hint (`kbd`) can follow the label. */
export default function KeyButton({ variant = 'outline', size = 'md', kbd, children, className = '', ...rest }: Props) {
  return (
    <button
      type="button"
      data-variant={variant}
      className={`inline-flex items-center justify-center font-display font-medium rounded-md transition-[transform,background-color,color,border-color,filter] duration-100 active:translate-y-px disabled:opacity-40 disabled:cursor-not-allowed disabled:active:translate-y-0 ${VARIANT[variant]} ${SIZE[size]} ${className}`}
      {...rest}
    >
      <span>{children}</span>
      {kbd && <kbd className="font-mono text-[12px] normal-case tracking-normal opacity-80">{kbd}</kbd>}
    </button>
  );
}
