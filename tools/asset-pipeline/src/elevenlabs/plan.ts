import type { Subscription } from './api.ts';

/**
 * The plan check that runs before any paid request (docs/runbooks/sfx-elevenlabs.md section 4).
 *
 * Commercial use: the ElevenLabs pricing page (elevenlabs.io/pricing, read 2026-12-06) lists a
 * "Commercial License" on Starter, and every plan above it (Creator, Pro, Scale, Business,
 * Enterprise) includes "Everything in" the plan below; the Free plan requires attribution and is
 * non-commercial, and pay as you go (`payg`) keeps the free tier. Tiers are matched by name (the
 * API reference gives no enum for `tier`; `next_tier` lists `free`, `starter`, `go`, `creator`,
 * `pro`, `growing_business`, `scale_2024_08_10`, `grant_*`, `trial`, `enterprise`), so an
 * unknown tier name (`go`, `grant`, `trial`, `payg`) counts as not commercial until a person
 * checks its terms.
 *
 * Fields (API reference of `GET /v1/user/subscription`, read 2026-12-06): `character_count` and
 * `character_limit` are the credits used and allowed in the current period,
 * `next_character_count_reset_unix` the next reset, and `max_credit_limit_extension` the overage
 * the workspace allows (`0`: usage-based billing off, `"unlimited"`: no cap). A personal API key
 * can carry its own credit limit (set on the dashboard), but no endpoint reads it back for such a
 * key, so the run also stops on the API's quota error.
 */
const COMMERCIAL_TIERS = [
  'starter',
  'creator',
  'pro',
  'scale',
  'growing_business',
  'business',
  'enterprise',
] as const;

/** Subscription states of a paying account (the others: `free`, `free_disabled`, `incomplete`). */
const PAID_STATUSES = ['active', 'trialing', 'past_due'] as const;

/** The credits a run always leaves on the account (and under a key's limit). */
export const CREDIT_MARGIN = 300;

/** Where a person raises the credit limit of an API key. */
export const KEY_LIMIT_HINT =
  'raise the key limit on the ElevenLabs dashboard: Developers, API Keys, edit the key, Credit limit';

export interface PlanCheck {
  readonly tier: string;
  readonly status: string;
  readonly used: number;
  readonly limit: number;
  readonly remaining: number;
  readonly commercial: boolean;
  readonly resetsAt: string | undefined;
  /** Whether the account may go over its credits (usage-based billing). */
  readonly usageBilling: boolean;
  /** The overage cap in credits, `unlimited`, or 0 when usage-based billing is off. */
  readonly overageCap: number | 'unlimited';
}

export function commercialTier(tier: string): boolean {
  const name = tier.toLowerCase();
  if (name.startsWith('free')) return false;
  return COMMERCIAL_TIERS.some((known) => name === known || name.startsWith(`${known}_`));
}

function overageOf(subscription: Subscription): number | 'unlimited' {
  const value = subscription.max_credit_limit_extension;
  if (value === 'unlimited') return 'unlimited';
  const credits = Number(value);
  return Number.isFinite(credits) && credits > 0 ? credits : 0;
}

export function readPlan(subscription: Subscription): PlanCheck {
  const used = Number.isFinite(subscription.character_count) ? subscription.character_count : 0;
  const limit = Number.isFinite(subscription.character_limit) ? subscription.character_limit : 0;
  const reset = subscription.next_character_count_reset_unix;
  const overageCap = overageOf(subscription);
  return {
    tier: subscription.tier,
    status: subscription.status,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    commercial:
      commercialTier(subscription.tier) &&
      (PAID_STATUSES as readonly string[]).includes(subscription.status),
    resetsAt:
      reset === undefined || reset === null ? undefined : new Date(reset * 1_000).toISOString(),
    usageBilling: overageCap !== 0 && subscription.can_extend_character_limit !== false,
    overageCap,
  };
}

/**
 * Why a run must not start, or undefined when it may. A batch larger than the balance still
 * starts: the jobs run in priority order and the run stops at `CREDIT_MARGIN` (`creditStop`).
 */
export function planRefusal(plan: PlanCheck, estimatedCredits: number): string | undefined {
  if (!plan.commercial) {
    return `the plan "${plan.tier}" (${plan.status}) does not license commercial use`;
  }
  if (estimatedCredits > 0 && plan.remaining <= CREDIT_MARGIN) {
    return `only ${plan.remaining} credits remain, within the ${CREDIT_MARGIN} credit margin`;
  }
  return undefined;
}

/** Whether the next request would eat into the margin: the run stops before sending it. */
export function creditStop(remaining: number, nextCost: number): boolean {
  return remaining - nextCost < CREDIT_MARGIN;
}

export function describePlan(plan: PlanCheck): string {
  return [
    `plan: ${plan.tier} (${plan.status})`,
    `credits: ${plan.used} used of ${plan.limit}, ${plan.remaining} remaining`,
    `commercial use: ${plan.commercial ? 'yes' : 'no'}`,
    plan.resetsAt === undefined ? '' : `resets: ${plan.resetsAt}`,
    `usage-based billing: ${plan.usageBilling ? `on (cap ${plan.overageCap})` : 'off'}`,
    'key credit limit: not readable through the API for a personal key',
  ]
    .filter((line) => line !== '')
    .join('\n');
}
