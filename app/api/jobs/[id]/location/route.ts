/**
 * @file app/api/jobs/[id]/location/route.ts
 * Resolves and returns a job's geocoded location for the Leaflet map dialog.
 *
 * GET /api/jobs/:id/location
 *   -> { ok, latitude, longitude, geocode_status, location_text, company, title }
 *
 * The id can belong to either a live `jobs_cache` row OR a durable `saved_jobs`
 * snapshot: `jobs_cache` is fully replaced on every refresh, so a saved job
 * keeps the original cache id inside `saved_jobs.job_id` / `job_data.id`.
 * Geocode results are cached back where the job actually lives — `jobs_cache`
 * for live rows, `saved_jobs.job_data` for saved rows — so a second click never
 * re-hits the external API.
 */

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { geocodeJobLocation } from "@/lib/jobs/geocode";
import { normalizeWorkMode } from "@/lib/jobs/cleaner";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type GeocodeStatus = "pending" | "resolved" | "not_found";
type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

interface JobLocationSource {
  title: string | null;
  company: string | null;
  location: string | null;
  job_type: string | null;
  description: string | null;
  latitude: number | null;
  longitude: number | null;
  geocode_status: GeocodeStatus | null;
  persist: (
    latitude: number | null,
    longitude: number | null,
    status: GeocodeStatus
  ) => Promise<void>;
}

/**
 * Resolve the job behind an id from the durable `saved_jobs` snapshot, matched
 * on the original cache id (`job_id`, or `job_data.id` for legacy rows).
 */
async function loadSavedJobSource(
  supabase: SupabaseServerClient,
  id: string,
  userId: string
): Promise<JobLocationSource | null> {
  const { data: savedRows } = await supabase
    .from("saved_jobs")
    .select("id, job_data")
    .eq("user_id", userId)
    .or(`job_id.eq.${id},job_data->>id.eq.${id}`)
    .limit(1);

  const saved = savedRows?.[0];
  if (!saved) return null;

  const snapshot = (saved.job_data ?? {}) as Record<string, unknown>;

  return {
    title: (snapshot.title as string) ?? null,
    company: (snapshot.company as string) ?? null,
    location: (snapshot.location as string) ?? null,
    job_type: (snapshot.job_type as string) ?? null,
    description: (snapshot.description as string) ?? null,
    latitude: typeof snapshot.latitude === "number" ? snapshot.latitude : null,
    longitude: typeof snapshot.longitude === "number" ? snapshot.longitude : null,
    geocode_status: (snapshot.geocode_status as GeocodeStatus) ?? null,
    persist: async (latitude, longitude, status) => {
      const { error } = await supabase
        .from("saved_jobs")
        .update({
          job_data: { ...snapshot, latitude, longitude, geocode_status: status },
        })
        .eq("id", saved.id)
        .eq("user_id", userId);
      if (error) {
        console.error(
          "[api/jobs/[id]/location] saved snapshot update failed:",
          error
        );
      }
    },
  };
}

async function loadJobSource(
  supabase: SupabaseServerClient,
  id: string,
  userId: string
): Promise<JobLocationSource | null> {
  const { data: cacheJob } = await supabase
    .from("jobs_cache")
    .select(
      "id, title, company, location, job_type, description, latitude, longitude, geocode_status"
    )
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  if (cacheJob) {
    return {
      title: cacheJob.title ?? null,
      company: cacheJob.company ?? null,
      location: cacheJob.location ?? null,
      job_type: cacheJob.job_type ?? null,
      description: cacheJob.description ?? null,
      latitude: (cacheJob.latitude as number | null) ?? null,
      longitude: (cacheJob.longitude as number | null) ?? null,
      geocode_status: (cacheJob.geocode_status as GeocodeStatus | null) ?? null,
      persist: async (latitude, longitude, status) => {
        const { error } = await supabase
          .from("jobs_cache")
          .update({ latitude, longitude, geocode_status: status })
          .eq("id", id)
          .eq("user_id", userId);
        if (error) {
          console.error("[api/jobs/[id]/location] cache update failed:", error);
        }
      },
    };
  }

  return loadSavedJobSource(supabase, id, userId);
}

export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ ok: false, error: "Invalid job id" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const source = await loadJobSource(supabase, id, user.id);
    if (!source) {
      return NextResponse.json({ ok: false, error: "Job not found" }, { status: 404 });
    }

    let latitude = source.latitude;
    let longitude = source.longitude;
    let geocodeStatus: GeocodeStatus = source.geocode_status ?? "pending";

    const hasCoordinates =
      typeof latitude === "number" && typeof longitude === "number";

    // Geocode lazily when we have no usable cached result yet.
    if (geocodeStatus !== "resolved" || !hasCoordinates) {
      const workMode = normalizeWorkMode(
        source.job_type,
        source.location,
        source.description
      );
      const locationText = (source.location ?? "").trim();

      // Remote roles have no physical location — short-circuit and cache that fact.
      // Otherwise geocode from company + location + title (the title/company often
      // carry the city even when the location field is empty).
      const result =
        workMode === "Remote"
          ? null
          : await geocodeJobLocation(
              source.company ?? "",
              locationText,
              source.title ?? ""
            );

      if (result) {
        latitude = result.lat;
        longitude = result.lng;
        geocodeStatus = "resolved";
      } else {
        latitude = null;
        longitude = null;
        geocodeStatus = "not_found";
      }

      await source.persist(latitude, longitude, geocodeStatus);
    }

    return NextResponse.json({
      ok: true,
      latitude: geocodeStatus === "resolved" ? latitude : null,
      longitude: geocodeStatus === "resolved" ? longitude : null,
      geocode_status: geocodeStatus,
      location_text: source.location ?? null,
      company: source.company ?? null,
      title: source.title ?? null,
    });
  } catch (err) {
    console.error("[api/jobs/[id]/location] error:", err);
    return NextResponse.json(
      { ok: false, error: "Could not resolve job location." },
      { status: 500 }
    );
  }
}
