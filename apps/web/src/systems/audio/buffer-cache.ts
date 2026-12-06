/**
 * The decoded sound files of the visit, each fetched and decoded once, on first use.
 *
 * Decoded audio is large (a stereo second at 48 kHz is 384 KB of samples, so all 502 shipped
 * files decoded would hold about 500 MB), so the cache keeps at most `capBytes` of decoded
 * samples and lets the files used least recently go first. A sound that plays keeps its own
 * buffer through its source node, so letting a file go never cuts a sound; the next use fetches
 * it again (from the browser's HTTP cache) and decodes it. Files still loading, and files that
 * failed (kept so they are not asked again this visit), hold no samples and never go.
 */

/** Decoded samples the cache may hold, bytes: well over a busy scene's working set. */
export const DECODED_AUDIO_CAP_BYTES = 160 * 1024 * 1024;

/** The bytes of samples a decoded buffer holds (32-bit floats per channel and frame). */
export function decodedBytes(buffer: AudioBuffer): number {
  const frames = Number.isFinite(buffer.length) ? buffer.length : 0;
  const channels = Number.isFinite(buffer.numberOfChannels) ? buffer.numberOfChannels : 1;
  return frames * channels * Float32Array.BYTES_PER_ELEMENT;
}

interface Entry {
  readonly buffer: Promise<AudioBuffer | undefined>;
  bytes: number;
}

export class BufferCache {
  private readonly entries = new Map<string, Entry>();
  private held = 0;
  private readonly load: (path: string) => Promise<AudioBuffer>;
  private readonly capBytes: number;

  constructor(load: (path: string) => Promise<AudioBuffer>, capBytes = DECODED_AUDIO_CAP_BYTES) {
    this.load = load;
    this.capBytes = capBytes;
  }

  /** The decoded file at `path`, loaded on first use; undefined when it failed to load. */
  get(path: string): Promise<AudioBuffer | undefined> {
    const known = this.entries.get(path);
    if (known !== undefined) {
      // Most recently used last: the map's order is the order files go in.
      this.entries.delete(path);
      this.entries.set(path, known);
      return known.buffer;
    }
    const entry: Entry = {
      bytes: 0,
      buffer: this.load(path).then(
        (buffer) => {
          if (this.entries.get(path) === entry) {
            entry.bytes = decodedBytes(buffer);
            this.held += entry.bytes;
            this.trim(path);
          }
          return buffer;
        },
        () => undefined,
      ),
    };
    this.entries.set(path, entry);
    return entry.buffer;
  }

  /** Decoded bytes held now. */
  get bytes(): number {
    return this.held;
  }

  /** Paths known now (loaded, loading, or failed), least recently used first. */
  paths(): readonly string[] {
    return [...this.entries.keys()];
  }

  /** Lets the least recently used decoded files go until the cache fits, never `keep`. */
  private trim(keep: string): void {
    for (const [path, entry] of this.entries) {
      if (this.held <= this.capBytes) return;
      if (path === keep || entry.bytes === 0) continue;
      this.entries.delete(path);
      this.held -= entry.bytes;
    }
  }
}
