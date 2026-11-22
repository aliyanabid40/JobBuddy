import type { Page } from "@browserbasehq/stagehand";

export async function timeAutomationCall<T>(
  label: string,
  action: () => Promise<T>
): Promise<T> {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  console.info(`[automation-timing] start label=${label} at=${startedAt}`);
  try {
    const result = await action();
    console.info(
      `[automation-timing] end label=${label} at=${new Date().toISOString()} ` +
        `durationMs=${Date.now() - started} outcome=ok`
    );
    return result;
  } catch (error) {
    console.info(
      `[automation-timing] end label=${label} at=${new Date().toISOString()} ` +
        `durationMs=${Date.now() - started} outcome=error`
    );
    throw error;
  }
}

export async function dumpPageStructure(page: Page): Promise<void> {
  try {
    const structure = await page.evaluate(() => {
      const visibleCount = (doc: Document) =>
        Array.from(doc.querySelectorAll("input, textarea, select")).filter((node) => {
          const input = node as HTMLInputElement;
          const style = doc.defaultView?.getComputedStyle(node);
          const rect = node.getBoundingClientRect();
          return input.type !== "hidden" && input.type !== "search" &&
            style?.display !== "none" && style?.visibility !== "hidden" &&
            rect.width > 0 && rect.height > 0;
        }).length;
      const frames = [{
        url: location.href,
        visibleControls: visibleCount(document),
        kind: "main",
      }];
      const iframeSources = Array.from(document.querySelectorAll("iframe")).map((frame) => {
        const src = frame.src || frame.getAttribute("src") || "";
        try {
          if (frame.contentDocument) {
            frames.push({
              url: frame.contentDocument.location.href,
              visibleControls: visibleCount(frame.contentDocument),
              kind: "iframe",
            });
            return { src, accessible: true };
          }
        } catch {}
        return { src, accessible: false };
      });
      return { frames, iframeSources };
    });
    console.info(`[automation-page-structure] ${JSON.stringify(structure)}`);
  } catch (error) {
    console.info(
      `[automation-page-structure] unavailable error=${
        error instanceof Error ? error.name : "unknown"
      }`
    );
  }
}
