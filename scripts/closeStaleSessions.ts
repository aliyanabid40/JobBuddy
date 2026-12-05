/**
 * @file scripts/closeStaleSessions.ts
 * Dev-only maintenance script (Phase 6, Part 1): list this project's RUNNING
 * Browserbase sessions and release them so no session is left running.
 *
 * Run:  node --env-file=.env.local scripts/closeStaleSessions.ts
 * (Node 24 strips TypeScript types natively — no build step required.)
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Browserbase from "@browserbasehq/sdk";

function loadEnvLocal(): void {
  if (process.env.BROWSERBASE_API_KEY && process.env.BROWSERBASE_PROJECT_ID) return;
  try {
    const content = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
    for (const line of content.split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (!match) continue;
      const [, key, rawValue] = match;
      if (process.env[key] !== undefined) continue;
      process.env[key] = rawValue.replace(/^["']|["']$/g, "");
    }
  } catch {
    // No .env.local present; rely on the process environment.
  }
}

async function main(): Promise<void> {
  loadEnvLocal();
  const apiKey = process.env.BROWSERBASE_API_KEY?.trim();
  const projectId = process.env.BROWSERBASE_PROJECT_ID?.trim();
  if (!apiKey || !projectId) {
    console.error("[closeStaleSessions] BROWSERBASE_API_KEY and BROWSERBASE_PROJECT_ID must be set.");
    process.exitCode = 1;
    return;
  }

  const browserbase = new Browserbase({ apiKey });
  const sessions = await browserbase.sessions.list({ status: "RUNNING" });
  const running = sessions.filter((session) => session.projectId === projectId);

  console.log(
    `[closeStaleSessions] ${running.length} RUNNING session(s) for this project (of ${sessions.length} total).`
  );

  let released = 0;
  for (const session of running) {
    try {
      await browserbase.sessions.update(session.id, { status: "REQUEST_RELEASE" });
      released += 1;
      console.log(`[closeStaleSessions] released ${session.id}`);
    } catch (error: unknown) {
      console.error(
        `[closeStaleSessions] could not release ${session.id}:`,
        error instanceof Error ? error.message : String(error)
      );
    }
  }

  console.log(`[closeStaleSessions] released ${released}/${running.length} session(s).`);
}

main().catch((error: unknown) => {
  console.error(
    "[closeStaleSessions] failed:",
    error instanceof Error ? error.message : String(error)
  );
  process.exitCode = 1;
});
