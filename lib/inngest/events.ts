/**
 * @file lib/inngest/events.ts
 * Shared typed event definitions for Inngest functions.
 *
 * Import from here everywhere you send OR receive Inngest events so the
 * payload shape can never silently drift between sender and consumer.
 */

import { z } from "zod";
import { eventType } from "inngest";

// ─── job/apply.requested ─────────────────────────────────────────────────────

export const ApplyRequestedEventSchema = z
  .object({
    applicationId: z.string().uuid("applicationId must be a valid UUID"),
    userId: z.string().uuid("userId must be a valid UUID"),
  })
  .strict();

export type ApplyRequestedEventData = z.infer<typeof ApplyRequestedEventSchema>;

export const ApplyRequestedEvent = eventType("job/apply.requested", {
  schema: ApplyRequestedEventSchema,
});

// ─── application/info.completed ──────────────────────────────────────────────

export const InfoCompletedEventSchema = z
  .object({
    applicationId: z.string().uuid("applicationId must be a valid UUID"),
    userId: z.string().uuid("userId must be a valid UUID"),
  })
  .strict();

export type InfoCompletedEventData = z.infer<typeof InfoCompletedEventSchema>;

export const InfoCompletedEvent = eventType("application/info.completed", {
  schema: InfoCompletedEventSchema,
});
