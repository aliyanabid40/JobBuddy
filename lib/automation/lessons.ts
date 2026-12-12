/**
 * @file lib/automation/lessons.ts
 * Layer 2 — Continuous Improvement (pure core).
 *
 * The agent remembers HOW it fixed a form error and reuses that fix next time.
 * A form error is reduced to a stable SIGNATURE (platform + field shape + error
 * kind); the fix that made the field verify is a RECIPE stored against that
 * signature. On a later run the learned recipe is tried FIRST, so the agent
 * "fixes itself" instead of rediscovering the same fix.
 *
 * Pure module: no I/O and no DOM. Signature computation, the built-in recipe
 * ladders, and value transforms live here so they are unit-testable without a
 * browser or a database. Only strategy descriptors are modelled — never
 * personal data.
 */

import { DIAL_COUNTRIES, normalizePhone } from "./phone.ts";

/** Kind used when a typed value simply did not read back (no inline error). */
export const UNVERIFIED_KIND = "unverified";

export interface ErrorSignatureInput {
  platform?: string | null;
  fieldType?: string | null;
  category?: string | null;
  errorKind?: string | null;
}

function normPart(value: string | null | undefined, fallback: string): string {
  const v = (value ?? "").trim().toLowerCase();
  return v || fallback;
}

/** Stable identity of a form error: platform + field shape + error kind. */
export function computeErrorSignature(input: ErrorSignatureInput): string {
  return [
    normPart(input.platform, "*"),
    normPart(input.fieldType, "*"),
    normPart(input.category, "*"),
    normPart(input.errorKind, UNVERIFIED_KIND),
  ].join("|");
}

/**
 * A recovery action the agent can apply to a rejected field. Recipes are
 * platform-independent strategy descriptors; the signature is what ties them to
 * a concrete form + error.
 */
export type RecoveryRecipe =
  | { kind: "phone_e164" }
  | { kind: "phone_country"; iso2: string }
  | { kind: "trim" }
  | { kind: "strip_spaces" }
  | { kind: "digits_only" }
  | { kind: "lowercase" }
  | { kind: "truncate"; maxLength: number };

/** A learned signature -> recipe pair with its running outcome counters. */
export interface LearnedRecipe {
  signature: string;
  recipe: RecoveryRecipe;
  successCount: number;
  failureCount: number;
}

export function isPhoneField(fieldType?: string | null, category?: string | null): boolean {
  return fieldType === "tel" || category === "phone";
}

/** Extract an explicit max length from an inline error message, if stated. */
export function parseMaxLength(message?: string | null): number | null {
  if (!message) return null;
  const m = message.toLowerCase();
  const near = /(?:max|maximum|limit|at most|no more than|up to)[^\d]{0,12}(\d{1,4})/.exec(m);
  const trailing = /(\d{1,4})[^\d]{0,12}(?:characters|chars|digits|letters)/.exec(m);
  const found = near?.[1] ?? trailing?.[1];
  if (!found) return null;
  const n = Number.parseInt(found, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Key a recipe for de-duplication inside a plan. */
export function recipeKey(recipe: RecoveryRecipe): string {
  switch (recipe.kind) {
    case "phone_country":
      return `phone_country:${recipe.iso2.toUpperCase()}`;
    case "truncate":
      return `truncate:${recipe.maxLength}`;
    default:
      return recipe.kind;
  }
}

function dedupeRecipes(list: RecoveryRecipe[]): RecoveryRecipe[] {
  const seen = new Set<string>();
  const out: RecoveryRecipe[] = [];
  for (const recipe of list) {
    const key = recipeKey(recipe);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(recipe);
  }
  return out;
}

/**
 * Recipes that make sense for a given error kind + field shape, WITHOUT any
 * prior learning. This is the agent's first-principles ladder.
 */
export function builtinRecipes(
  input: ErrorSignatureInput & { message?: string | null }
): RecoveryRecipe[] {
  const kind = (input.errorKind ?? "").toLowerCase();
  const recipes: RecoveryRecipe[] = [];

  if (isPhoneField(input.fieldType, input.category)) {
    recipes.push({ kind: "phone_e164" });
  }
  if (kind === "too_long") {
    recipes.push({ kind: "truncate", maxLength: parseMaxLength(input.message) ?? 120 });
  }
  if (input.fieldType === "email" || input.category === "email") {
    recipes.push({ kind: "lowercase" });
  }
  if (input.fieldType === "number") {
    recipes.push({ kind: "digits_only" });
  }
  if (kind === "invalid_format" || kind === "invalid_value" || kind === "unknown") {
    recipes.push({ kind: "strip_spaces" });
  }
  recipes.push({ kind: "trim" });
  return dedupeRecipes(recipes);
}

/**
 * Ordered recovery plan for a signature. A LEARNED recipe always leads so the
 * agent retries the fix that worked before; the built-in ladder follows as a
 * fallback and as the source for the very first run.
 */
export function recoveryPlan(
  input: ErrorSignatureInput & { message?: string | null; learnedRecipe?: RecoveryRecipe | null }
): RecoveryRecipe[] {
  const builtin = builtinRecipes(input);
  const plan = input.learnedRecipe ? [input.learnedRecipe, ...builtin] : builtin;
  return dedupeRecipes(plan);
}

/** True when a candidate recipe outranks the current one for a signature. */
export function isBetterRecipe(candidate: LearnedRecipe, current: LearnedRecipe): boolean {
  const candidateScore = candidate.successCount - candidate.failureCount;
  const currentScore = current.successCount - current.failureCount;
  if (candidateScore !== currentScore) return candidateScore > currentScore;
  return candidate.successCount > current.successCount;
}

/** Human-readable description of a recipe, for step logs. */
export function describeRecipe(recipe: RecoveryRecipe): string {
  switch (recipe.kind) {
    case "phone_e164":
      return "normalise the phone to E.164";
    case "phone_country":
      return `prefix the phone with the ${recipe.iso2.toUpperCase()} dial code`;
    case "trim":
      return "trim surrounding whitespace";
    case "strip_spaces":
      return "remove internal whitespace";
    case "digits_only":
      return "keep digits only";
    case "lowercase":
      return "lower-case the value";
    case "truncate":
      return `truncate to ${recipe.maxLength} characters`;
  }
}

export interface RecipeContext {
  location?: string | null;
}

/**
 * Apply a recipe to the intended value. Returns the NEW value to type, or
 * `null` when the recipe does not apply / would not change anything (so the
 * caller skips a pointless re-type).
 */
export function applyValueRecipe(
  value: string,
  recipe: RecoveryRecipe,
  ctx: RecipeContext = {}
): string | null {
  const v = value ?? "";
  switch (recipe.kind) {
    case "trim": {
      const out = v.trim();
      return out !== v && out.length > 0 ? out : null;
    }
    case "strip_spaces": {
      const out = v.replace(/\s+/g, "");
      return out !== v && out.length > 0 ? out : null;
    }
    case "lowercase": {
      const out = v.toLowerCase();
      return out !== v ? out : null;
    }
    case "digits_only": {
      const out = v.replace(/\D+/g, "");
      return out.length > 0 && out !== v ? out : null;
    }
    case "truncate": {
      const out = v.slice(0, recipe.maxLength);
      return out !== v && out.length > 0 ? out : null;
    }
    case "phone_e164": {
      const normalized = normalizePhone(v, { location: ctx.location ?? null });
      return normalized.e164 && normalized.e164 !== v ? normalized.e164 : null;
    }
    case "phone_country": {
      const country = DIAL_COUNTRIES.find(
        (c) => c.iso2.toUpperCase() === recipe.iso2.toUpperCase()
      );
      if (!country) return null;
      const national = v.replace(/\D+/g, "").replace(/^0+/, "");
      if (!national) return null;
      const out = `+${country.dial}${national}`;
      return out !== v ? out : null;
    }
  }
}
