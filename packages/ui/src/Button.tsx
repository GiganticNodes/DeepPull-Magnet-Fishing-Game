import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonTone = 'primary' | 'quiet' | 'danger';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  /** Visual weight: `primary` for the one main action of a panel. */
  readonly tone?: ButtonTone;
  /** True while the action runs: the button cannot be pressed again. */
  readonly busy?: boolean;
  readonly children: ReactNode;
}

/** A push button. It never submits a form, and it is disabled while its action runs. */
export function Button({
  tone = 'primary',
  busy = false,
  disabled = false,
  className,
  children,
  ...rest
}: ButtonProps) {
  const classes = ['dp-button', `dp-button--${tone}`, className].filter(Boolean).join(' ');
  return (
    <button
      {...rest}
      type="button"
      className={classes}
      disabled={disabled || busy}
      aria-busy={busy}
    >
      {children}
    </button>
  );
}
