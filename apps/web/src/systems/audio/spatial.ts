/**
 * Positional sound on the Web Audio API (PRD 16.1), engine free: the listener and the
 * positional voices that three's `AudioListener` and `PositionalAudio` were, with the same audio
 * graph and the same automation, so the world sounds as it did under three (ADR 0010). The world
 * canvas moves them in its frame loop; this module never reads the scene, so it is tested with
 * the fake context of `fake-audio.ts`.
 *
 * The graph: buffer source, then the voice's panner (HRTF), then the voice's gain, then the
 * listener's input gain, then the speakers. A voice may move its gain to another node (a volume
 * channel of the audio engine) instead of the listener.
 */

/** A point or a direction in world space, in meters. A PlayCanvas `Vec3` is one. */
export interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** The automation parameters of the listener in current browsers. */
interface ListenerParams {
  readonly positionX: AudioParam;
  readonly positionY: AudioParam;
  readonly positionZ: AudioParam;
  readonly forwardX: AudioParam;
  readonly forwardY: AudioParam;
  readonly forwardZ: AudioParam;
  readonly upX: AudioParam;
  readonly upY: AudioParam;
  readonly upZ: AudioParam;
}

/** The setters of browsers without listener parameters (Firefox). */
interface LegacyListener {
  setPosition(x: number, y: number, z: number): void;
  setOrientation(x: number, y: number, z: number, upX: number, upY: number, upZ: number): void;
}

/** The automation parameters of a panner in current browsers. */
interface PannerParams {
  readonly positionX: AudioParam;
  readonly positionY: AudioParam;
  readonly positionZ: AudioParam;
  readonly orientationX: AudioParam;
  readonly orientationY: AudioParam;
  readonly orientationZ: AudioParam;
}

/** The setters of browsers without panner parameters. */
interface LegacyPanner {
  setPosition(x: number, y: number, z: number): void;
  setOrientation(x: number, y: number, z: number): void;
}

/** The listener's parameters, or undefined where the browser only has the old setters. */
function listenerParams(listener: AudioListener): ListenerParams | undefined {
  const params = listener as unknown as Partial<ListenerParams>;
  return params.positionX === undefined ? undefined : listener;
}

/** The panner's parameters, or undefined where the browser only has the old setters. */
function pannerParams(panner: PannerNode): PannerParams | undefined {
  const params = panner as unknown as Partial<PannerParams>;
  return params.positionX === undefined ? undefined : panner;
}

/**
 * The ears of the world: three's `AudioListener`. Its input gain leads to the speakers; every
 * sound ends there. The world canvas places it at the camera that renders, every frame, while a
 * positional sound plays.
 */
export class SpatialListener {
  readonly context: BaseAudioContext;
  /** Where every sound ends before the speakers (three's `getInput()`). */
  readonly input: GainNode;
  /**
   * Seconds since the listener was placed before. Moves are ramped over this time, as three
   * did, so a pose glides from one frame to the next instead of jumping.
   */
  timeDelta = 0;

  constructor(context: BaseAudioContext) {
    this.context = context;
    this.input = context.createGain();
    this.input.connect(context.destination);
  }

  /**
   * Moves the ears to `position`, facing `forward` with `up` as the top of the head (both unit
   * vectors, orthogonal: the camera's -Z and +Y).
   *
   * @param timeDelta Seconds since the last placement.
   */
  place(position: Point3, forward: Point3, up: Point3, timeDelta: number): void {
    this.timeDelta = timeDelta;
    const { listener } = this.context;
    const params = listenerParams(listener);
    if (params === undefined) {
      const legacy = listener as unknown as LegacyListener;
      legacy.setPosition(position.x, position.y, position.z);
      legacy.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
      return;
    }
    const endTime = this.context.currentTime + timeDelta;
    params.positionX.linearRampToValueAtTime(position.x, endTime);
    params.positionY.linearRampToValueAtTime(position.y, endTime);
    params.positionZ.linearRampToValueAtTime(position.z, endTime);
    params.forwardX.linearRampToValueAtTime(forward.x, endTime);
    params.forwardY.linearRampToValueAtTime(forward.y, endTime);
    params.forwardZ.linearRampToValueAtTime(forward.z, endTime);
    params.upX.linearRampToValueAtTime(up.x, endTime);
    params.upY.linearRampToValueAtTime(up.y, endTime);
    params.upZ.linearRampToValueAtTime(up.z, endTime);
  }

  /** Takes the listener off the speakers. */
  dispose(): void {
    this.input.disconnect();
  }
}

/**
 * One positional sound: three's `PositionalAudio`, limited to what the world uses (a looping
 * buffer with a pitch). It plays through an HRTF panner into its own gain, which starts on the
 * listener's input.
 */
export class PositionalVoice {
  readonly listener: SpatialListener;
  readonly context: BaseAudioContext;
  /** The voice's own gain, after the panner. */
  readonly gain: GainNode;
  readonly panner: PannerNode;
  /** True from `play` until `stop` or the end of the buffer. */
  isPlaying = false;

  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private loop = false;
  private playbackRate = 1;

  constructor(listener: SpatialListener) {
    this.listener = listener;
    this.context = listener.context;
    this.gain = this.context.createGain();
    this.gain.connect(listener.input);
    this.panner = this.context.createPanner();
    this.panner.panningModel = 'HRTF';
    this.panner.connect(this.gain);
  }

  setRefDistance(value: number): this {
    this.panner.refDistance = value;
    return this;
  }

  setMaxDistance(value: number): this {
    this.panner.maxDistance = value;
    return this;
  }

  setDistanceModel(value: DistanceModelType): this {
    this.panner.distanceModel = value;
    return this;
  }

  setLoop(value: boolean): this {
    this.loop = value;
    if (this.isPlaying && this.source !== null) this.source.loop = value;
    return this;
  }

  setBuffer(buffer: AudioBuffer): this {
    this.buffer = buffer;
    return this;
  }

  /** Starts the buffer now from its beginning. Does nothing while it plays already. */
  play(): this {
    if (this.isPlaying || this.buffer === null) return this;
    const startedAt = this.context.currentTime;
    const source = this.context.createBufferSource();
    source.buffer = this.buffer;
    source.loop = this.loop;
    source.loopStart = 0;
    source.loopEnd = 0;
    source.onended = () => {
      this.isPlaying = false;
    };
    source.start(startedAt, 0);
    this.isPlaying = true;
    this.source = source;
    this.setPlaybackRate(this.playbackRate);
    source.connect(this.panner);
    return this;
  }

  stop(): this {
    if (this.source !== null) {
      this.source.stop(this.context.currentTime);
      this.source.onended = null;
    }
    this.isPlaying = false;
    return this;
  }

  /** The pitch: 1 plays the file as recorded. A playing source glides there in about 10 ms. */
  setPlaybackRate(value: number): this {
    this.playbackRate = value;
    if (this.isPlaying && this.source !== null) {
      this.source.playbackRate.setTargetAtTime(value, this.context.currentTime, 0.01);
    }
    return this;
  }

  getPlaybackRate(): number {
    return this.playbackRate;
  }

  /**
   * Moves the voice to `position`, facing `orientation` (a unit vector: the +Z axis of the
   * object it sits on). A voice that is not playing keeps its last pose, as in three.
   */
  place(position: Point3, orientation: Point3): void {
    if (!this.isPlaying) return;
    const { panner } = this;
    const params = pannerParams(panner);
    if (params === undefined) {
      const legacy = panner as unknown as LegacyPanner;
      legacy.setPosition(position.x, position.y, position.z);
      legacy.setOrientation(orientation.x, orientation.y, orientation.z);
      return;
    }
    const endTime = this.context.currentTime + this.listener.timeDelta;
    params.positionX.linearRampToValueAtTime(position.x, endTime);
    params.positionY.linearRampToValueAtTime(position.y, endTime);
    params.positionZ.linearRampToValueAtTime(position.z, endTime);
    params.orientationX.linearRampToValueAtTime(orientation.x, endTime);
    params.orientationY.linearRampToValueAtTime(orientation.y, endTime);
    params.orientationZ.linearRampToValueAtTime(orientation.z, endTime);
  }
}

/** The Web Audio constructors of the page, the prefixed one of older Safari included. */
interface AudioScope {
  readonly AudioContext?: typeof AudioContext;
  readonly webkitAudioContext?: typeof AudioContext;
}

let shared: AudioContext | undefined;

/**
 * The one audio context of the page, created on first use (three's `AudioContext.getContext()`).
 * Call it first inside a gesture handler, which Safari requires for a context to start.
 */
export function sharedAudioContext(): AudioContext {
  if (shared === undefined) {
    const scope = window as unknown as AudioScope;
    const Native = scope.AudioContext ?? scope.webkitAudioContext;
    if (Native === undefined) throw new Error('This browser has no Web Audio API.');
    shared = new Native();
  }
  return shared;
}
