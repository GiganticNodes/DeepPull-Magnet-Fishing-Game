import { useMemo } from 'react';

import { PerformanceMonitor } from '../engine/host/PerformanceMonitor.tsx';
import { useEngine, useFrame } from '../engine/host/engine-context.ts';
import { useMaxFps, useSettingsStore } from '../state/settings-store.ts';
import { useWorldStore } from '../state/world-store.ts';
import { AdaptiveQuality, adaptiveBounds, type Verdict } from '../systems/adaptive-quality.ts';
import type { RenderBudget } from '../systems/quality.ts';

function deviceDpr(): number {
  return typeof window === 'undefined' ? 1 : window.devicePixelRatio;
}

/** After the performance monitor, before the scene: the canvas has its ratio for the frame. */
const FIT_PRIORITY = -1_900;

/**
 * Keeps the frame rate up (ADR 0003): when frames drop for a while, the performance monitor's
 * verdicts lower the quality preset first and the pixel ratio last, never below the floor of
 * the screen; when they recover, the budget comes back in the reverse order, never above the
 * player's setting. `AdaptiveQuality` holds the hysteresis, so a short hitch while turning or
 * running changes nothing. Every frame the canvas takes the pixel ratio of the budget on the
 * screen it is on now, so a window moved to another screen or a browser zoom stays sharp. Under a
 * frame rate cap (Settings, Graphics) the cap is the target: 60 fps on a 144 Hz screen capped at
 * 60 is on target, not a decline (`adaptiveBounds`); a new cap starts a fresh measurement.
 */
export function AdaptiveBudget() {
  const engine = useEngine();
  const controller = useMemo(
    () =>
      new AdaptiveQuality({
        dprStep: 0,
        quality: useWorldStore.getState().quality,
      }),
    [],
  );
  const maxFps = useMaxFps();
  const bounds = useMemo(
    () =>
      (refreshRate: number): readonly [number, number] =>
        adaptiveBounds(refreshRate, maxFps),
    [maxFps],
  );

  const apply = (next: RenderBudget | undefined): void => {
    if (next !== undefined && next.quality !== useWorldStore.getState().quality) {
      useWorldStore.getState().setQuality(next.quality);
    }
  };
  const onVerdict = (kind: Verdict): void => {
    const world = useWorldStore.getState();
    controller.syncQuality(world.quality);
    apply(
      controller.verdict(kind, performance.now(), useSettingsStore.getState().quality, deviceDpr()),
    );
  };

  useFrame(() => {
    const ratio = deviceDpr();
    controller.fitScreen(ratio);
    const wanted = controller.pixelRatio(ratio);
    if (engine.pixelRatio !== wanted) engine.setPixelRatio(wanted);
  }, FIT_PRIORITY);

  return (
    <PerformanceMonitor
      bounds={bounds}
      onDecline={() => {
        onVerdict('decline');
      }}
      onIncline={() => {
        onVerdict('incline');
      }}
    />
  );
}
