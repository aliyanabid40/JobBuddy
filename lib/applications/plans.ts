export const DAILY_APPLY_LIMITS = {
  free: 10,
  pro: 25,
  unlimited: 2_147_483_647,
} as const;

export type PlanId = keyof typeof DAILY_APPLY_LIMITS;

export interface SubscriptionPlan {
  id: PlanId;
  name: string;
  priceDisplay: string;
  interval: string;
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
    interval: "month",
    description: "Everything you need to test the AI apply agent and start applying.",
    dailyLimit: DAILY_APPLY_LIMITS.free,
    dailyLimitLabel: `${DAILY_APPLY_LIMITS.free} AI applies / day`,
    features: [
      "AI job matching across Greenhouse, Lever, Workable & Wellfound",
      "Resume parsing & ATS score check",
      "Saved answers & pause-for-input safety",
      "Real-time application timeline & status",
    ],
  },
  pro: {
    id: "pro",
    name: "Pro",
    priceDisplay: "$19",
    interval: "month",
    description: "Built for active job seekers applying consistently every day.",
    dailyLimit: DAILY_APPLY_LIMITS.pro,
    dailyLimitLabel: `${DAILY_APPLY_LIMITS.pro} AI applies / day`,
    highlighted: true,
    features: [
      "Everything in Free",
      "2.5x daily AI application capacity",
      "Priority automation queue",
      "Interview prep & tailored cover answers",
    ],
  },
  unlimited: {
    id: "unlimited",
    name: "Unlimited",
    priceDisplay: "$49",
    interval: "month",
    description: "Maximum throughput for high-volume campaigns without daily caps.",
    dailyLimit: DAILY_APPLY_LIMITS.unlimited,
    dailyLimitLabel: "Unlimited AI applies / day",
    features: [
      "Everything in Pro",
      "No daily AI application limit",
      "Full automation across all supported boards",
      "Priority support",
    ],
  },
};

export function getPlanId(value: string | undefined): PlanId {
  return value && value in DAILY_APPLY_LIMITS ? (value as PlanId) : "free";
}
