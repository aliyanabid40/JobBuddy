/**
 * @file lib/jobs/cache.ts
 * DB cache layer for job listings.
 * Manages: staleness check (6h TTL), read from DB, write to DB.
 *
 * All queries run through the Supabase server client with
 * RLS automatically enforced via auth.uid() = user_id policies.
 */

import { createClient } from "@/lib/supabase/server";
import type { Job, JobFilters, Platform } from "./types";
import { filterJobsWithFallback } from "./query-parser";

/** Cache TTL: 6 hours in milliseconds */
export const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Normalize a raw jobs_cache row (or a saved_jobs snapshot) into a Job.
 */
function mapJobRowToJob(row: Record<string, unknown>): Job {
  const url = (row.job_url as string | null) ?? (row.url as string | null) ?? "";
  const levelSource =
    (row.experience_level as string | null) ?? (row.level as string | null) ?? "";
  return {
    id: (row.id as string | null) ?? "",
    user_id: (row.user_id as string | null) ?? "",
    platform: row.platform as Platform,
    title: (row.title as string | null) ?? "",
    company: (row.company as string | null) ?? "",
    company_logo: (row.company_logo as string | null) ?? null,
    company_domain: (row.company_domain as string | null) ?? null,
    logo_source: (row.logo_source as string | null) ?? null,
    logo_checked_at: (row.logo_checked_at as string | null) ?? null,
    location: (row.location as string | null) ?? "",
    salary: (row.salary as string | null) ?? null,
    job_type: (row.job_type as string | null) ?? "",
    experience_level: levelSource,
    level: levelSource,
    description: (row.description as string | null) ?? "",
    tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
    match_score: (row.match_score as number | null) ?? 0,
    job_url: url,
    source_url: (row.source_url as string | null) ?? url,
    url,
    posted_at: (row.posted_at as string | null) ?? null,
    applied_status: (row.applied_status as string | null) ?? "not_applied",
    saved_status: Boolean(row.saved_status ?? row.is_saved),
    is_saved: Boolean(row.saved_status ?? row.is_saved),
    fetched_at: (row.fetched_at as string | null) ?? "",
    created_at: (row.created_at as string | null) ?? "",
  };
}

/**
 * Fetch the set of saved job ids/URLs for a user.
 * `saved_jobs` is the durable source of truth so saves survive cache refreshes.
 */
export async function getSavedJobKeys(
  userId: string
): Promise<{ ids: Set<string>; urls: Set<string> }> {
  const supabase = await createClient();
  const ids = new Set<string>();
  const urls = new Set<string>();

  const { data, error } = await supabase
    .from("saved_jobs")
    .select("job_id, job_url")
    .eq("user_id", userId);

  if (error) {
    // Never let a missing/unavailable saved_jobs table break job loading.
    console.warn("[cache] getSavedJobKeys skipped:", error.message);
    return { ids, urls };
  }

  for (const row of data ?? []) {
    if (row.job_id) ids.add(row.job_id as string);
    if (row.job_url) urls.add(row.job_url as string);
  }
  return { ids, urls };
}

/**
 * Check if the job cache for a user is stale (older than 6h or never fetched).
 */
export async function isCacheStale(userId: string): Promise<boolean> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("job_fetch_log")
    .select("last_fetched_at")
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !data || !data.last_fetched_at) return true;

  const lastFetch = new Date(data.last_fetched_at).getTime();
  const now = Date.now();
  return now - lastFetch > CACHE_TTL_MS;
}

/**
 * Get the last fetch timestamp for a user.
 * Returns null if never fetched.
 */
export async function getLastFetchedAt(userId: string): Promise<string | null> {
  const supabase = await createClient();

  const { data } = await supabase
    .from("job_fetch_log")
    .select("last_fetched_at")
    .eq("user_id", userId)
    .maybeSingle();

  return data?.last_fetched_at ?? null;
}

/**
 * Update (upsert) the fetch log for a user.
 */
export async function updateFetchLog(
  userId: string,
  jobCount: number,
  queryUsed: string
): Promise<void> {
  const supabase = await createClient();

  await supabase.from("job_fetch_log").upsert(
    {
      user_id: userId,
      last_fetched_at: new Date().toISOString(),
      job_count: jobCount,
      query_used: queryUsed,
    },
    { onConflict: "user_id" }
  );
}

/**
 * Load cached jobs from DB for a user.
 * Results are sorted by match_score DESC by default.
 */
export async function getJobsFromDB(
  userId: string,
  filters?: JobFilters
): Promise<Job[]> {
  const supabase = await createClient();

  let query = supabase
    .from("jobs_cache")
    .select("*")
    .eq("user_id", userId)
    .order("match_score", { ascending: false })
    .order("fetched_at", { ascending: false });

  // Handle multiple platform filter (selectable platform cards)
  if (filters?.platforms && filters.platforms.length > 0) {
    query = query.in("platform", filters.platforms);
  } else if (filters?.platform && filters.platform !== "all") {
    query = query.eq("platform", filters.platform);
  }

  if (filters?.minMatchScore !== undefined && filters.minMatchScore > 0) {
    query = query.gte("match_score", filters.minMatchScore);
  }

  const { data, error } = await query;

  if (error) {
    console.error("[cache] getJobsFromDB error:", error.message);
    return [];
  }

  // Overlay durable saved flags from saved_jobs so the UI never drifts from
  // the cache's own (resettable) saved_status column.
  const savedKeys = await getSavedJobKeys(userId);
  const mappedJobs = (data ?? []).map((row) => {
    const job = mapJobRowToJob(row as Record<string, unknown>);
    const isSaved =
      savedKeys.ids.has(job.id) ||
      (job.job_url ? savedKeys.urls.has(job.job_url) : false);
    return isSaved ? { ...job, saved_status: true, is_saved: true } : job;
  });

  // If search query is provided, use smart title synonym & location alias matcher
  if (filters?.search && filters.search.trim().length > 0) {
    const { matchedJobs } = filterJobsWithFallback(mappedJobs, filters.search);
    return matchedJobs;
  }

  return mappedJobs;
}

/**
 * Load the user's saved jobs from the durable `saved_jobs` snapshot table.
 * Sorted by cached match score; survives the 6-hour jobs_cache refresh.
 */
export async function getSavedJobsFromDB(userId: string): Promise<Job[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("saved_jobs")
    .select("job_id, job_data, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("[cache] getSavedJobsFromDB error:", error.message);
    return [];
  }

  const jobs = (data ?? []).map((row) => {
    const job = mapJobRowToJob((row.job_data ?? {}) as Record<string, unknown>);
    if (!job.id && row.job_id) job.id = row.job_id as string;
    job.saved_status = true;
    job.is_saved = true;
    return job;
  });

  return jobs.sort((a, b) => b.match_score - a.match_score);
}

/**
 * Delete all cached jobs for a user and insert fresh ones.
 */
export async function replaceJobsInDB(
  userId: string,
  jobs: Omit<Job, "id" | "user_id" | "created_at">[]
): Promise<void> {
  const supabase = await createClient();

  // 1. Delete old cache
  const { error: deleteError } = await supabase
    .from("jobs_cache")
    .delete()
    .eq("user_id", userId);

  if (deleteError) {
    console.error("[cache] replaceJobsInDB delete error:", deleteError.message);
    throw new Error(`Failed to clear job cache: ${deleteError.message}`);
  }

  if (jobs.length === 0) return;

  // 2. Insert fresh jobs.
  // Logo cache columns (company_domain / logo_source / logo_checked_at) are
  // written separately by persistCompanyLogos(), so the core job cache never
  // depends on the optional logo migration being applied.
  const rows = jobs.map((job) => ({
    user_id: userId,
    platform: job.platform,
    title: job.title,
    company: job.company,
    company_logo: job.company_logo ?? null,
    location: job.location,
    salary: job.salary,
    job_type: job.job_type,
    experience_level: job.experience_level || job.level || null,
    level: job.experience_level || job.level || null,
    description: job.description,
    tags: Array.isArray(job.tags) ? job.tags : [],
    match_score: job.match_score,
    job_url: job.job_url || job.url,
    source_url: job.source_url || job.url,
    url: job.job_url || job.url,
    posted_at: job.posted_at ?? null,
    applied_status: job.applied_status || "not_applied",
    saved_status: Boolean(job.saved_status ?? job.is_saved),
    is_saved: Boolean(job.saved_status ?? job.is_saved),
    fetched_at: new Date().toISOString(),
  }));

  const { error: insertError } = await supabase
    .from("jobs_cache")
    .insert(rows);

  if (insertError) {
    console.error("[cache] replaceJobsInDB insert error:", insertError.message);
    throw new Error(`Failed to cache jobs: ${insertError.message}`);
  }
}

/**
 * Persist resolved logo results for a user's cached jobs, keyed by company.
 * Best-effort: a missing logo cache column must never break job loading, and
 * every row for the same company is updated in one statement.
 */
export async function persistCompanyLogos(
  userId: string,
  results: {
    company: string;
    domain: string | null;
    logoUrl: string | null;
    source: string;
  }[]
): Promise<void> {
  if (!userId || results.length === 0) return;
  const supabase = await createClient();
  const checkedAt = new Date().toISOString();

  for (const result of results) {
    const { error } = await supabase
      .from("jobs_cache")
      .update({
        company_logo: result.logoUrl,
        company_domain: result.domain,
        logo_source: result.source,
        logo_checked_at: checkedAt,
      })
      .eq("user_id", userId)
      .eq("company", result.company);

    if (error) {
      console.warn(
        `[cache] persistCompanyLogos skipped for "${result.company}": ${error.message}`
      );
    }
  }
}

/**
 * Toggle a saved job using `saved_jobs` as the durable source of truth.
 * The `jobs_cache` flag is mirrored so existing consumers (Saved tab, counts)
 * stay consistent, but the save itself survives a cache refresh.
 */
export async function toggleJobSaved(
  userId: string,
  jobId: string
): Promise<{ saved_status: boolean; is_saved: boolean }> {
  const supabase = await createClient();

  // Snapshot source. May be absent if the cache was refreshed since the save.
  const { data: jobRow } = await supabase
    .from("jobs_cache")
    .select("*")
    .eq("id", jobId)
    .eq("user_id", userId)
    .maybeSingle();

  const snapshot = jobRow
    ? mapJobRowToJob(jobRow as Record<string, unknown>)
    : null;
  const jobUrl = snapshot?.job_url || snapshot?.source_url || "";

  // Already saved? Match by id first, then fall back to the canonical URL so a
  // refresh (which assigns a new cache id) doesn't create duplicates.
  let existingId: string | null = null;

  const { data: byId } = await supabase
    .from("saved_jobs")
    .select("id")
    .eq("user_id", userId)
    .eq("job_id", jobId)
    .maybeSingle();
  existingId = byId?.id ?? null;

  if (!existingId && jobUrl) {
    const { data: byUrl } = await supabase
      .from("saved_jobs")
      .select("id")
      .eq("user_id", userId)
      .eq("job_url", jobUrl)
      .maybeSingle();
    existingId = byUrl?.id ?? null;
  }

  // ── Unsave ──
  if (existingId) {
    const { error: deleteError } = await supabase
      .from("saved_jobs")
      .delete()
      .eq("user_id", userId)
      .eq("id", existingId);

    if (deleteError) {
      throw new Error(`Failed to remove saved job: ${deleteError.message}`);
    }

    if (jobRow) {
      await supabase
        .from("jobs_cache")
        .update({ saved_status: false, is_saved: false })
        .eq("id", jobId)
        .eq("user_id", userId);
    }

    return { saved_status: false, is_saved: false };
  }

  // ── Save ──
  if (!snapshot) {
    throw new Error("Job not found");
  }

  const { error: upsertError } = await supabase.from("saved_jobs").upsert(
    {
      user_id: userId,
      job_id: jobId,
      job_url: jobUrl || jobId,
      job_data: { ...snapshot, saved_status: true, is_saved: true },
    },
    { onConflict: "user_id,job_url" }
  );

  if (upsertError) {
    throw new Error(`Failed to save job: ${upsertError.message}`);
  }

  await supabase
    .from("jobs_cache")
    .update({ saved_status: true, is_saved: true })
    .eq("id", jobId)
    .eq("user_id", userId);

  return { saved_status: true, is_saved: true };
}
