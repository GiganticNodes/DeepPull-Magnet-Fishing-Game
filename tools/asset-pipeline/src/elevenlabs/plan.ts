import type { Subscription } from './api.ts';

/**
 * The plan check that runs before any paid request (docs/runbooks/sfx-elevenlabs.md section 4).
 *
 * Commercial use: the ElevenLabs pricing page (elevenlabs.io/pricing, read 2026-12-06) licenses
 * commercial use from the Starter plan up; the Free plan requires attribution and is
 * non-commercial. Tiers are matched by name, so an unknown tier name counts as not commercial
 * until a person checks it.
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

export interface PlanCheck {
  readonly tier: string;
  readonly status: string;
  readonly used: number;
  readonly limit: number;
  readonly remaining: number;
  readonly commercial: boolean;
  readonly resetsAt: string | undefined;
}

export function commercialTier(tier: string): boolean {
  const name = tier.toLowerCase();
  if (name.startsWith('free')) return false;
  return COMMERCIAL_TIERS.some((known) => name === known || name.startsWith(`${known}_`));
}

export function readPlan(subscription: Subscription): PlanCheck {
  const used = Number.isFinite(subscription.character_count) ? subscription.character_count : 0;
  const limit = Number.isFinite(subscription.character_limit) ? subscription.character_limit : 0;
  const reset = subscription.next_character_count_reset_unix;
  return {
    tier: subscription.tier,
    status: subscription.status,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    commercial: commercialTier(subscription.tier) && subscription.status !== 'free',
    resetsAt: reset === undefined ? undefined : new Date(reset * 1_000).toISOString(),
  };
}

/** Why a run must not start, or undefined when it may. */
export function planRefusal(plan: PlanCheck, estimatedCredits: number): string | undefined {
  if (!plan.commercial) {
    return `the plan "${plan.tier}" (${plan.status}) does not license commercial use`;
  }
  if (estimatedCredits > plan.remaining) {
    return `the batch needs about ${estimatedCredits} credits but ${plan.remaining} remain`;
  }
  return undefined;
}

export function describePlan(plan: PlanCheck): string {
  return [
    `plan: ${plan.tier} (${plan.status})`,
    `credits: ${plan.used} used of ${plan.limit}, ${plan.remaining} remaining`,
    `commercial use: ${plan.commercial ? 'yes' : 'no'}`,
    plan.resetsAt === undefined ? '' : `resets: ${plan.resetsAt}`,
  ]
    .filter((line) => line !== '')
    .join('\n');
}
