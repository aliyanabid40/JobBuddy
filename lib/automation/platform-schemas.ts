/**
 * @file lib/automation/platform-schemas.ts
 * Manages reusable form schemas per (platform, domain) in `platform_schemas` (Phase 6, Prompt B).
 *
 * Rules:
 * 1. Keyed by (platform, domain) with a version number.
 * 2. Next time for the same platform reuse the stored schema to speed things up,
 *    but still re-verify the live page.
 * 3. Custom questions are per-job, so keep them OUT of the shared schema and
 *    store them on the application row/answers only.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DetectedField, PlatformSchema } from "../automation-types.ts";

/** Extract normalized domain or hostname from an application URL. */
export function extractDomainFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "unknown";
  }
}

/** Filter out job-specific custom questions before saving to the shared platform schema. */
export function filterSharedFields(fields: DetectedField[]): DetectedField[] {
  return fields.filter(
    (field) =>
      field.category !== "custom_question" &&
      !field.requiresManualAnswer &&
      field.type !== "textarea"
  );
}

/** Load cached platform schema for (platform, domain). */
export async function getCachedPlatformSchema(
  supabase: SupabaseClient,
  platform: string,
  domain: string
): Promise<PlatformSchema | null> {
  try {
    const { data, error } = await supabase
      .from("platform_schemas")
      .select("id, platform, domain, version, fields, created_at, updated_at")
      .eq("platform", platform)
      .eq("domain", domain)
      .maybeSingle();

    if (error || !data) return null;
    return data as PlatformSchema;
  } catch {
    return null;
  }
}

/** Save or update the shared schema for (platform, domain). */
export async function savePlatformSchema(
  supabase: SupabaseClient,
  platform: string,
  domain: string,
  fields: DetectedField[]
): Promise<void> {
  const sharedFields = filterSharedFields(fields);
  if (sharedFields.length === 0) return;

  try {
    // Check if one exists to bump version
    const existing = await getCachedPlatformSchema(supabase, platform, domain);
    const version = existing ? existing.version + 1 : 1;

    await supabase.from("platform_schemas").upsert(
      {
        platform,
        domain,
        version,
        fields: sharedFields,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "platform,domain" }
    );
  } catch (err) {
    console.warn("[platform-schemas] Could not cache schema:", err);
  }
}
