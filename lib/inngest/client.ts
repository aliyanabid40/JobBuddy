/**
 * @file lib/inngest/client.ts
 * Shared Inngest client for the Apply Flow automation (Phase 6).
 *
 * The client is a singleton so function registration, event dispatch and the
 * serve handler all share one identity and strict typed schemas.
 */

import { Inngest } from "inngest";

export const inngest = new Inngest({
  id: "jobbuddy",
});
