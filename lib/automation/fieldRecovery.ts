/**
 * @file lib/automation/fieldRecovery.ts
 * Layer 2 — apply a recovery recipe to a field the site rejected.
 *
 * When the form shows an inline error on a field the agent filled (e.g. "the
 * phone number is too long", "enter a valid email"), this re-formats the intended
 * value and re-types it, verifying the read-back. The recipe ORDER comes from
 * lessons.recoveryPlan: a learned recipe (that worked on this signature before)
 * is tried first, then the built-in ladder.
 *
 * Browser-facing but DB-free: the caller supplies any learned recipe, so this
 * stays unit-testable with mock pages.
 */

import { groundedType, type ObservablePage } from "./browserLayer.ts";
import {
  applyValueRecipe,
  computeErrorSignature,
  recipeKey,
  recoveryPlan,
  type RecoveryRecipe,
} from "./lessons.ts";
import type { DetectedField } from "../automation-types.ts";

export interface FieldRecoveryInput {
  page: ObservablePage;
  field: Pick<DetectedField, "key" | "label" | "type" | "category" | "selector">;
  /** The value the agent originally tried to type. */
  value: string;
  errorKind: string;
  message?: string | null;
  platform?: string | null;
  /** Profile location, used to infer a phone country for E.164 transforms. */
  location?: string | null;
  learnedRecipe?: RecoveryRecipe | null;
}

export interface FieldRecoveryResult {
  success: boolean;
  signature: string;
  fieldKey: string;
  fieldType: string;
  category: string | null;
  errorKind: string;
  /** The recipe that verified, or null when none did. */
  recipe: RecoveryRecipe | null;
  newValue: string | null;
  readBackValue: string | null;
  /** Recipe keys attempted, in order, for diagnostics. */
  triedRecipes: string[];
  error?: string;
}

/**
 * Try the recovery plan for a rejected field until one recipe verifies.
 * Returns success with the winning recipe, or a failure carrying the tried list.
 */
export async function recoverField(
  input: FieldRecoveryInput
): Promise<FieldRecoveryResult> {
  const fieldType = input.field.type;
  const category = input.field.category ?? null;
  const signature = computeErrorSignature({
    platform: input.platform,
    fieldType,
    category,
    errorKind: input.errorKind,
  });

  const plan = recoveryPlan({
    platform: input.platform,
    fieldType,
    category,
    errorKind: input.errorKind,
    message: input.message,
    learnedRecipe: input.learnedRecipe,
  });

  const triedRecipes: string[] = [];
  for (const recipe of plan) {
    const newValue = applyValueRecipe(input.value, recipe, {
      location: input.location,
    });
    // A recipe that cannot change the value is a pointless re-type.
    if (newValue === null || newValue === input.value) continue;

    triedRecipes.push(recipeKey(recipe));
    const typed = await groundedType(
      input.page,
      { selector: input.field.selector, label: input.field.label, name: input.field.key },
      newValue,
      { matchDigits: fieldType === "tel" || category === "phone" }
    );

    if (typed.success) {
      return {
        success: true,
        signature,
        fieldKey: input.field.key,
        fieldType,
        category,
        errorKind: input.errorKind,
        recipe,
        newValue,
        readBackValue: typed.readBackValue ?? null,
        triedRecipes,
      };
    }
  }

  return {
    success: false,
    signature,
    fieldKey: input.field.key,
    fieldType,
    category,
    errorKind: input.errorKind,
    recipe: null,
    newValue: null,
    readBackValue: null,
    triedRecipes,
    error:
      triedRecipes.length > 0
        ? "No recovery recipe verified the re-typed value."
        : "No applicable recovery recipe for this error.",
  };
}
