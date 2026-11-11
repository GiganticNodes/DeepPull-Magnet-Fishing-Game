import { useEffect, useImperativeHandle, useMemo, type Ref } from 'react';
import { PositionalAudio, type AudioListener } from 'three';

import { soundSlotOf, type SoundSlotId } from '../../assets/manifest.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import type { AudioEngine } from './engine.ts';
import { isAudible } from './mixing.ts';

/** What a positional sound needs from the running audio. */
export interface AudioSession {
  readonly listener: AudioListener;
  readonly engine: AudioEngine;
}

export interface WorldSoundProps {
  readonly session: AudioSession;
  /** A looping slot of the manifest: an engine, the waterfall. */
  readonly slot: SoundSlotId;
  /** Up to this distance in meters the sound plays at full volume. */
  readonly refDistance?: number;
  /** Beyond this distance in meters it fades no further. */
  readonly maxDistance?: number;
  /** The three object, for a host that changes its pitch in its frame loop. */
  readonly ref?: Ref<PositionalAudio>;
}

/**
 * A looping sound at a place in the world (PRD 16.1: `PositionalAudio`), at the position of
 * its parent object. Its volume follows its channel: it connects to the channel's gain instead
 * of the listener, so the settings sliders apply. A missing file or a muted channel keeps it
 * silent without loading anything.
 */
export function WorldSound({
  session,
  slot,
  refDistance = 8,
  maxDistance = 400,
  ref,
}: WorldSoundProps) {
  const { channel } = soundSlotOf(slot);
  const audible = useSettingsStore((state) => isAudible(state.volume[channel]));

  const sound = useMemo(() => {
    const positional = new PositionalAudio(session.listener);
    positional.gain.disconnect();
    positional.gain.connect(session.engine.output(channel));
    positional.setDistanceModel('inverse');
    positional.setLoop(true);
    return positional;
  }, [session, channel]);

  useEffect(() => {
    sound.setRefDistance(refDistance);
    sound.setMaxDistance(maxDistance);
  }, [sound, refDistance, maxDistance]);

  useImperativeHandle(ref, () => sound, [sound]);

  useEffect(() => {
    if (!audible) return;
    let cancelled = false;
    void session.engine.bufferOf(slot).then((buffer) => {
      if (cancelled || buffer === undefined) return;
      sound.setBuffer(buffer);
      sound.play();
    });
    return () => {
      cancelled = true;
      if (sound.isPlaying) sound.stop();
    };
  }, [session, slot, sound, audible]);

  useEffect(
    () => () => {
      sound.gain.disconnect();
    },
    [sound],
  );

  return <primitive object={sound} />;
}
