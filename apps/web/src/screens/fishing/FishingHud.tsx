import './fishing-hud.css';

import { vehicleByClass } from '@deeppull/game-data';
import { useEffect, useRef, useState } from 'react';

import { usePlay } from '../../app/PlayContext.tsx';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { secondsUntil } from '../../lib/time.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { townSetupLine } from '../../systems/interaction/town-trip.ts';
import { fishingBusy, fishingLive, useFishingStore } from '../../systems/fishing/fishing-store.ts';
import { liftHint, liftHintLine } from '../../systems/fishing/lift-hint.ts';
import { activeTool } from '../../systems/fishing/magnet-choice.ts';
import { castStage } from '../../systems/fishing/rig-stage.ts';
import { usableTools, type CastView } from '../../systems/fishing-flow.ts';
import { keyLabel } from '../../systems/input/bindings.ts';
import { toolMotion } from '../../systems/player/player-clips.ts';
import { CatalogThumb } from '../thumbs.tsx';
import { knowledgeText } from './cell-label.ts';
import { FishingTools } from './FishingTools.tsx';
import {
  aimLine,
  beginnerLuckLine,
  blockerLine,
  hintLine,
  hintParts,
  reachLine,
  refusalLine,
  stageLine,
  type HintKeys,
} from './fishing-text.ts';
import { resultText } from './result-text.ts';

/** How long a notice stays, in milliseconds. */
const NOTICE_MS = 3_500;
/** How long the result stays after the cast is over, in milliseconds. */
const RESULT_MS = 6_000;
/** How often the HUD reads the cast's stage, in milliseconds. */
const TICK_MS = 200;
/** How long the out of reach line stays after the aim was last pushed past the reach. */
const REACH_MS = 1_500;

/**
 * The few words and marks of fishing in the world (a minimal HUD): the wait of a trip to Town
 * started at a counter, then while fishing one line of key hints, one line about the aimed
 * water, the throw's power arc, the magnets to choose from, the detector and maps behind a small
 * button, and the result of a cast as a small toast. The water stays in view.
 */
export function FishingHud() {
  const lakeId = useFishingStore((state) => state.lakeId);
  return (
    <>
      <TownWait />
      <Notice />
      {lakeId === undefined ? null : <FishingLines />}
    </>
  );
}

/**
 * The wait of a trip to Town started at a counter: the counters open on arrival. A trip started
 * at a lake's shore shows no banner: its fish prompt counts down instead (bug 132).
 */
function TownWait() {
  const hereTrip = useWorldStore((state) => state.hereTrip);
  // A trip home sent as the player drove off (ADR 0018) arrives before Town: no line.
  const fromRoad = useWorldStore((state) => state.hereOrigin === 'road');
  const now = useChainNow();
  if (hereTrip?.to !== 0 || fromRoad) return null;
  return (
    <p className="dp-fishing-hud__setup" role="status">
      {townSetupLine(secondsUntil(hereTrip.arrivalTime, now))}
    </p>
  );
}

/** A short line said for a moment: why a spot cannot be fished, or to wait for the line. */
function Notice() {
  const notice = useFishingStore((state) => state.notice);
  const [shown, setShown] = useState(notice);
  useEffect(() => {
    setShown(notice);
    if (notice === undefined) return;
    const timer = window.setTimeout(
      () => {
        setShown(undefined);
      },
      Math.max(0, notice.at + NOTICE_MS - performance.now()),
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [notice]);
  return (
    <div className="dp-edge-hint-live" role="status" aria-live="polite">
      {shown === undefined || shown.text === '' ? null : (
        <p className="dp-fishing-hud__notice">{shown.text}</p>
      )}
    </div>
  );
}

/** Re-renders every `TICK_MS` while mounted: the cast's stage moves on with the clock. */
function useTick(): number {
  const [tick, setTick] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setTick(performance.now());
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return tick;
}

function FishingLines() {
  const { profile } = usePlay();
  const lakeId = useFishingStore((state) => state.lakeId);
  const chosen = useFishingStore((state) => state.tool);
  const aimedCell = useFishingStore((state) => state.aimedCell);
  const blocker = useFishingStore((state) => state.blocker);
  const refused = useFishingStore((state) => state.refused);
  const reachPush = useFishingStore((state) => state.reachPush);
  const cast = useFishingStore((state) => state.cast);
  const toolBusy = useFishingStore((state) => state.toolBusy);
  const bindings = useSettingsStore((state) => state.bindings);
  const [toolsOpen, setToolsOpen] = useState(false);
  const nowMs = useTick();
  const now = useChainNow();
  const overlay = useFishingStore((state) => state.overlay);
  if (lakeId === undefined) return null;

  const tools = usableTools(profile, lakeId);
  const tool = activeTool(tools, chosen);
  // Every lake is open (ADR 0014): where most finds are too heavy, name the tool that lifts more.
  const lift = tool === undefined ? undefined : liftHint(lakeId, profile, tool);
  const luck = beginnerLuckLine(profile.casts);
  const busy = fishingBusy({ cast, toolBusy }, nowMs);
  const stage = cast === undefined ? undefined : castStage(cast, nowMs);
  const known = knowledgeText(
    aimedCell === undefined ? undefined : overlay.knowledge.get(aimedCell),
    now,
  );
  const keys = {
    throwKey: keyLabel(bindings.throw[0] ?? 'Space'),
    magnetKey: keyLabel(bindings.magnet[0] ?? 'KeyQ'),
    // The fish key that took the magnet out puts it away (Escape too).
    leaveKey: keyLabel(bindings.ready[0] ?? 'KeyT'),
  };
  const refusedNow = refused !== undefined && nowMs - refused.at < NOTICE_MS ? refused : undefined;
  const refusal = refusedNow === undefined || busy ? '' : refusalLine(refusedNow.blocker, now);
  // The aim held at the edge of the cable's reach says why (ADR 0016), before any other reason.
  const pushed =
    reachPush !== undefined && nowMs - reachPush.at < REACH_MS && !busy && refusal === '';
  const whyLine = pushed
    ? reachLine(reachPush.needed)
    : blocker === undefined || busy || refusal !== ''
      ? ''
      : blockerLine(blocker, now);
  const line = busy ? '' : aimLine(aimedCell, known);
  const castLine =
    stage === undefined || cast === undefined ? '' : stageLine(stage.stage, toolMotion(cast.tool));
  const failure = cast?.phase === 'failed' && stage?.stage !== 'rest' ? cast.failure : undefined;
  const showResult =
    cast?.view !== undefined &&
    stage !== undefined &&
    (stage.stage === 'show' ||
      stage.stage === 'giveUp' ||
      (stage.stage === 'rest' && stage.seconds * 1_000 < RESULT_MS));

  return (
    <>
      <div className="dp-fishing-hud" aria-label="Fishing">
        {showResult ? <ResultToast view={cast.view} hooked={cast.hooked ?? true} /> : null}
        {failure === undefined ? null : (
          <p className="dp-fishing-hud__line dp-fishing-hud__line--error" role="alert">
            {failure.message}
          </p>
        )}
        {castLine === '' ? null : <p className="dp-fishing-hud__line">{castLine}</p>}
        {refusal === '' || refusedNow === undefined ? null : (
          <p
            key={refusedNow.at}
            className="dp-fishing-hud__line dp-fishing-hud__line--refused"
            role="alert"
          >
            {refusal}
          </p>
        )}
        {whyLine === '' ? null : (
          <p className="dp-fishing-hud__line dp-fishing-hud__line--why" role="status">
            {whyLine}
          </p>
        )}
        {line === '' ? null : <p className="dp-fishing-hud__line">{line}</p>}
        <PowerArc />
        <ControlHints keys={keys} busy={busy} tools={tools.length} />
      </div>
      <div className="dp-fishing-hud__bar">
        {luck === '' ? null : (
          <span className="dp-fishing-hud__note" role="note">
            {luck}
          </span>
        )}
        {lift === undefined || tool === undefined ? null : (
          <span className="dp-fishing-hud__note dp-fishing-hud__note--lift" role="note">
            {liftHintLine(lift, tool)}
          </span>
        )}
        {tools.length > 1 ? (
          <div role="group" aria-label="Magnet" className="dp-fishing-hud__magnets">
            {tools.map((candidate) => (
              <button
                key={candidate}
                type="button"
                className="dp-fishing-hud__chip"
                aria-pressed={candidate === tool}
                disabled={busy}
                onClick={() => {
                  useFishingStore.getState().chooseTool(candidate);
                }}
              >
                {vehicleByClass(candidate).toolName}
              </button>
            ))}
          </div>
        ) : null}
        <button
          type="button"
          className="dp-fishing-hud__chip"
          aria-expanded={toolsOpen}
          onClick={() => {
            setToolsOpen((open) => !open);
          }}
        >
          Detector and maps
        </button>
        {toolsOpen ? <FishingTools lakeId={lakeId} now={now} /> : null}
        {overlay.behind ? (
          <span className="dp-fishing-hud__note">Some notes may be out of date</span>
        ) : null}
        {overlay.treasureConsistent ? null : (
          <span className="dp-fishing-hud__note">Map notes hidden until confirmed</span>
        )}
      </div>
    </>
  );
}

/** The row of control hints: each key or button as a key cap, then what it does. */
function ControlHints({
  keys,
  busy,
  tools,
}: {
  readonly keys: HintKeys;
  readonly busy: boolean;
  readonly tools: number;
}) {
  const state = { busy, tools };
  return (
    <p className="dp-fishing-hud__hint">
      <span className="dp-sr-only">{hintLine(keys, state)}</span>
      {hintParts(keys, state).map((part) => (
        <span key={part.label} className="dp-fishing-hud__hint-part" aria-hidden="true">
          {part.keys.map((key, index) => (
            <span key={key}>
              {index === 0 ? null : <span className="dp-fishing-hud__or">/</span>}
              <kbd className="dp-fishing-hud__key">{key}</kbd>
            </span>
          ))}
          <span>{part.label}</span>
        </span>
      ))}
    </p>
  );
}

/** The throw's power arc, filled from the rig's live numbers without a React render per frame. */
function PowerArc() {
  const fill = useRef<SVGPathElement>(null);
  const box = useRef<SVGSVGElement>(null);
  useEffect(() => {
    let frame = 0;
    const draw = (): void => {
      const path = fill.current;
      const svg = box.current;
      if (path !== null && svg !== null) {
        svg.dataset.shown = fishingLive.charging ? 'true' : 'false';
        path.style.strokeDashoffset = String(100 - Math.round(fishingLive.power * 100));
      }
      frame = window.requestAnimationFrame(draw);
    };
    frame = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <svg ref={box} className="dp-fishing-hud__arc" viewBox="0 0 100 54" aria-hidden="true">
      <path d="M 8 50 A 42 42 0 0 1 92 50" pathLength={100} className="dp-fishing-hud__arc-back" />
      <path
        ref={fill}
        d="M 8 50 A 42 42 0 0 1 92 50"
        pathLength={100}
        className="dp-fishing-hud__arc-fill"
      />
    </svg>
  );
}

/** What came up, as a small toast with its picture: the player's own decrypted result. */
function ResultToast({ view, hooked }: { readonly view: CastView; readonly hooked: boolean }) {
  const text = resultText(view, hooked);
  const entry = view.kind === 'caught' || view.kind === 'hazard' ? view.entry : undefined;
  return (
    <div className="dp-fishing-hud__toast" role="status" data-tier={text.tier}>
      {entry === undefined ? null : <CatalogThumb code={entry.code} name={entry.name} size="sm" />}
      <span>
        <strong>{text.title}</strong>
        <span className="dp-fishing-hud__detail">{text.detail}</span>
      </span>
    </div>
  );
}
