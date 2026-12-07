/** Stable Inngest event ID: repeated starts for one application deduplicate. */
export function applyStartEventId(applicationId: string): string {
  return `apply-run-${applicationId}`;
}
