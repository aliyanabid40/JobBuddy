/**
 * @file app/api/inngest/route.ts
 * Inngest serve handler (Phase 6, Prompt B).
 *
 * Inngest Cloud and the local dev server call this endpoint to register and
 * invoke functions, so it must stay publicly reachable (see middleware.ts).
 */

import { serve } from "inngest/next";
import { inngest } from "@/lib/inngest/client";
import { functions } from "@/lib/inngest/functions";

// Configure maximum serverless execution duration (5 minutes) for browser automation
export const maxDuration = 300;

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions,
});
