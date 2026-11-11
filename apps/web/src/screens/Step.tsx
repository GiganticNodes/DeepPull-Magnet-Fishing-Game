import { useId, type ReactNode } from 'react';

export interface StepProps {
  readonly title: string;
  /** At most one sentence. */
  readonly lead?: string | undefined;
  /** The one action of the step: one primary Button. */
  readonly action: ReactNode;
  readonly children?: ReactNode;
}

/**
 * One step before the game (PRD 8.19): register, renew, the permit. A title, at most one
 * sentence, the values that matter, and one brass action at the foot.
 */
export function Step({ title, lead, action, children }: StepProps) {
  const titleId = useId();
  return (
    <section className="dp-step" aria-labelledby={titleId}>
      <h2 id={titleId} className="dp-step__title">
        {title}
      </h2>
      {lead === undefined ? null : <p className="dp-step__lead">{lead}</p>}
      {children}
      <div className="dp-step__action">{action}</div>
    </section>
  );
}
