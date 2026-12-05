/**
 * @file lib/jobs/platform-logos.ts
 * Canonical logo paths for the job platforms JobBuddy supports. Lives in a
 * plain (server-safe) module so both the dashboard UI and the public landing
 * page read the same source instead of hardcoding copies.
 *
 * The files themselves live in /public.
 */

import type { Platform } from "@/lib/jobs/types";

export const PLATFORM_LOGOS: Record<Platform, string> = {
  greenhouse: "/Greenhouse_idSm4tqno2_1.png",
  lever: "/Lever.png",
  workable: "/Workable_Logo_1.png",
  wellfound: "/Wellfound_idDv186p4l_1.png",
};

/** Display metadata for the four supported platforms (order = display order). */
export interface PlatformMeta {
  id: Platform;
  name: string;
  logo: string;
  /** Rendered logo height in px, tuned per asset so the strip looks even. */
  height: number;
}

export const SUPPORTED_PLATFORMS: PlatformMeta[] = [
  { id: "greenhouse", name: "Greenhouse", logo: PLATFORM_LOGOS.greenhouse, height: 32 },
  { id: "lever", name: "Lever", logo: PLATFORM_LOGOS.lever, height: 24 },
  { id: "workable", name: "Workable", logo: PLATFORM_LOGOS.workable, height: 22 },
  { id: "wellfound", name: "Wellfound", logo: PLATFORM_LOGOS.wellfound, height: 20 },
];
