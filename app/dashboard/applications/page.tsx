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
    .select(
      "id, job_id, job_title, company, platform, job_url, status, status_message, browserbase_session_id, missing_fields, error, error_code, failed_step, attempt_count, error_log, created_at, updated_at"
    )
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  const applications = toApplicationRows(data);

  return <ApplicationsBoardClient initialApplications={applications} userId={user.id} />;
}
