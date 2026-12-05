import { act } from '@testing-library/react';
import { AppBase, AppOptions, NullGraphicsDevice, type Entity } from 'playcanvas';
import { createRoot } from 'react-dom/client';
import {
  StrictMode,
  Suspense,
  use,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { LastView } from '../host/camera-start.ts';
import { CameraStack } from '../host/camera-stack.ts';
import { EngineContext, type Engine, type FrameState } from '../host/engine-context.ts';
import { FrameLoop } from '../host/frame-loop.ts';
import { CuboidCollider } from './colliders.tsx';
import { Physics } from './Physics.tsx';
import { usePhysics, type PhysicsApi } from './physics-context.ts';
import type { RapierCollider, RapierRigidBody } from './rapier.ts';
import { loadRapier } from './rapier.ts';
import { RigidBody } from './RigidBody.tsx';

const device = new NullGraphicsDevice({ width: 1, height: 1 });
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
app.init(options);

/** The engine of a host without a canvas: the frame loop runs only when a test runs it. */
function testEngine(): Engine {
  const camera = app.root;
  return {
    app,
    frames: new FrameLoop<FrameState>(),
    cameras: new CameraStack<Entity>(camera),
    view: new LastView(),
    canvas: document.createElement('canvas'),
    pixelRatio: 1,
    setPixelRatio: () => undefined,
    styleCamera: () => undefined,
    setClearColor: () => undefined,
  };
}

/** Suspends while `promise` is set: a model load without a boundary of its own. */
function Loader({ promise }: { readonly promise: Promise<unknown> | undefined }) {
  if (promise !== undefined) use(promise);
  return null;
}

/** Hands the physics world of every render to the test. */
function Probe({ seen }: { readonly seen: PhysicsApi[] }) {
  const physics = usePhysics();
  useLayoutEffect(() => {
    if (seen.at(-1) !== physics) seen.push(physics);
  });
  return null;
}

let setLoading: (promise: Promise<unknown> | undefined) => void = () => undefined;

function Scene({
  seen,
  body,
  extra,
}: {
  readonly seen: PhysicsApi[];
  readonly body: { current: RapierRigidBody | null };
  readonly extra?: ReactNode;
}) {
  const [loading, setState] = useState<Promise<unknown> | undefined>(undefined);
  setLoading = setState;
  const engine = useRef(testEngine());
  return (
    <EngineContext.Provider value={engine.current}>
      <Suspense fallback={null}>
        <Physics>
          <Probe seen={seen} />
          <RigidBody ref={body} position={[1, 2, 3]}>
            <CuboidCollider args={[0.5, 0.5, 0.5]} />
          </RigidBody>
          <Loader promise={loading} />
          {extra}
        </Physics>
      </Suspense>
    </EngineContext.Provider>
  );
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('Physics under Suspense', () => {
  afterEach(() => {
    setLoading = () => undefined;
  });

  it('keeps the world, the body, and its collider through a hide and a reveal', async () => {
    await loadRapier();
    const seen: PhysicsApi[] = [];
    const body: { current: RapierRigidBody | null } = { current: null };
    const root = createRoot(document.createElement('div'));
    await act(async () => {
      root.render(<Scene seen={seen} body={body} />);
      await loadRapier();
    });
    await flush();
    expect(seen).toHaveLength(1);
    const physics = seen[0];
    if (physics === undefined) throw new Error('No physics world mounted.');
    const first = body.current;
    expect(first).not.toBeNull();
    expect(physics.world.bodies.len()).toBe(1);
    expect(physics.world.colliders.len()).toBe(1);

    // A descendant suspends: React hides the subtree and runs its layout cleanups.
    let finish: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    act(() => {
      setLoading(pending);
    });
    await flush();
    expect(physics.alive()).toBe(true);
    expect(physics.world.bodies.len()).toBe(1);
    expect(physics.world.colliders.len()).toBe(1);

    // The load ends: the content shows again with the same world and the same body.
    await act(async () => {
      finish();
      await pending;
    });
    await flush();
    expect(seen).toHaveLength(1);
    expect(physics.alive()).toBe(true);
    expect(body.current).toBe(first);
    expect(physics.world.bodies.len()).toBe(1);
    expect(physics.world.colliders.len()).toBe(1);
    const translation = body.current?.translation();
    expect(translation).toEqual({ x: 1, y: 2, z: 3 });

    // Unmounting frees the world once the cleanups of the bodies have run.
    act(() => {
      root.unmount();
    });
    await flush();
    expect(physics.alive()).toBe(false);
    expect(body.current).toBeNull();
  });

  it('keeps the body and collider refs under StrictMode, whose first body is released late', async () => {
    await loadRapier();
    const seen: PhysicsApi[] = [];
    const body: { current: RapierRigidBody | null } = { current: null };
    const collider: { current: RapierCollider | null } = { current: null };
    const root = createRoot(document.createElement('div'));
    await act(async () => {
      root.render(
        <StrictMode>
          <Scene
            seen={seen}
            body={body}
            extra={
              <RigidBody position={[4, 5, 6]}>
                <CuboidCollider ref={collider} args={[0.5, 0.5, 0.5]} />
              </RigidBody>
            }
          />
        </StrictMode>,
      );
      await loadRapier();
    });
    await flush();
    const physics = seen.at(-1);
    if (physics === undefined) throw new Error('No physics world mounted.');
    // The second mount's body and collider, not null: the first ones went in a microtask.
    expect(body.current).not.toBeNull();
    expect(physics.world.bodies.len()).toBe(2);
    expect(physics.world.colliders.len()).toBe(2);
    const handle = body.current?.handle ?? -1;
    expect(physics.world.getRigidBody(handle)).toBe(body.current);
    expect(collider.current).not.toBeNull();
    expect(collider.current?.parent()?.translation()).toEqual({ x: 4, y: 5, z: 6 });

    act(() => {
      root.unmount();
    });
    await flush();
    expect(body.current).toBeNull();
    expect(collider.current).toBeNull();
  });
});
