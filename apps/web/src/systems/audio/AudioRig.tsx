import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import {
  AudioContext as ThreeAudioContext,
  AudioListener,
  Vector3,
  type Group,
  type PositionalAudio,
} from 'three';

import { SOUND_SLOTS } from '../../assets/manifest.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore, worldChainTime } from '../../state/world-store.ts';
import { forwardOf, lakeSite, terrainHeight } from '../world-layout.ts';
import { tripPose } from '../world-sync.ts';
import { vehicleAudioAnchor } from './anchors.ts';
import { startDirector } from './director.ts';
import { createAudioEngine } from './engine.ts';
import { engineSlot } from './slots.ts';
import { GESTURES, keepRunning, useUserActivation } from './unlock.ts';
import { WorldSound, type AudioSession } from './WorldSound.tsx';

/**
 * The audio of the world (PRD 16), mounted inside the world canvas so that the listener hangs
 * on the camera and engines and the waterfall sound where they are.
 *
 * Nothing runs until there is something to hear: while no slot of the manifest is available
 * the rig renders nothing and never creates an audio context, and with files in place the
 * context starts on the player's first gesture. Music, ambience, and the sounds of actions are
 * store subscriptions (`startDirector`); only a moving engine has a frame callback.
 */

/** True once the asset pipeline delivered at least one sound. */
const HAS_SOUND = SOUND_SLOTS.some((slot) => slot.available);

/** The lake with the waterfall (PRD 15.3 group 2): Forest Lake. */
const WATERFALL_LAKE = 2;
/** The waterfall falls this far beyond the far shore, in meters. */
const WATERFALL_SETBACK = 10;

/** Engine pitch at rest and at full speed. */
const ENGINE_RATE_IDLE = 0.85;
const ENGINE_RATE_FULL = 1.45;
/** The speed in meters per second that plays the engine at full pitch. */
const ENGINE_FULL_SPEED = 25;
/** How fast the engine pitch follows the speed; higher is snappier. */
const ENGINE_RATE_DAMPING = 4;
/** Pitch changes smaller than this are not sent to the audio thread. */
const ENGINE_RATE_STEP = 0.01;

/** Where the waterfall of Forest Lake sounds: beyond the middle of its far shore. */
function waterfallPlace(): readonly [number, number, number] {
  const site = lakeSite(WATERFALL_LAKE);
  const forward = forwardOf(site.heading);
  const reach = site.size / 2 + WATERFALL_SETBACK;
  const x = site.center.x + forward.x * reach;
  const z = site.center.z + forward.z * reach;
  return [x, terrainHeight(x, z) + 2, z];
}

/** Hangs the listener on the camera that renders now, while a positional sound plays. */
function ListenerOnCamera({ session }: { readonly session: AudioSession }) {
  const camera = useThree((state) => state.camera);
  useEffect(() => {
    camera.add(session.listener);
    return () => {
      camera.remove(session.listener);
    };
  }, [camera, session]);
  return null;
}

// Scratch vectors of the engine: one engine plays at a time, and nothing allocates per frame.
const ENGINE_AT = new Vector3();
const ENGINE_BEFORE = new Vector3();

/**
 * The engine of the player's vehicle while driving, or the tow truck on a tow. It sits on the
 * vehicle the driving system registered, else on the trip pose, else at the camera, and its
 * pitch follows the speed it moves at.
 */
function EngineSound({ session }: { readonly session: AudioSession }) {
  const vehicleClass = useWorldStore((state) => state.vehicleClass);
  const tow = useWorldStore((state) => state.trip?.tow === true);
  const group = useRef<Group>(null);
  const sound = useRef<PositionalAudio>(null);
  const rate = useRef(ENGINE_RATE_IDLE);
  const placed = useRef(false);

  useFrame((state, delta) => {
    const holder = group.current;
    if (holder === null) return;
    const anchor = vehicleAudioAnchor();
    const { trip } = useWorldStore.getState();
    if (anchor !== undefined) {
      anchor.getWorldPosition(ENGINE_AT);
    } else if (trip !== undefined) {
      const pose = tripPose(trip, worldChainTime());
      ENGINE_AT.set(pose.x, terrainHeight(pose.x, pose.z) + 1, pose.z);
    } else {
      ENGINE_AT.copy(state.camera.position);
    }
    const speed = placed.current && delta > 0 ? ENGINE_AT.distanceTo(ENGINE_BEFORE) / delta : 0;
    ENGINE_BEFORE.copy(ENGINE_AT);
    placed.current = true;
    holder.position.copy(ENGINE_AT);

    const share = Math.min(1, speed / ENGINE_FULL_SPEED);
    const target = ENGINE_RATE_IDLE + (ENGINE_RATE_FULL - ENGINE_RATE_IDLE) * share;
    const next = rate.current + (target - rate.current) * Math.min(1, delta * ENGINE_RATE_DAMPING);
    const current = sound.current;
    if (current !== null && Math.abs(next - current.getPlaybackRate()) >= ENGINE_RATE_STEP) {
      current.setPlaybackRate(next);
    }
    rate.current = next;
  });

  return (
    <group ref={group}>
      <WorldSound
        ref={sound}
        session={session}
        slot={tow ? 'tow-truck' : engineSlot(vehicleClass)}
        refDistance={6}
      />
    </group>
  );
}

function WaterfallSound({ session }: { readonly session: AudioSession }) {
  const [place] = useState(waterfallPlace);
  return (
    <group position={place}>
      <WorldSound session={session} slot="waterfall" refDistance={12} maxDistance={250} />
    </group>
  );
}

/** The positional sounds of where the player is. */
function WorldSounds({ session }: { readonly session: AudioSession }) {
  const driving = useWorldStore((state) => state.mode === 'driving');
  const atWaterfall = useWorldStore((state) => state.area === WATERFALL_LAKE);
  if (!driving && !atWaterfall) return null;
  return (
    <>
      <ListenerOnCamera session={session} />
      {driving ? <EngineSound session={session} /> : null}
      {atWaterfall ? <WaterfallSound session={session} /> : null}
    </>
  );
}

/** The running audio: the listener, the engine, and the director, from mount to unmount. */
function AudioSessionRig() {
  const [session, setSession] = useState<AudioSession>();

  useEffect(() => {
    const listener = new AudioListener();
    const context = listener.context;
    const engine = createAudioEngine({
      context,
      destination: listener.getInput(),
      volumes: useSettingsStore.getState().volume,
    });
    const stopDirector = startDirector(engine);
    const stopRunning = keepRunning(context);
    setSession({ listener, engine });
    return () => {
      setSession(undefined);
      stopDirector();
      stopRunning();
      engine.dispose();
      listener.removeFromParent();
      listener.getInput().disconnect();
      // Nothing plays any more: let the audio thread rest until the next session.
      context.suspend().catch(() => undefined);
    };
  }, []);

  return session === undefined ? null : <WorldSounds session={session} />;
}

/**
 * Creates three's shared audio context inside the first gesture, which Safari requires for a
 * context to start, then runs the session.
 */
function UnlockedAudio() {
  const activated = useUserActivation();
  useEffect(() => {
    if (activated) return;
    const start = (): void => {
      // three returns the native context, though its types name three's wrapper class.
      const context = ThreeAudioContext.getContext() as unknown as AudioContext;
      context.resume().catch(() => undefined);
    };
    for (const gesture of GESTURES) {
      window.addEventListener(gesture, start, { capture: true, passive: true, once: true });
    }
    return () => {
      for (const gesture of GESTURES) {
        window.removeEventListener(gesture, start, { capture: true });
      }
    };
  }, [activated]);
  return activated ? <AudioSessionRig /> : null;
}

/**
 * Slot of Task 6 in the world canvas. Renders nothing at all until the asset pipeline has
 * delivered a sound (see `AVAILABLE_SOUNDS` in the manifest).
 */
export function AudioRig() {
  return HAS_SOUND ? <UnlockedAudio /> : null;
}
