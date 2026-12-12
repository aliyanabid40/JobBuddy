/**
 * @file lib/apply/playbook.ts
 * Situation-aware decision playbook for the v2 AI Apply agent.
 *
 * Core principle: before deciding anything, the agent reads a FRESH screenshot +
 * element list, names the SITUATION it is in, and records ONE timeline line:
 *
 *   SITUATION -> INTENT -> ACTION -> EXPECTED RESULT
 *
 * The playbook lives in this single module as DATA (the `SITUATIONS` catalog and
 * each situation's ordered decision ladder) plus a few small pure functions
 * (`classifySituation`, `decideSituation`, `formatDecisionLine`).
 *
 * Situation order in `SITUATIONS` IS the decision priority: the first matching
 * situation wins, so hard human blockers are evaluated before recoverable ones.
 */

import type { PageClass } from "../automation/pageClassifier.ts";
import type { PauseKind } from "./state.ts";

export type SituationId =
  | "captcha_or_login_wall"
  | "offsite_redirect"
  | "listing_not_form"
  | "cookie_overlay"
  | "answer_not_persisted"
  | "phone_country_unknown"
  | "field_validation_error"
  | "field_unresolved"
  | "pause_waiting_on_human"
  | "dry_run_guard";

/** Fresh signals each node can read from the current screenshot + element list. */
export interface SituationSignals {
  /** Page classification from the most recent fresh observation. */
  pageClass?: PageClass | null;
  /** Human blocker detected while opening the page. */
  pauseKind?: PauseKind;
  /** True when a cookie/consent banner was still present after dismissal. */
  cookieBannerPresent?: boolean;
  /** Attempts already spent on the current step; drives the decision ladder. */
  attempts?: number;
  /** Required fields the agent could not resolve to a value. */
  unresolvedFieldLabels?: string[];
  /** Fields that were typed but did not read back (e.g. a React revert). */
  unverifiedFieldKeys?: string[];
  /** Inline validation errors read from the live form (message + kind). */
  validationErrors?: Array<{ message: string; kind: string }>;
  /** True when a phone field's country could not be resolved (ask the user). */
  phoneCountryNeeded?: boolean;
  /** True once the run is at the final submit decision. */
  atSubmit?: boolean;
  /** True while the run is DRY_RUN; the final Submit click must be blocked. */
  dryRun?: boolean;
}

export interface SituationStep {
  intent: string;
  action: string;
  expected: string;
}

export interface SituationSpec {
  id: SituationId;
  /** Human description of the trigger; also the SITUATION line text. */
  when: string;
  detect: (signals: SituationSignals) => boolean;
  /** Ordered decision ladder; `decideSituation` picks by attempt count. */
  ladder: readonly SituationStep[];
}

export interface SituationDecision {
  id: SituationId;
  situation: string;
  intent: string;
  action: string;
  expected: string;
}

/** Order = decision priority (first match wins). */
export const SITUATIONS: readonly SituationSpec[] = [
  {
    id: "captcha_or_login_wall",
    when: "the page shows a CAPTCHA or login wall",
    detect: (s) => s.pauseKind === "captcha" || s.pauseKind === "login",
    ladder: [
      {
        intent: "a bot/login check can only be cleared by a human",
        action: "pause the run and hand the live session to the user",
        expected: "the user clears the challenge and the run resumes on the same page",
      },
      {
        intent: "the automated attempt cannot bypass the check",
        action: "stop retrying and keep the run paused for the user",
        expected: "no further automated clicks are made on the challenge page",
      },
    ],
  },
  {
    id: "offsite_redirect",
    when: "the job page redirected away from its expected application platform",
    detect: (s) => s.pageClass === "external_redirect",
    ladder: [
      {
        intent: "the apply form now lives on a different domain than the tracked ATS",
        action: "follow the advertised apply link as the new canonical target",
        expected: "the DOM shows a named form on the redirected platform",
      },
      {
        intent: "the redirect target is still not a form",
        action: "stop and report FORM_NOT_FOUND for manual apply",
        expected: "the run fails with a clear manual-apply message",
      },
    ],
  },
  {
    id: "listing_not_form",
    when: "the page is a job board listing, not the apply form",
    detect: (s) => s.pageClass === "job_list",
    ladder: [
      {
        intent: "the exact posting must be selected before the form can be filled",
        action: "find the exact job posting link and open its apply page",
        expected: "the DOM shows a form with named input controls",
      },
      {
        intent: "the listing did not expose a direct apply link",
        action: "click through the matching job card and re-scan",
        expected: "a single job page (job_detail) is reached",
      },
    ],
  },
  {
    id: "cookie_overlay",
    when: "a cookie or consent overlay is covering the page",
    detect: (s) => Boolean(s.cookieBannerPresent),
    ladder: [
      {
        intent: "the overlay blocks clicks on the real form controls",
        action: "accept or dismiss the consent banner, then re-observe",
        expected: "the overlay is gone and the form controls are clickable",
      },
      {
        intent: "the banner survived the first dismissal attempt",
        action: "remove the overlay node and scroll the form into view",
        expected: "pointer events reach the form without an intercept",
      },
    ],
  },
  {
    id: "answer_not_persisted",
    when: "a freshly typed value did not read back on the form",
    detect: (s) => (s.unverifiedFieldKeys?.length ?? 0) > 0,
    ladder: [
      {
        intent: "the framework re-rendered the field back to empty",
        action: "write the value again through the native prototype setter and read it back",
        expected: "the field keeps the typed value on a fresh observation",
      },
      {
        intent: "the field refuses direct writes",
        action: "focus, clear, type per character, then confirm the value survives",
        expected: "the value persists after a re-render",
      },
    ],
  },
  {
    id: "phone_country_unknown",
    when: "a phone field's country code could not be resolved from the profile or the number",
    detect: (s) => Boolean(s.phoneCountryNeeded),
    ladder: [
      {
        intent: "the number must be sent with the correct country dial code",
        action: "infer the country from the address, else from the number's own prefix",
        expected: "the phone is typed as E.164 and passes the site's format check",
      },
      {
        intent: "no trusted country can be derived",
        action: "pause and ask the user for their country / full phone number",
        expected: "the run waits in awaiting_user instead of guessing a country",
      },
    ],
  },
  {
    id: "field_validation_error",
    when: "the form shows an inline validation error on a filled field",
    detect: (s) => (s.validationErrors?.length ?? 0) > 0,
    ladder: [
      {
        intent: "the site rejected the typed value (e.g. phone too long, bad format)",
        action: "re-format the value for that field and re-type it, then re-read the error",
        expected: "the inline error clears on a fresh observation",
      },
      {
        intent: "the value cannot be made valid automatically",
        action: "pause and surface the exact field error to the user",
        expected: "the user corrects the field and the run resumes",
      },
    ],
  },
  {
    id: "field_unresolved",
    when: "a required field has no value the agent can source",
    detect: (s) => (s.unresolvedFieldLabels?.length ?? 0) > 0,
    ladder: [
      {
        intent: "the agent must never invent personal or legal data",
        action: "match the field to a saved answer or the profile",
        expected: "the field is filled from a trusted source, not guessed",
      },
      {
        intent: "no trusted value exists for this required field",
        action: "pause and ask the user for the missing value",
        expected: "the run waits in awaiting_user instead of guessing",
      },
    ],
  },
  {
    id: "pause_waiting_on_human",
    when: "the run is waiting on the user for required information",
    detect: (s) => s.pauseKind === "missing_info",
    ladder: [
      {
        intent: "the user has not answered yet",
        action: "hold the run in awaiting_user and keep the session warm",
        expected: "the run resumes when the user submits the missing answers",
      },
      {
        intent: "waiting too long wastes a browser session",
        action: "release the browser session and expire the pause",
        expected: "the run fails as timed out without holding a live browser",
      },
    ],
  },
  {
    id: "dry_run_guard",
    when: "the run reached the final Submit while DRY_RUN is enabled",
    detect: (s) => Boolean(s.atSubmit) && Boolean(s.dryRun),
    ladder: [
      {
        intent: "a dry run must prove the flow without a real submission",
        action: "block the final Submit click and record the reached-submit proof",
        expected: "the run finishes as dry_run with no application submitted",
      },
    ],
  },
];

/** First situation whose `detect` matches, in priority order. */
export function classifySituation(signals: SituationSignals): SituationSpec | null {
  return SITUATIONS.find((spec) => spec.detect(signals)) ?? null;
}

/** Resolve the concrete decision for the current situation via its ladder. */
export function decideSituation(signals: SituationSignals): SituationDecision | null {
  const spec = classifySituation(signals);
  if (!spec) return null;
  const attempt = Math.max(0, Math.floor(signals.attempts ?? 0));
  const step = spec.ladder[Math.min(attempt, spec.ladder.length - 1)];
  return { id: spec.id, situation: spec.when, ...step };
}

/** Render the one-line timeline entry: SITUATION -> INTENT -> ACTION -> EXPECTED RESULT. */
export function formatDecisionLine(decision: SituationDecision): string {
  return (
    `SITUATION: ${decision.situation} ` +
    `-> INTENT: ${decision.intent} ` +
    `-> ACTION: ${decision.action} ` +
    `-> EXPECTED RESULT: ${decision.expected}`
  );
}

/** Convenience: classify + format in one call; null when no situation matches. */
export function decisionLineFor(signals: SituationSignals): string | null {
  const decision = decideSituation(signals);
  return decision ? formatDecisionLine(decision) : null;
}
