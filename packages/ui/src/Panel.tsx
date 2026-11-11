import { useId, type ReactNode } from 'react';

export interface PanelProps {
  readonly title: string;
  /** Buttons of the panel, shown below the content. */
  readonly actions?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}

/** A titled surface for one topic: a counter, a list, a form. */
export function Panel({ title, actions, className, children }: PanelProps) {
  const titleId = useId();
  const classes = ['dp-panel', className].filter(Boolean).join(' ');
  return (
    <section className={classes} aria-labelledby={titleId}>
      <h2 id={titleId} className="dp-panel__title">
        {title}
      </h2>
      <div className="dp-panel__body">{children}</div>
      {actions === undefined ? null : <div className="dp-panel__actions">{actions}</div>}
    </section>
  );
}
