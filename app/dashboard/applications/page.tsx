/**
 * @file app/dashboard/applications/page.tsx
 * Redesigned Application Status Page (Phase 6, Part 6).
 */

import { connection } from "next/server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  ApplicationsBoardClient,
  type ApplicationItem,
} from "@/components/applications/applications-board-client";

export const metadata = {
  title: "Application Status | JobBuddy",
  description:
    "Track every application your AI agent submits, with live progress, audit events, and missing info resolution.",
};

// Opt out of static enforcement and allow blocking route for runtime session data
export const ensureStatic = false;
export const instant = false;

function toApplicationRows(value: unknown): ApplicationItem[] {
  return Array.isArray(value) ? (value as ApplicationItem[]) : [];
}

export default async function ApplicationsPage() {
  await connection();
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data } = await supabase
    .from("job_applications")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  const applications = toApplicationRows(data);

  return <ApplicationsBoardClient initialApplications={applications} userId={user.id} />;
}
