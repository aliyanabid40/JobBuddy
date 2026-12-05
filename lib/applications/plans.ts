export const DAILY_APPLY_LIMITS = {
  free: 5,
  pro: 25,
  unlimited: 2_147_483_647,
} as const;

export type PlanId = keyof typeof DAILY_APPLY_LIMITS;

export interface SubscriptionPlan {
  id: PlanId;
  name: string;
  priceDisplay: string;
  amountCents: number;
  interval: "month";
  description: string;
  dailyLimit: number;
  dailyLimitLabel: string;
  features: readonly string[];
  highlighted?: boolean;
}

export const SUBSCRIPTION_PLANS: Record<PlanId, SubscriptionPlan> = {
  free: {
    id: "free",
    name: "Free",
    priceDisplay: "$0",
    amountCents: 0,
    interval: "month",
    description: "Everything you need to test the AI apply agent and start applying.",
    dailyLimit: DAILY_APPLY_LIMITS.free,
    dailyLimitLabel: `${DAILY_APPLY_LIMITS.free} AI applies / day`,
    features: [
      `Max ${DAILY_APPLY_LIMITS.free} AI job applies per day`,
      "AI job matching across Greenhouse, Lever, Workable & Wellfound",
      "Resume parsing & ATS score check",
      "Saved answers & real-time application timeline",
    ],
  },
  pro: {
    id: "pro",
    name: "Pro",
    priceDisplay: "$9.99",
    amountCents: 999,
    interval: "month",
    description: "Built for active job seekers applying consistently every day.",
    dailyLimit: DAILY_APPLY_LIMITS.pro,
    dailyLimitLabel: `${DAILY_APPLY_LIMITS.pro} AI applies / day`,
    highlighted: true,
    features: [
      `Max ${DAILY_APPLY_LIMITS.pro} AI job applies per day`,
      "5x daily AI application capacity vs Free",
      "Priority automation queue & interview prep",
      "Manage billing & cancel anytime",
    ],
  },
  unlimited: {
    id: "unlimited",
    name: "Unlimited",
    priceDisplay: "$49.99",
    amountCents: 4999,
    interval: "month",
    description: "Maximum throughput for high-volume campaigns without daily caps.",
    dailyLimit: DAILY_APPLY_LIMITS.unlimited,
    dailyLimitLabel: "Unlimited AI applies / day",
    features: [
      "Unlimited AI job applies per day",
      "Full automation across all supported boards",
      "Priority support",
      "Manage billing & cancel anytime",
    ],
  },
};

export function getPlanId(value: string | null | undefined): PlanId {
  return value && value in DAILY_APPLY_LIMITS ? (value as PlanId) : "free";
}

export function isUnlimitedPlan(planId: PlanId): boolean {
  return planId === "unlimited";
}

export function getDailyLimitUpgradeMessage(planId: PlanId): string {
  if (planId === "free") {
    return `You've used all ${DAILY_APPLY_LIMITS.free} AI job applies for today on the Free plan. Upgrade to Pro (${DAILY_APPLY_LIMITS.pro}/day) or Unlimited to keep applying.`;
  }
  if (planId === "pro") {
    return `You've used all ${DAILY_APPLY_LIMITS.pro} AI job applies for today on the Pro plan. Upgrade to Unlimited for uncapped daily applies.`;
  }
  return "Daily application limit reached.";
}
