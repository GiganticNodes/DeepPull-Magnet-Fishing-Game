import { useId, type ReactNode } from 'react';

import { MossTuft } from './ornaments.tsx';

export interface PanelProps {
  readonly title: string;
  /** Buttons of the panel, shown below the content. */
  readonly actions?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}

/** A titled sand slab for one topic: a counter, a list, a form. Its title sits on a brick plank. */
export function Panel({ title, actions, className, children }: PanelProps) {
  const titleId = useId();
  const classes = ['dp-panel', className].filter(Boolean).join(' ');
  return (
    <section className={classes} aria-labelledby={titleId}>
      <MossTuft className="dp-panel__moss" size={34} variant={2} />
      <h2 id={titleId} className="dp-panel__title">
        {title}
      </h2>
      <div className="dp-panel__body">{children}</div>
      {actions === undefined ? null : <div className="dp-panel__actions">{actions}</div>}
    </section>
  );
}
