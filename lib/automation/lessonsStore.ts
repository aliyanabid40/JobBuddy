/**
 * @file lib/automation/lessonsStore.ts
 * Layer 2 — durable store for learned recovery recipes
 * (public.apply_recovery_recipes).
 *
 * The pure logic (signatures, recipe ladders, value transforms) lives in
 * lessons.ts. This module is the only place allowed to read/write the database,
 * and it does so with the service-role client because the recipes are shared,
 * cross-user learning. Every call is best-effort at the call site: a store
 * failure must never break an application run.
 */

import "server-only";

import { createAdminClient } from "../supabase/admin.ts";
import { recipeKey, type LearnedRecipe, type RecoveryRecipe } from "./lessons.ts";

interface RecipeRow {
  signature: string;
  recipe: RecoveryRecipe;
  success_count: number | null;
  failure_count: number | null;
}

export interface RecordRecipeOutcomeInput {
  signature: string;
  platform: string;
  fieldType?: string | null;
  category?: string | null;
  errorKind?: string | null;
  recipe: RecoveryRecipe;
  success: boolean;
}

const RECIPE_COLUMNS = "signature, recipe, success_count, failure_count";

/** Load every learned recipe for a platform, keyed by error signature. */
export async function loadLearnedRecipes(
  platform: string
): Promise<Map<string, LearnedRecipe>> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("apply_recovery_recipes")
    .select(RECIPE_COLUMNS)
    .eq("platform", platform);

  if (error) {
    throw new Error(`Could not load learned recipes for ${platform}: ${error.message}`);
  }

  const recipes = new Map<string, LearnedRecipe>();
  for (const row of (data ?? []) as RecipeRow[]) {
    recipes.set(row.signature, {
      signature: row.signature,
      recipe: row.recipe,
      successCount: row.success_count ?? 0,
      failureCount: row.failure_count ?? 0,
    });
  }
  return recipes;
}

/**
 * Record whether a recipe fixed its signature. A success promotes the recipe to
 * the stored winner (resetting the counters when it replaces a different one);
 * a failure only penalises the recipe currently stored for that signature.
 */
export async function recordRecipeOutcome(
  input: RecordRecipeOutcomeInput
): Promise<void> {
  const supabase = createAdminClient();

  const { data: existing, error: lookupError } = await supabase
    .from("apply_recovery_recipes")
    .select(RECIPE_COLUMNS)
    .eq("signature", input.signature)
    .maybeSingle();

  if (lookupError) {
    throw new Error(
      `Could not read recipe ${input.signature}: ${lookupError.message}`
    );
  }

  const current = existing as RecipeRow | null;

  if (!input.success) {
    // Only the stored winner can be blamed; an unlearned loser is not recorded.
    if (!current || recipeKey(current.recipe) !== recipeKey(input.recipe)) return;
    const { error } = await supabase
      .from("apply_recovery_recipes")
      .update({ failure_count: (current.failure_count ?? 0) + 1 })
      .eq("signature", input.signature);
    if (error) {
      throw new Error(`Could not record recipe failure: ${error.message}`);
    }
    return;
  }

  const sameRecipe = current ? recipeKey(current.recipe) === recipeKey(input.recipe) : false;
  const { error } = await supabase.from("apply_recovery_recipes").upsert(
    {
      signature: input.signature,
      platform: input.platform,
      field_type: input.fieldType ?? null,
      category: input.category ?? null,
      error_kind: input.errorKind ?? null,
      recipe: input.recipe,
      success_count: sameRecipe ? (current?.success_count ?? 0) + 1 : 1,
      failure_count: sameRecipe ? current?.failure_count ?? 0 : 0,
    },
    { onConflict: "signature" }
  );

  if (error) {
    throw new Error(`Could not record recipe success: ${error.message}`);
  }
}
