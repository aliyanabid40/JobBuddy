import "server-only";

import type { Page, Stagehand, StagehandBrowser } from "@browserbasehq/stagehand";
import type { DetectedPlatform } from "../../automation-types.ts";
import {
  ensureApplicationForm,
  type EnsureApplicationFormResult,
} from "../../automation/ensureApplicationForm.ts";
import type { CookieBannerOutcome } from "../../automation/dismissCookieBanner.ts";

export async function resolveApplyForm(options: {
  page: Page;
  platform: DetectedPlatform;
  jobUrl: string;
  browser: StagehandBrowser;
  stagehand: Stagehand;
  onCookieBanner?: (outcome: CookieBannerOutcome) => Promise<void>;
}): Promise<EnsureApplicationFormResult> {
  return ensureApplicationForm(options.page, options.platform, options.jobUrl, {
    browser: options.browser,
    stagehand: options.stagehand,
    onCookieBanner: options.onCookieBanner,
  });
}
