/**
 * @file lib/apply/credits.ts
 * Exactly-once credit refund wrapper. The underlying RPC `refund_application_credit`
 * is idempotent, but we add a guard so the failure handler never double-refunds
 * even if Inngest redelivers.
 */

import { refundApplicationCredit as refundCreditRpc } from "../applications/credits.ts";
import { createAdminClient } from "../supabase/admin.ts";
import { refundOnce } from "./refundOnce.ts";

/**
 * Refund the application credit exactly once. Checks `credit_refunded_at`
 * before calling the RPC; if already refunded, returns false without re-calling.
 */
export async function refundCreditExactlyOnce(
  applicationId: string,
  userId: string
): Promise<boolean> {
  return refundOnce({
    hasAlreadyRefunded: async () => {
      const supabase = createAdminClient();
      const { data, error } = await supabase
        .from("job_applications")
        .select("credit_refunded_at")
        .eq("id", applicationId)
        .maybeSingle();

      if (error) {
        throw new Error(
          `Could not check credit refund status for ${applicationId}: ${error.message}`
        );
      }
      if (!data) {
        throw new Error(
          `Could not refund credit: application ${applicationId} was not found.`
        );
      }
      return Boolean(
        (data as { credit_refunded_at: string | null }).credit_refunded_at
      );
    },
    refund: () => refundCreditRpc(applicationId, userId),
  });
}
