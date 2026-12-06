/**
 * A small ElevenLabs HTTP client on Node's `fetch` (docs/runbooks/sfx-elevenlabs.md). Endpoints,
 * the `xi-api-key` header, and the request fields follow the official API reference
 * (elevenlabs.io/docs/api-reference: user/subscription, voices, sound-generation,
 * text-to-speech), read on 2026-12-06.
 *
 * The key never leaves this module except in the request header: errors are redacted, nothing
 * logs a header, and a 401 or a quota error stops the whole run.
 */

export const API_BASE = 'https://api.elevenlabs.io';

/** The output format asked for every file: MP3 at 44.1 kHz (CLAUDE.md section 10). */
export const OUTPUT_FORMAT = 'mp3_44100_128';

/** Replaces every occurrence of the secret in a text, so an error can be printed safely. */
export function redactSecret(text: string, secret: string | undefined): string {
  if (secret === undefined || secret.length < 4) return text;
  return text.split(secret).join('[redacted]');
}

/** An API failure. `fatal` stops the run (authentication, quota, a refused plan). */
export class ElevenLabsError extends Error {
  readonly status: number;
  readonly fatal: boolean;

  constructor(message: string, status: number, fatal: boolean) {
    super(message);
    this.name = 'ElevenLabsError';
    this.status = status;
    this.fatal = fatal;
  }
}

export interface RetryPolicy {
  /** Attempts in all, the first included. */
  readonly attempts: number;
  /** The wait before the second attempt; it doubles each time. */
  readonly baseDelayMs: number;
  /** The longest wait. */
  readonly maxDelayMs: number;
}

export const DEFAULT_RETRY: RetryPolicy = { attempts: 6, baseDelayMs: 2_000, maxDelayMs: 60_000 };

/** Whether a status is worth another attempt: rate limits and server errors. */
export function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

/** The wait before attempt `attempt` (1 based, the second attempt is 1). */
export function backoffDelay(
  attempt: number,
  policy: RetryPolicy,
  retryAfter?: string | null,
): number {
  const header = retryAfter === undefined || retryAfter === null ? NaN : Number(retryAfter);
  if (Number.isFinite(header) && header > 0) return Math.min(header * 1_000, policy.maxDelayMs);
  return Math.min(policy.baseDelayMs * 2 ** (attempt - 1), policy.maxDelayMs);
}

/** Statuses or error texts that no retry can fix. */
function isFatal(status: number, body: string): boolean {
  if (status === 401 || status === 403) return true;
  return /quota_exceeded|insufficient|payment_required|exceeds your quota/i.test(body);
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  readonly apiKey: string;
  readonly fetch?: FetchLike;
  readonly retry?: RetryPolicy;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Progress lines (never with the key). */
  readonly log?: (line: string) => void;
}

/** What a paid request returned. */
export interface AudioResult {
  readonly audio: Uint8Array;
  /** The credits the response header reports, when the API sends one. */
  readonly reportedCost: number | undefined;
  readonly requestId: string | undefined;
}

/** The fields of `GET /v1/user/subscription` the pipeline reads. */
export interface Subscription {
  readonly tier: string;
  readonly status: string;
  readonly character_count: number;
  readonly character_limit: number;
  readonly next_character_count_reset_unix?: number | null;
  /** Whether the workspace is entitled to overages (usage-based billing). */
  readonly can_extend_character_limit?: boolean;
  /** The overage cap in credits, `"unlimited"`, or 0 when usage-based billing is off. */
  readonly max_credit_limit_extension?: number | string;
}

/** One voice of `GET /v2/voices`. */
export interface Voice {
  readonly voice_id: string;
  readonly name: string;
  readonly category?: string;
  readonly labels?: Readonly<Record<string, string>>;
  readonly description?: string | null;
}

export interface SoundRequest {
  readonly text: string;
  readonly durationSeconds: number;
  readonly loop: boolean;
  readonly promptInfluence: number;
  readonly modelId: string;
}

export interface SpeechRequest {
  readonly voiceId: string;
  readonly text: string;
  readonly modelId: string;
  readonly stability: number;
  readonly similarityBoost: number;
  readonly style: number;
  readonly speed: number;
  readonly seed: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A header that some ElevenLabs responses carry with the credits the request used. */
function reportedCost(headers: Headers): number | undefined {
  for (const name of ['character-cost', 'x-character-count']) {
    const value = headers.get(name);
    if (value !== null && Number.isFinite(Number(value))) return Number(value);
  }
  return undefined;
}

export class ElevenLabsClient {
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  private readonly retry: RetryPolicy;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (line: string) => void;

  constructor(options: ClientOptions) {
    if (options.apiKey.trim() === '') {
      throw new ElevenLabsError('ELEVENLABS_API_KEY is not set in the root .env', 0, true);
    }
    this.apiKey = options.apiKey.trim();
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.retry = options.retry ?? DEFAULT_RETRY;
    this.sleep = options.sleep ?? defaultSleep;
    this.log = options.log ?? (() => undefined);
  }

  /** Sends one request with retries on 429 and 5xx; the error text is redacted. */
  private async request(pathAndQuery: string, init: RequestInit, label: string): Promise<Response> {
    const url = `${API_BASE}${pathAndQuery}`;
    for (let attempt = 1; ; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          ...init,
          headers: { ...(init.headers as Record<string, string>), 'xi-api-key': this.apiKey },
        });
      } catch (error) {
        const message = redactSecret(
          error instanceof Error ? error.message : String(error),
          this.apiKey,
        );
        if (attempt >= this.retry.attempts) {
          throw new ElevenLabsError(`${label}: network error: ${message}`, 0, false);
        }
        const wait = backoffDelay(attempt, this.retry);
        this.log(`${label}: network error, retry ${attempt} in ${Math.round(wait / 1000)} s`);
        await this.sleep(wait);
        continue;
      }
      if (response.ok) return response;
      const body = redactSecret(await response.text().catch(() => ''), this.apiKey).slice(0, 400);
      if (isRetryable(response.status) && attempt < this.retry.attempts) {
        const wait = backoffDelay(attempt, this.retry, response.headers.get('retry-after'));
        this.log(
          `${label}: HTTP ${response.status}, retry ${attempt} in ${Math.round(wait / 1000)} s`,
        );
        await this.sleep(wait);
        continue;
      }
      throw new ElevenLabsError(
        `${label}: HTTP ${response.status} ${body}`,
        response.status,
        isFatal(response.status, body),
      );
    }
  }

  async subscription(): Promise<Subscription> {
    const response = await this.request('/v1/user/subscription', { method: 'GET' }, 'subscription');
    return (await response.json()) as Subscription;
  }

  /** Every voice the account can use (premade and saved library voices), all pages. */
  async voices(): Promise<Voice[]> {
    const voices: Voice[] = [];
    let token: string | undefined;
    for (let page = 0; page < 50; page += 1) {
      const query = new URLSearchParams({ page_size: '100', include_total_count: 'false' });
      if (token !== undefined) query.set('next_page_token', token);
      const response = await this.request(
        `/v2/voices?${query.toString()}`,
        { method: 'GET' },
        'voices',
      );
      const data = (await response.json()) as {
        voices: Voice[];
        has_more?: boolean;
        next_page_token?: string | null;
      };
      voices.push(...data.voices);
      if (
        data.has_more !== true ||
        data.next_page_token === undefined ||
        data.next_page_token === null
      ) {
        break;
      }
      token = data.next_page_token;
    }
    return voices;
  }

  private async audio(pathAndQuery: string, body: unknown, label: string): Promise<AudioResult> {
    const response = await this.request(
      pathAndQuery,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify(body),
      },
      label,
    );
    const audio = new Uint8Array(await response.arrayBuffer());
    if (audio.byteLength < 256) {
      throw new ElevenLabsError(`${label}: the response holds no audio`, response.status, false);
    }
    return {
      audio,
      reportedCost: reportedCost(response.headers),
      requestId: response.headers.get('request-id') ?? undefined,
    };
  }

  /** `POST /v1/sound-generation` (Sound Effects). */
  soundEffect(request: SoundRequest, label: string): Promise<AudioResult> {
    return this.audio(
      `/v1/sound-generation?output_format=${OUTPUT_FORMAT}`,
      {
        text: request.text,
        duration_seconds: request.durationSeconds,
        loop: request.loop,
        prompt_influence: request.promptInfluence,
        model_id: request.modelId,
      },
      label,
    );
  }

  /** `POST /v1/text-to-speech/{voice_id}` (text to speech). */
  speech(request: SpeechRequest, label: string): Promise<AudioResult> {
    return this.audio(
      `/v1/text-to-speech/${encodeURIComponent(request.voiceId)}?output_format=${OUTPUT_FORMAT}`,
      {
        text: request.text,
        model_id: request.modelId,
        seed: request.seed,
        voice_settings: {
          stability: request.stability,
          similarity_boost: request.similarityBoost,
          style: request.style,
          speed: request.speed,
          use_speaker_boost: true,
        },
      },
      label,
    );
  }
}
