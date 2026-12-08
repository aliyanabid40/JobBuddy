import "server-only";

import type { Page } from "@browserbasehq/stagehand";
import {
  observePageState,
  type PageObservation,
} from "../../automation/browserLayer.ts";

/** Capture a fresh DOM/scroll observation and a transient viewport screenshot. */
export async function observeApplyPage(page: Page): Promise<PageObservation> {
  return observePageState(page, {
    captureScreenshot: true,
    includeIframes: true,
  });
}
