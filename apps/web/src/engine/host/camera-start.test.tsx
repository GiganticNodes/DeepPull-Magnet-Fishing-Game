import { act } from '@testing-library/react';
import {
  AppBase,
  AppOptions,
  CameraComponentSystem,
  Entity,
  NullGraphicsDevice,
  Quat,
  Vec3,
} from 'playcanvas';
import { useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { LastView } from './camera-start.ts';
import { CameraStack } from './camera-stack.ts';
import { EngineContext, useFrame, type Engine } from './engine-context.ts';
import { FrameLoop } from './frame-loop.ts';
import { PerspectiveCamera } from './PerspectiveCamera.tsx';
import { runFrame, type HostFrameState } from './run-frame.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [CameraComponentSystem];
app.init(options);

/** A host without a canvas: frames run only when the test runs them, as `EngineCanvas` does. */
function testHost(): { engine: Engine; state: HostFrameState; frame: () => void } {
  const fallback = new Entity('fallback', app);
  fallback.setPosition(0, 0, 5);
  const view = new LastView();
  view.note(fallback);
  const engine: Engine = {
    app,
    frames: new FrameLoop(),
    cameras: new CameraStack<Entity>(fallback),
    view,
    canvas: document.createElement('canvas'),
    pixelRatio: 1,
    setPixelRatio: () => undefined,
    styleCamera: () => undefined,
    setClearColor: () => undefined,
  };
  const state: HostFrameState = { app, camera: fallback, elapsed: 0 };
  return {
    engine,
    state,
    frame: () => {
      runFrame(engine, state, 1 / 60);
    },
  };
}

/**
 * A world system that subscribed before any rig (location streaming, levels of detail, the sky):
 * it notes where the frame's camera stands when it runs.
 */
function Streaming({ seen }: { readonly seen: Vec3[] }) {
  useFrame(({ camera }) => {
    seen.push(camera.getPosition().clone());
  });
  return null;
}

/** The overview camera of `WorldCanvas`: high over the place the chain names, claimed first. */
function Overview() {
  const camera = useRef<Entity | null>(null);
  useFrame(() => {
    camera.current?.setPosition(-45, 40, -718);
    camera.current?.lookAt(-38, 0, -752);
  });
  return <PerspectiveCamera ref={camera} makeDefault />;
}

/** A rig that owns the view while mounted and places its camera in its own frame callback. */
function Rig({ at }: { readonly at: readonly [number, number, number] }) {
  const camera = useRef<Entity | null>(null);
  useFrame(() => {
    camera.current?.setPosition(at[0], at[1], at[2]);
    camera.current?.lookAt(at[0], at[1] - 1, at[2] - 5);
  });
  return <PerspectiveCamera ref={camera} makeDefault />;
}

/** The player on foot or at the wheel: one rig at a time, as `PlayerRig` and `ChaseCamera`. */
function World({ driving, seen }: { readonly driving: boolean; readonly seen: Vec3[] }) {
  return (
    <>
      <Streaming seen={seen} />
      <Overview />
      {driving ? (
        <Rig key="chase" at={[-36.2, 3.3, -716.7]} />
      ) : (
        <Rig key="foot" at={[-36.4, 3.2, -717.1]} />
      )}
    </>
  );
}

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
});

function mount(engine: Engine, driving: boolean, seen: Vec3[]): void {
  const container = document.createElement('div');
  root = createRoot(container);
  act(() =>
    root?.render(
      <EngineContext.Provider value={engine}>
        <World driving={driving} seen={seen} />
      </EngineContext.Provider>,
    ),
  );
}

function rerender(engine: Engine, driving: boolean, seen: Vec3[]): void {
  act(() =>
    root?.render(
      <EngineContext.Provider value={engine}>
        <World driving={driving} seen={seen} />
      </EngineContext.Provider>,
    ),
  );
}

describe('LastView', () => {
  it('puts a camera at the pose it noted', () => {
    const view = new LastView();
    const drawn = new Entity('drawn', app);
    drawn.setPosition(12, 3, -40);
    drawn.setRotation(new Quat().setFromEulerAngles(-20, 135, 0));
    view.note(drawn);
    // The noted pose outlives the camera that drew it (a rig that unmounted destroys it).
    drawn.setPosition(0, 0, 0);
    const next = new Entity('next', app);
    view.place(next);
    expect(next.getPosition().distance(new Vec3(12, 3, -40))).toBeLessThan(1e-5);
    const expected = new Quat().setFromEulerAngles(-20, 135, 0);
    const turned = next.getRotation();
    expect(
      Math.abs(
        turned.x * expected.x +
          turned.y * expected.y +
          turned.z * expected.z +
          turned.w * expected.w,
      ),
    ).toBeCloseTo(1, 5);
  });

  it('puts a camera left at NaN back at the last good pose (bug 149)', () => {
    const { engine, frame } = testHost();
    const camera = engine.cameras.active;
    camera.setPosition(4, 20, -9);
    frame();
    // A rig aimed its camera at a player pose that went bad.
    camera.setPosition(Number.NaN, 20, Number.NaN);
    frame();
    expect(camera.getPosition().distance(new Vec3(4, 20, -9))).toBeLessThan(1e-5);
    camera.setPosition(Infinity, 0, 0);
    expect(engine.view.keep(camera)).toBe(false);
    expect(Number.isFinite(camera.getPosition().x)).toBe(true);
    // A good pose is noted again.
    camera.setPosition(1, 2, 3);
    expect(engine.view.keep(camera)).toBe(true);
    expect(engine.view.position.distance(new Vec3(1, 2, 3))).toBeLessThan(1e-5);
  });
});

describe('a camera that takes over the view', () => {
  it('starts where the last frame was drawn from: getting in never moves the streaming view', () => {
    const { engine, frame } = testHost();
    const seen: Vec3[] = [];
    mount(engine, false, seen);
    frame();
    frame();
    // Getting in: the on foot rig lets go and the chase rig claims the view in one commit.
    rerender(engine, true, seen);
    frame();
    frame();
    const [, onFoot, firstAtWheel, secondAtWheel] = seen;
    expect(onFoot?.distance(new Vec3(-36.4, 3.2, -717.1))).toBeLessThan(1e-4);
    // The frame of the switch: the systems before the rig see the view the picture showed, never
    // the origin (Town) and never the overview camera that is on top while the rigs change.
    expect(firstAtWheel?.distance(new Vec3(-36.4, 3.2, -717.1))).toBeLessThan(1e-4);
    expect(secondAtWheel?.distance(new Vec3(-36.2, 3.3, -716.7))).toBeLessThan(1e-4);
  });

  it('keeps every frame of getting out within a step of the one before it', () => {
    const { engine, frame } = testHost();
    const seen: Vec3[] = [];
    mount(engine, true, seen);
    for (let index = 0; index < 3; index += 1) frame();
    rerender(engine, false, seen);
    for (let index = 0; index < 3; index += 1) frame();
    rerender(engine, true, seen);
    for (let index = 0; index < 3; index += 1) frame();
    // The two rigs stand 0.45 m apart; a camera at the origin or the overview would jump hundreds.
    // (The first frame is the host's own camera, before any rig placed one.)
    for (let index = 2; index < seen.length; index += 1) {
      const step = seen[index]?.distance(seen[index - 1] ?? new Vec3()) ?? Infinity;
      expect(step).toBeLessThan(0.5);
    }
  });

  it('renders the rig that claimed last, as before', () => {
    const { engine, frame } = testHost();
    const seen: Vec3[] = [];
    mount(engine, false, seen);
    frame();
    rerender(engine, true, seen);
    frame();
    expect(engine.cameras.active.getPosition().distance(new Vec3(-36.2, 3.3, -716.7))).toBeLessThan(
      1e-4,
    );
  });
});
