export const DAILY_APPLY_LIMITS = {
  free: 10,
  pro: 25,
  unlimited: 2_147_483_647,
} as const;

export type PlanId = keyof typeof DAILY_APPLY_LIMITS;

export function getPlanId(value: string | undefined): PlanId {
  return value && value in DAILY_APPLY_LIMITS ? (value as PlanId) : "free";
}
