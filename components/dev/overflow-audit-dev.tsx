"use client";

/**
 * @file components/dev/overflow-audit-dev.tsx
 * Dev-only mount that loads `lib/dev/overflowAudit` on the client so it can
 * register `window.jobBuddyOverflowAudit()`. Rendered only when
 * `process.env.NODE_ENV !== "production"`; renders nothing.
 */

import { useEffect } from "react";

export function OverflowAuditDev() {
  useEffect(() => {
    // Import for side effects only — the module registers itself on `window`.
    void import("@/lib/dev/overflowAudit");
  }, []);

  return null;
}
