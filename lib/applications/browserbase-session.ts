import "server-only";

import { createClient } from "@/lib/supabase/server";

interface ApplicationSessionRecord {
  browserbase_session_id: string | null;
  created_at: string;
}

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 30;
const requestWindows = new Map<string, { startedAt: number; count: number }>();

export function isSessionRequestRateLimited(userId: string, applicationId: string): boolean {
  const now = Date.now();
  const key = `${userId}:${applicationId}`;
  const current = requestWindows.get(key);
  if (!current || now - current.startedAt >= WINDOW_MS) {
    requestWindows.set(key, { startedAt: now, count: 1 });
    return false;
  }
  current.count += 1;
  return current.count > MAX_REQUESTS_PER_WINDOW;
}

export async function getOwnedApplicationSession(applicationId: string): Promise<
  | { ok: true; userId: string; session: ApplicationSessionRecord }
  | { ok: false; status: 401 | 404; error: string }
> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { ok: false, status: 401, error: "Please sign in to view this browser session." };
  }

  const { data, error } = await supabase
    .from("job_applications")
    .select("browserbase_session_id, created_at")
    .eq("id", applicationId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error || !data) {
    return { ok: false, status: 404, error: "Application not found." };
  }

  return { ok: true, userId: user.id, session: data };
}

export async function createBrowserbaseClient() {
  const apiKey = process.env.BROWSERBASE_API_KEY?.trim();
  if (!apiKey) throw new Error("Browserbase is not configured.");
  const { default: Browserbase } = await import("@browserbasehq/sdk");
  return new Browserbase({ apiKey });
}
