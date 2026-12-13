import './connect/title.css';

import { MossTuft } from '@deeppull/ui';
import { useId, type ReactNode } from 'react';

export interface StepProps {
  readonly title: string;
  /** At most one sentence. */
  readonly lead?: string | undefined;
  /** The one action of the step: one primary Button. */
  readonly action: ReactNode;
  /** A quiet way out under the action, such as "Use another wallet". */
  readonly exit?: ReactNode;
  readonly children?: ReactNode;
}

/**
 * One step before the game (PRD 8.19): register, renew, the permit. A riveted sand slab under the
 * title screen's sky: the title on a brick plank across its top edge, at most one sentence, the
 * values that matter, one sand plank at the foot, and a quiet way out under it.
 */
export function Step({ title, lead, action, exit, children }: StepProps) {
  const titleId = useId();
  return (
    <section
      className="dp-step dp-slab dp-slab--lg dp-slab--riveted dp-on-sand"
      aria-labelledby={titleId}
    >
      <MossTuft className="dp-step__moss" size={34} variant={2} />
      <h2 id={titleId} className="dp-step__title dp-slab dp-slab--md dp-stone--brick">
        {title}
      </h2>
      {lead === undefined ? null : <p className="dp-step__lead">{lead}</p>}
      {children}
      <div className="dp-step__action">{action}</div>
      {exit === undefined || exit === null ? null : <div className="dp-step__exit">{exit}</div>}
    </section>
  );
}
