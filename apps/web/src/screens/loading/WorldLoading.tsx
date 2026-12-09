import { useWorldLoadStore } from '../../state/world-load-store.ts';
import type { GatePhase } from '../../systems/world-readiness.ts';
import '../connect/title.css';
import { TitleLogo } from '../connect/TitleLogo.tsx';
import './world-loading.css';

/** One short line per phase of the readiness gate. */
const PHASE_TEXT: Readonly<Record<GatePhase, string>> = {
  engine: 'Starting the engine',
  models: 'Loading the world',
  settling: 'Almost there',
  ready: 'Ready',
};

export interface WorldLoadingProps {
  /** True while the world is hidden for another canvas: the loading screen hides with it. */
  readonly hidden: boolean;
}

/**
 * The loading screen of the world (`systems/world-readiness.ts`): it covers the window from the
 * moment the game board asks for the world until every model of the starting view is placed,
 * then fades out and the world appears whole. It wears the title screen: the sky, the stone logo,
 * and a dark slab with the bar (the real share of files loaded) and one line of text.
 */
export function WorldLoading({ hidden }: WorldLoadingProps) {
  const phase = useWorldLoadStore((state) => state.phase);
  const progress = useWorldLoadStore((state) => state.progress);
  const ready = useWorldLoadStore((state) => state.ready);
  const percent = Math.round(progress * 100);
  const classes = ['dp-loading', 'dp-sky'];
  if (ready) classes.push('dp-loading--done');
  if (hidden) classes.push('dp-loading--hidden');
  return (
    <div className={classes.join(' ')} aria-hidden={ready || hidden}>
      <div className="dp-loading__body">
        <p className="dp-loading__title">Deep Pull</p>
        <TitleLogo className="dp-loading__logo" />
        <div className="dp-loading__slab dp-slab dp-slab--md dp-stone--stone">
          <div
            className="dp-loading__track dp-channel"
            role="progressbar"
            aria-label={PHASE_TEXT[phase]}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div className="dp-loading__fill dp-channel__fill" style={{ width: `${percent}%` }} />
          </div>
          <p className="dp-loading__caption" aria-live="polite">
            <span>{PHASE_TEXT[phase]}</span>
            <span className="dp-loading__percent">{percent}%</span>
          </p>
        </div>
      </div>
    </div>
  );
}
