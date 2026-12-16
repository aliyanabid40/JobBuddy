"use client";

/**
 * @file components/jobs/job-location-map.tsx
 * Job location map dialog (keyless Google Maps embed).
 *
 * Google's place database resolves the real business location, unlike the free
 * OSM/Nominatim lookup which only returned an approximate city-centre pin. The
 * map is shown when the job's location can be geocoded, otherwise it falls back
 * to a Remote / Not-Found card.
 */

import * as React from "react";
import type { Job } from "@/lib/jobs/types";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  MapPin,
  Loader2,
  Globe,
  MapPinOff,
  ExternalLink,
  AlertCircle,
} from "lucide-react";
import { normalizeWorkMode, cleanLocation, cleanJobTitle } from "@/lib/jobs/cleaner";

/** Brand accent used for the match badge and the primary action. */
const BRAND_LIME = "#A8F510";

/**
 * Build a no-API-key Google Maps search URL. Opened in a new tab so the user
 * gets Google's full place detail (reviews, photos, hours, phone, directions).
 */
function buildGoogleMapsUrl(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    query.trim()
  )}`;
}

/**
 * Keyless Google Maps embed URL (no API key required). Google's place database
 * resolves the real business location, unlike the free OSM/Nominatim lookup
 * which only returned an approximate city-centre pin.
 */
function buildGoogleMapsEmbedUrl(query: string): string {
  return `https://maps.google.com/maps?q=${encodeURIComponent(
    query.trim()
  )}&t=m&z=15&ie=UTF8&iwloc=B&output=embed`;
}

type LocationState =
  | { status: "loading" }
  | { status: "resolved"; lat: number; lng: number }
  | { status: "remote" }
  | { status: "not_found" }
  | { status: "error"; message: string };

export interface JobLocationMapProps {
  job: Job;
  onClose: () => void;
  /** Match score already shown on the job row (falls back to job.match_score). */
  matchScore?: number;
}

export function JobLocationMap({ job, onClose, matchScore }: JobLocationMapProps) {
  const [state, setState] = React.useState<LocationState>({ status: "loading" });

  const workMode = normalizeWorkMode(job.job_type, job.location, job.description);
  const isRemote = workMode === "Remote";
  const matchPercent = Math.min(
    Math.max(matchScore ?? job.match_score ?? 0, 0),
    100
  );
  const targetUrl = job.job_url || job.source_url || job.url || "#";
  const titleText = cleanJobTitle(job.title, job.company, job.description) || job.title;
  const locationText = cleanLocation(job.location, workMode) ?? job.location ?? "";
  const mapsQuery =
    [job.company, locationText]
      .map((part) => (part ?? "").trim())
      .filter(Boolean)
      .join(", ") || titleText;
  const googleMapsUrl = buildGoogleMapsUrl(mapsQuery);
  const googleMapsEmbedUrl = buildGoogleMapsEmbedUrl(mapsQuery);

  React.useEffect(() => {
    if (isRemote) {
      setState({ status: "remote" });
      return;
    }

    let cancelled = false;
    setState({ status: "loading" });

    fetch(`/api/jobs/${job.id}/location`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (cancelled) return;

        if (!res.ok || !data?.ok) {
          setState({
            status: "error",
            message: data?.error || "Could not resolve this location.",
          });
          return;
        }

        if (
          data.geocode_status === "resolved" &&
          typeof data.latitude === "number" &&
          typeof data.longitude === "number"
        ) {
          setState({ status: "resolved", lat: data.latitude, lng: data.longitude });
        } else {
          setState({ status: "not_found" });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ status: "error", message: "Could not resolve this location." });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [job.id, isRemote]);

  const jobDetailsButton = (
    <a
      href={targetUrl}
      target="_blank"
      rel="noreferrer"
      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-border bg-background px-2.5 text-xs font-semibold text-foreground shadow-sm transition-colors hover:bg-muted"
    >
      <ExternalLink className="w-3.5 h-3.5" />
      View Job Details
    </a>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden rounded-3xl">
        <DialogHeader className="shrink-0">
          <div className="flex items-center gap-2 text-accent-text text-xs font-bold uppercase tracking-wider">
            <MapPin className="w-4 h-4" />
            <span>Job Location</span>
          </div>
          <DialogTitle className="text-base font-bold leading-snug pr-8">
            {titleText}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {job.company}
            {locationText ? ` — ${locationText}` : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto">
          {state.status === "loading" && (
            <div className="h-[360px] sm:h-[440px] rounded-2xl border border-border bg-muted/40 flex flex-col items-center justify-center gap-2.5 text-center p-4">
              <Loader2 className="w-6 h-6 animate-spin text-accent-text" />
              <p className="text-xs font-semibold text-foreground">
                Locating this job on the map...
              </p>
              <p className="text-[11px] text-muted-foreground">
                Resolving coordinates from the posted location.
              </p>
            </div>
          )}

          {state.status === "error" && (
            <div className="rounded-2xl border border-warning-border bg-warning-soft p-5 text-xs text-warning space-y-3">
              <div className="flex items-center gap-2 font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{state.message}</span>
              </div>
              <p className="text-[11px] text-warning/90">
                Please try again in a moment.
              </p>
            </div>
          )}

          {state.status === "remote" && (
            <div className="rounded-2xl border border-border bg-muted/40 p-6 flex flex-col items-center justify-center gap-3 text-center min-h-[260px]">
              <div className="flex items-center justify-center size-12 rounded-full bg-accent-soft border border-accent-border">
                <Globe className="w-6 h-6 text-accent-text" />
              </div>
              <h3 className="text-sm font-bold text-foreground">
                🌐 Remote Position
              </h3>
              <p className="text-xs font-semibold text-foreground">{job.company}</p>
              <p className="text-xs text-muted-foreground max-w-sm">
                No physical location available for this role.
              </p>
              {jobDetailsButton}
            </div>
          )}

          {state.status === "not_found" && (
            <div className="rounded-2xl border border-border bg-muted/40 p-6 flex flex-col items-center justify-center gap-3 text-center min-h-[260px]">
              <div className="flex items-center justify-center size-12 rounded-full bg-destructive/10 border border-destructive/20">
                <MapPinOff className="w-6 h-6 text-destructive" />
              </div>
              <h3 className="text-sm font-bold text-foreground">
                ❌ Location Not Found
              </h3>
              <p className="text-xs font-semibold text-foreground">{job.company}</p>
              <p className="text-xs text-muted-foreground max-w-sm">
                Location could not be resolved.
              </p>
              {jobDetailsButton}
            </div>
          )}

          {state.status === "resolved" && (
            <div className="relative h-[360px] sm:h-[440px] w-full overflow-hidden rounded-2xl border border-border">
              <iframe
                title={`Map showing ${titleText}${locationText ? ` at ${locationText}` : ""}`}
                src={googleMapsEmbedUrl}
                className="h-full w-full border-0"
                loading="lazy"
                allowFullScreen
                referrerPolicy="no-referrer-when-downgrade"
              />
              <div
                className="absolute left-2 top-2 z-[400] rounded-lg px-2 py-1 text-[11px] font-bold text-black shadow-sm"
                style={{ backgroundColor: BRAND_LIME }}
              >
                {matchPercent}% Match
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="shrink-0 flex-row items-center justify-between gap-2 pt-2 border-t border-border/50">
          <a
            href={googleMapsUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-black shadow-sm transition-opacity hover:opacity-90"
            style={{ backgroundColor: BRAND_LIME }}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open in Google Maps
          </a>
          <DialogClose
            render={
              <Button variant="ghost" size="sm" className="rounded-xl text-xs">
                Close
              </Button>
            }
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
