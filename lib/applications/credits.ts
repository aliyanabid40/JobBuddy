import "server-only";

import { createAdminClient } from "../supabase/admin.ts";

export async function reserveApplicationCredit(input: {
  applicationId: string;
  userId: string;
  usageDate: string;
  dailyLimit: number;
}): Promise<boolean> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("reserve_application_credit", {
    p_application_id: input.applicationId,
    p_user_id: input.userId,
    p_usage_date: input.usageDate,
    p_daily_limit: input.dailyLimit,
  });

  if (error) {
    throw Object.assign(new Error(error.message), {
      code: error.code,
      details: error.details,
      hint: error.hint,
      stack: error.stack,
    });
  }
  return data === true;
}

export async function refundApplicationCredit(
  applicationId: string,
  userId: string
): Promise<boolean> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("refund_application_credit", {
    p_application_id: applicationId,
    p_user_id: userId,
  });

  if (error) {
    throw Object.assign(new Error(error.message), {
      code: error.code,
      details: error.details,
      hint: error.hint,
      stack: error.stack,
    });
  }
  return data === true;
}
