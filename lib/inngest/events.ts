/**
 * @file lib/inngest/events.ts
 * Shared typed event definitions for Inngest functions.
 *
 * Import from here everywhere you send OR receive Inngest events so the
 * payload shape can never silently drift between sender and consumer.
 */

import { z } from "zod";
import { eventType } from "inngest";

// ─── job/apply.start ─────────────────────────────────────────────────────────

export const ApplyStartEventSchema = z
  .object({
    applicationId: z.string().uuid("applicationId must be a valid UUID"),
    userId: z.string().uuid("userId must be a valid UUID"),
  })
  .strict();

export type ApplyStartEventData = z.infer<typeof ApplyStartEventSchema>;

export const ApplyStartEvent = eventType("job/apply.start", {
  schema: ApplyStartEventSchema,
});

// ─── apply/user-answer ───────────────────────────────────────────────────────

export const ApplyUserAnswerEventSchema = z
  .object({
    applicationId: z.string().uuid("applicationId must be a valid UUID"),
    userId: z.string().uuid("userId must be a valid UUID"),
    answers: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export type ApplyUserAnswerEventData = z.infer<
  typeof ApplyUserAnswerEventSchema
>;

export const ApplyUserAnswerEvent = eventType("apply/user-answer", {
  schema: ApplyUserAnswerEventSchema,
});

// ─── apply/human-done ────────────────────────────────────────────────────────

export const ApplyHumanDoneEventSchema = z
  .object({
    applicationId: z.string().uuid("applicationId must be a valid UUID"),
    userId: z.string().uuid("userId must be a valid UUID"),
  })
  .strict();

export type ApplyHumanDoneEventData = z.infer<
  typeof ApplyHumanDoneEventSchema
>;

export const ApplyHumanDoneEvent = eventType("apply/human-done", {
  schema: ApplyHumanDoneEventSchema,
});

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

// ─── job/application.detect ──────────────────────────────────────────────────

export const ApplicationDetectEventSchema = z
  .object({
    applicationId: z.string().uuid("applicationId must be a valid UUID"),
    userId: z.string().uuid("userId must be a valid UUID"),
    resumeSessionId: z.string().optional(),
  })
  .strict();

export type ApplicationDetectEventData = z.infer<typeof ApplicationDetectEventSchema>;

export const ApplicationDetectEvent = eventType("job/application.detect", {
  schema: ApplicationDetectEventSchema,
});

// ─── job/application.submit ──────────────────────────────────────────────────

export const ApplicationSubmitEventSchema = z
  .object({
    applicationId: z.string().uuid("applicationId must be a valid UUID"),
    userId: z.string().uuid("userId must be a valid UUID"),
    pass: z.number().int().min(0).max(5).optional(),
    resumeSessionId: z.string().optional(),
    resumeAfterSubmit: z.boolean().optional(),
  })
  .strict();

export type ApplicationSubmitEventData = z.infer<typeof ApplicationSubmitEventSchema>;

export const ApplicationSubmitEvent = eventType("job/application.submit", {
  schema: ApplicationSubmitEventSchema,
});

// ─── application/captcha.resolved ────────────────────────────────────────────

export const CaptchaResolvedEventSchema = z
  .object({
    applicationId: z.string().uuid("applicationId must be a valid UUID"),
    userId: z.string().uuid("userId must be a valid UUID"),
  })
  .strict();

export type CaptchaResolvedEventData = z.infer<typeof CaptchaResolvedEventSchema>;

export const CaptchaResolvedEvent = eventType("application/captcha.resolved", {
  schema: CaptchaResolvedEventSchema,
});

// ─── resume/ats.analyze ──────────────────────────────────────────────────────

export const ResumeAtsAnalyzeEventSchema = z
  .object({
    resumeId: z.string().uuid("resumeId must be a valid UUID"),
    userId: z.string().uuid("userId must be a valid UUID"),
  })
  .strict();

export type ResumeAtsAnalyzeEventData = z.infer<typeof ResumeAtsAnalyzeEventSchema>;

export const ResumeAtsAnalyzeEvent = eventType("resume/ats.analyze", {
  schema: ResumeAtsAnalyzeEventSchema,
});
