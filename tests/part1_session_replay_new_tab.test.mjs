/**
 * Part 1 — Session Replay & Open Job Posting open in a new tab
 *
 * Verifies that:
 *   1a. BrowserbaseSessionActions renders "Session Replay" as an anchor with
 *       target="_blank" and rel="noopener noreferrer".
 *   1b. ApplyDialog renders all "Open job posting" external links with
 *       target="_blank" and rel="noopener noreferrer".
 */

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { test } from "node:test";

test("Part 1a: Session Replay link opens in a new tab with noopener noreferrer", async () => {
  const src = await fs.readFile(
    "components/applications/browserbase-session-actions.tsx",
    "utf8"
  );

  // Match the <a ...> block containing "Session Replay"
  const anchorMatch = src.match(/<a\s+[\s\S]*?Session Replay[\s\S]*?<\/a>/);
  assert.ok(anchorMatch, "Expected 'Session Replay' to be rendered as an <a> link");
  const anchor = anchorMatch[0];
  assert.ok(
    anchor.includes('target="_blank"'),
    "Session Replay link must include target=\"_blank\""
  );
  assert.ok(
    anchor.includes('rel="noopener noreferrer"'),
    "Session Replay link must include rel=\"noopener noreferrer\""
  );
});

test("Part 1b: Open job posting links open in a new tab with noopener noreferrer", async () => {
  const src = await fs.readFile("components/jobs/apply-dialog.tsx", "utf8");
  const matches = [...src.matchAll(/<a\b[^>]*>[\s\S]*?Open job posting[\s\S]*?<\/a>/g)];
  assert.ok(matches.length >= 3, `Expected at least 3 Open job posting links, found ${matches.length}`);

  for (const m of matches) {
    assert.ok(
      m[0].includes('target="_blank"'),
      `Open job posting link missing target="_blank": ${m[0]}`
    );
    assert.ok(
      m[0].includes('rel="noopener noreferrer"'),
      `Open job posting link missing rel="noopener noreferrer": ${m[0]}`
    );
  }
});
