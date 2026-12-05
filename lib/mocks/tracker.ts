/**
 * @file lib/mocks/tracker.ts
 * Mock data and types for Feature 4 (Application Tracker Kanban - Part 4A).
 */

export type TrackerStage = "submitted" | "interview" | "offer" | "rejected";

export interface TrackerCardItem {
  id: string;
  jobId: string;
  company: string;
  title: string;
  date: string;
  matchScore: number | null;
  stage: TrackerStage;
  notes: string;
}

export const TRACKER_COLUMNS: {
  id: TrackerStage;
  title: string;
  dotClass: string;
  countClass: string;
}[] = [
  {
    id: "submitted",
    title: "Submitted",
    dotClass: "bg-sky-500",
    countClass: "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20",
  },
  {
    id: "interview",
    title: "Interview",
    dotClass: "bg-amber-500",
    countClass: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
  },
  {
    id: "offer",
    title: "Offer",
    dotClass: "bg-emerald-500",
    countClass: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
  },
  {
    id: "rejected",
    title: "Rejected",
    dotClass: "bg-rose-500",
    countClass: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
  },
];

export const MOCK_TRACKER_CARDS: TrackerCardItem[] = [
  {
    id: "mock-trk-1",
    jobId: "mock-job-1",
    company: "Linear",
    title: "Senior Frontend Engineer",
    date: new Date(Date.now() - 2 * 86400_000).toISOString(),
    matchScore: 88,
    stage: "submitted",
    notes: "Submitted via Greenhouse with tailored cover letter.",
  },
  {
    id: "mock-trk-2",
    jobId: "mock-job-2",
    company: "Vercel",
    title: "Product Engineer, Next.js",
    date: new Date(Date.now() - 5 * 86400_000).toISOString(),
    matchScore: 92,
    stage: "interview",
    notes: "Technical screen scheduled for Thursday 2pm.",
  },
  {
    id: "mock-trk-3",
    jobId: "mock-job-3",
    company: "Supabase",
    title: "Full Stack Engineer",
    date: new Date(Date.now() - 10 * 86400_000).toISOString(),
    matchScore: 81,
    stage: "offer",
    notes: "Reviewing compensation & start date.",
  },
  {
    id: "mock-trk-4",
    jobId: "mock-job-4",
    company: "Stripe",
    title: "Backend Software Engineer",
    date: new Date(Date.now() - 14 * 86400_000).toISOString(),
    matchScore: 67,
    stage: "rejected",
    notes: "Role filled internally.",
  },
];
