/**
 * A Web Audio context in memory for the tests of the audio engine: it records the graph, the
 * gain automation, and which sources started and stopped, and lets a test end a source.
 */

export class FakeParam {
  value: number;
  /** The value the last ramp or target heads for. */
  target: number;
  /** When the last ramp ends. */
  rampEnd: number | undefined;

  constructor(value: number) {
    this.value = value;
    this.target = value;
  }

  setValueAtTime(value: number): this {
    this.value = value;
    return this;
  }

  linearRampToValueAtTime(value: number, endTime: number): this {
    this.target = value;
    this.rampEnd = endTime;
    return this;
  }

  setTargetAtTime(value: number): this {
    this.target = value;
    return this;
  }

  cancelScheduledValues(): this {
    return this;
  }
}

export class FakeNode {
  readonly outputs = new Set<FakeNode>();

  connect(node: FakeNode): FakeNode {
    this.outputs.add(node);
    return node;
  }

  disconnect(): void {
    this.outputs.clear();
  }
}

export class FakeGain extends FakeNode {
  readonly gain: FakeParam;

  constructor(value = 1) {
    super();
    this.gain = new FakeParam(value);
  }
}

export interface FakeBuffer {
  readonly path: string;
  readonly duration: number;
}

export class FakeSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  readonly playbackRate = new FakeParam(1);
  startedAt: number | undefined;
  offset: number | undefined;
  stoppedAt: number | undefined;
  onended: (() => void) | null = null;

  start(when = 0, offset = 0): void {
    this.startedAt = when;
    this.offset = offset;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }

  /** Ends the source, as the audio thread does at its stop time. */
  end(): void {
    this.onended?.();
  }
}

/** A panner: where a positional sound is, and how it fades with distance. */
export class FakePanner extends FakeNode {
  panningModel = 'equalpower';
  distanceModel = 'inverse';
  refDistance = 1;
  maxDistance = 10_000;
  rolloffFactor = 1;
  readonly positionX = new FakeParam(0);
  readonly positionY = new FakeParam(0);
  readonly positionZ = new FakeParam(0);
  readonly orientationX = new FakeParam(1);
  readonly orientationY = new FakeParam(0);
  readonly orientationZ = new FakeParam(0);
}

/** The ears of a context, with the automation parameters of current browsers. */
export class FakeListener {
  readonly positionX = new FakeParam(0);
  readonly positionY = new FakeParam(0);
  readonly positionZ = new FakeParam(0);
  readonly forwardX = new FakeParam(0);
  readonly forwardY = new FakeParam(0);
  readonly forwardZ = new FakeParam(-1);
  readonly upX = new FakeParam(0);
  readonly upY = new FakeParam(1);
  readonly upZ = new FakeParam(0);
}

export class FakeContext {
  currentTime = 0;
  readonly destination = new FakeNode();
  readonly listener = new FakeListener();
  readonly gains: FakeGain[] = [];
  readonly sources: FakeSource[] = [];
  readonly panners: FakePanner[] = [];

  createPanner(): FakePanner {
    const panner = new FakePanner();
    this.panners.push(panner);
    return panner;
  }

  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }

  createBufferSource(): FakeSource {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }

  /** The sources that play a file and were not stopped. */
  playing(): FakeSource[] {
    return this.sources.filter(
      (source) => source.startedAt !== undefined && source.stoppedAt === undefined,
    );
  }
}

/** Lets pending promises (loads, decodes) settle. */
export function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
