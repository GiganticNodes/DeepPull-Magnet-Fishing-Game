import './container-reveal.css';

import {
  TREASURE_MAP_CODE,
  contentValue,
  type Container,
  type ContainerContent,
} from '@deeppull/game-data';
import { ChestIcon, Notice, Tag } from '@deeppull/ui';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';

import { catalogThumbnail } from '../../assets/icons.ts';
import type { TransactionState } from '../../chain/transaction-machine.ts';
import { formatCoins } from '../../lib/format.ts';
import { claimOpeningSound } from '../../systems/audio/opening-claims.ts';
import { emitSound } from '../../systems/audio/sound-bus.ts';
import {
  CONFETTI_PIECES,
  SPARKS,
  tierLook,
  type TierLook,
} from '../../systems/container-reveal/reveal-look.ts';
import { playsBurst, revealCues } from '../../systems/container-reveal/reveal-sounds.ts';
import {
  ANTICIPATION_STAGES,
  markFailed,
  markKnown,
  pressReveal,
  revealFrame,
  startReveal,
  type RevealPlan,
  type RevealStage,
} from '../../systems/container-reveal/reveal-timeline.ts';
import { veilOpening } from '../../systems/container-reveal/reveal-veil.ts';
import { holdInput } from '../../systems/input/input.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';

export interface ContainerRevealProps {
  /** The record of the container: its content stays veiled elsewhere until the burst. */
  readonly recordId: bigint;
  readonly container: Container;
  /** The opening's transaction (PRD 13.3): it sets the pace of the anticipation. */
  readonly state: TransactionState;
  /** What the container held, once decrypted. Nothing of it shows before. */
  readonly content: ContainerContent | undefined;
}

/** The keys that skip and close: the same as a click. */
const PRESS_KEYS: ReadonlySet<string> = new Set(['Space', 'Enter', 'NumpadEnter', 'Escape']);

/** The stages that show the content and its light. */
const LIT_STAGES: ReadonlySet<RevealStage> = new Set(['burst', 'rise', 'encore', 'card', 'leave']);

/** The plan of the reveal and the time the screen shows it at. */
interface RevealView {
  readonly plan: RevealPlan;
  readonly now: number;
}

/** The picture of a catalog thing at the size of the reveal, or the chest icon of the set. */
function Picture({ code, alt }: { readonly code: number; readonly alt: string }) {
  const picture = catalogThumbnail(code);
  if (picture === undefined) {
    return (
      <span className="dp-reveal__fallback" role="img" aria-label={alt}>
        <ChestIcon />
      </span>
    );
  }
  return (
    <img
      className="dp-reveal__picture"
      src={picture.src}
      srcSet={picture.srcSet}
      sizes="220px"
      alt={alt}
      draggable={false}
      decoding="async"
    />
  );
}

/** The confetti of the burst; `wave` 1 is the Legendary extra beat. */
function Confetti({ look, wave }: { readonly look: TierLook; readonly wave: 0 | 1 }) {
  return (
    <div className={`dp-reveal__confetti dp-reveal__confetti--wave-${wave}`} aria-hidden="true">
      {CONFETTI_PIECES.slice(0, look.confetti).map((piece, index) => (
        <span
          key={index}
          className={`dp-reveal__piece dp-reveal__piece--shade-${piece.shade}`}
          style={
            {
              '--dp-piece-angle': `${piece.angle + wave * 7}deg`,
              '--dp-piece-distance': `${piece.distance * (wave === 1 ? 1.25 : 1)}px`,
              '--dp-piece-spin': `${piece.spin}deg`,
              '--dp-piece-delay': `${piece.delay}ms`,
              '--dp-piece-size': `${piece.size}px`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** The flecks thrown off the shaking box: the same for every outcome. */
function Sparks() {
  return (
    <div className="dp-reveal__sparks" aria-hidden="true">
      {SPARKS.map((spark, index) => (
        <span
          key={index}
          className="dp-reveal__spark"
          style={
            {
              '--dp-spark-angle': `${spark.angle}deg`,
              '--dp-spark-distance': `${spark.distance}px`,
              '--dp-spark-delay': `${spark.delay}ms`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/**
 * The container reveal (PRD 8.6 and 14), over everything but fast travel and the loading screen:
 * the screen dims and the container takes the middle, idles, wobbles, and shakes harder while the
 * opening is on its way (the same for every outcome, for as long as the chain takes), then bursts
 * open in the light of the content's tier once the content is decrypted. The content rises out,
 * turns, and settles, confetti flies by tier, and the catch tag shows the name, tier, and value
 * (no weight: a content has none of its own, and the box keeps its weight in the hold, as the
 * inventory shows it). A click, Space, Enter, or Escape skips to the reveal once the content is
 * known and closes the card after it; a failed opening settles the box and shows the error line.
 * Until the burst the content stays veiled elsewhere too (`reveal-veil.ts`).
 *
 * The motion is CSS on transforms and opacity; React renders at stage changes only. The box and
 * the content are their rendered pictures (`assets/icons.ts`), not models: see
 * `docs/STATUS.md`. Mount it with a new `key` per opening. Nothing decrypted is stored.
 */
export function ContainerReveal({ recordId, container, state, content }: ContainerRevealProps) {
  const reduced = useReducedMotion();
  const [view, setView] = useState<RevealView>(() => {
    const now = performance.now();
    return { plan: startReveal(now, reduced), now };
  });
  const frame = revealFrame(view.plan, view.now);
  const { stage } = frame;
  const gone = stage === 'gone';

  // The chain sets the pace: the decrypted content, or a failure of this opening. The machine
  // makes a new state object at every step, so a failure is this opening's unless it is the very
  // state the reveal found (an earlier opening's), even when its start and failure come at once.
  const [foundState] = useState(state);
  const failed = state.phase === 'failed' && state !== foundState;
  useEffect(() => {
    if (content === undefined && !failed) return;
    const now = performance.now();
    setView((current) => ({
      plan:
        content === undefined
          ? markFailed(current.plan, now)
          : markKnown(current.plan, now, content.tier),
      now,
    }));
  }, [content, failed]);

  // The next change of stage; CSS moves everything in between.
  const { nextAt } = frame;
  useEffect(() => {
    if (nextAt === undefined) return;
    const timer = window.setTimeout(
      () => {
        setView((current) => ({ ...current, now: Math.max(performance.now(), nextAt) }));
      },
      Math.max(0, nextAt - performance.now()),
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [nextAt]);

  const press = useCallback(() => {
    setView((current) => {
      const now = performance.now();
      const result = pressReveal(current.plan, now);
      return result.accepted ? { plan: result.plan, now } : current;
    });
  }, []);

  // Until the burst, the rows, the sheet's line, and the HUD keep the content to themselves.
  const veiling = ANTICIPATION_STAGES.has(stage) || stage === 'charge';
  useEffect(() => {
    if (!veiling) return;
    return veilOpening(recordId);
  }, [veiling, recordId]);

  // The reveal plays the opening's sounds itself, in time with its burst.
  const burstPlayed = useRef(false);
  useEffect(() => {
    if (gone) return;
    const claim = claimOpeningSound();
    return () => {
      claim.release(burstPlayed.current);
    };
  }, [gone]);
  const soundStage = useRef<RevealStage | undefined>(undefined);
  const contentCode = content?.code;
  useEffect(() => {
    if (soundStage.current === stage) return;
    soundStage.current = stage;
    const context = {
      containerCode: container.code,
      contentCode,
      reduced: view.plan.reduced,
      burstPlayed: burstPlayed.current,
    };
    if (playsBurst(stage, context)) burstPlayed.current = true;
    for (const cue of revealCues(stage, context)) {
      emitSound(cue.id, { gain: cue.gain, delay: cue.delay });
    }
  }, [stage, container.code, contentCode, view.plan.reduced]);

  // The game's keys rest while the reveal covers the world; its own keys skip and close.
  useEffect(() => {
    if (gone) return;
    const release = holdInput();
    const onKey = (event: KeyboardEvent) => {
      if (!PRESS_KEYS.has(event.code)) return;
      // Neither the sheet behind (Escape closes it) nor the game sees these keys.
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) press();
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true });
      release();
    };
  }, [gone, press]);

  // The focus moves onto the reveal and back to where it was when it is gone.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (gone) return;
    const before = document.activeElement;
    root.current?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement && before.isConnected)
        before.focus({ preventScroll: true });
    };
  }, [gone]);

  if (gone) return null;

  const known = content !== undefined && view.plan.knownAt !== undefined;
  const lit = known && LIT_STAGES.has(stage);
  const look = known ? tierLook(content.tier) : undefined;
  const reducedClass = view.plan.reduced ? ' dp-reveal--reduced' : '';
  const style = {
    '--dp-reveal-tension': frame.tension,
    ...(lit && look !== undefined
      ? { '--dp-reveal-color': `var(--dp-tier-${look.tone})`, '--dp-reveal-rays': look.rays }
      : {}),
  } as CSSProperties;
  const map = content?.code === TREASURE_MAP_CODE;
  const shaking = !view.plan.reduced && (stage === 'shake' || stage === 'charge');

  return createPortal(
    <div
      ref={root}
      className={`dp-reveal dp-reveal--${stage}${reducedClass}`}
      data-tier={lit ? look?.tone : undefined}
      style={style}
      role="dialog"
      aria-modal="true"
      aria-label={`Opening the ${container.name}`}
      tabIndex={-1}
      onClick={press}
    >
      <div className="dp-reveal__dim" />
      <div className="dp-reveal__scene">
        <div className="dp-reveal__stage">
          {lit && !view.plan.reduced ? (
            <div className="dp-reveal__rays" aria-hidden="true" />
          ) : null}
          <div className="dp-reveal__glow" aria-hidden="true" />
          <div className="dp-reveal__shadow" aria-hidden="true" />
          <div className="dp-reveal__box">
            <div className="dp-reveal__body">
              <Picture code={container.code} alt={container.name} />
            </div>
          </div>
          {shaking ? <Sparks /> : null}
          {lit && !view.plan.reduced ? (
            <>
              <div className="dp-reveal__flash" aria-hidden="true" />
              {look === undefined ? null : <Confetti look={look} wave={0} />}
              {look?.encore === true && (stage === 'encore' || stage === 'card') ? (
                <>
                  <div className="dp-reveal__ring" aria-hidden="true" />
                  <Confetti look={look} wave={1} />
                </>
              ) : null}
            </>
          ) : null}
          {known ? (
            <div className="dp-reveal__item" aria-hidden={!lit}>
              <div className="dp-reveal__turn">
                <Picture code={content.code} alt={lit ? content.name : ''} />
              </div>
            </div>
          ) : null}
        </div>
        <div className="dp-reveal__foot" aria-live="polite">
          {ANTICIPATION_STAGES.has(stage) || stage === 'charge' ? (
            <p className="dp-reveal__status dp-slab dp-slab--md dp-slab--plain dp-stone--stone">
              Opening the {container.name}
            </p>
          ) : null}
          {(stage === 'card' || (stage === 'leave' && known)) && content !== undefined ? (
            <>
              <div className="dp-reveal__card">
                <Tag
                  title={content.name}
                  value={map ? '+1' : formatCoins(BigInt(contentValue(content.code)))}
                  unit={map ? 'map' : 'coins'}
                  tier={look?.tone}
                  level={2}
                />
              </div>
              <p className="dp-reveal__hint dp-slab dp-slab--sm dp-slab--plain dp-stone--stone">
                Click or press Space
              </p>
            </>
          ) : null}
          {(stage === 'settle' || stage === 'failed' || stage === 'leave') && !known ? (
            stage === 'settle' ? null : (
              <div className="dp-reveal__error">
                <Notice tone="error">
                  {state.failure?.message} {state.failure?.hint}
                </Notice>
              </div>
            )
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
