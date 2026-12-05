export type SubmitContextFailureReason = "db_error" | "application_not_found";

export interface SubmitApplicationRow {
  user_id: string;
  job_id?: string | null;
  job_url?: string | null;
  canonical_apply_url?: string | null;
  platform?: string | null;
  job_title?: string | null;
  company?: string | null;
  detected_fields?: unknown;
  field_mappings?: unknown;
  filled_fields?: unknown;
  browserbase_session_id?: string | null;
}

export class SubmitContextLoadError extends Error {
  readonly failureReason: SubmitContextFailureReason;

  constructor(reason: SubmitContextFailureReason, applicationId: string) {
    const message =
      reason === "db_error"
        ? `db_error: Could not load application data for ${applicationId}.`
        : `application_not_found: Application ${applicationId} was not found.`;
    super(message);
    this.name = "SubmitContextLoadError";
    this.failureReason = reason;
  }
}

export async function withSubmitApplication<
  TApplication extends { user_id: string },
  TContext,
>(params: {
  applicationId: string;
  userId: string;
  load: () => Promise<{ data: TApplication | null; error: unknown }>;
  resolve: (application: TApplication) => Promise<TContext>;
  logDatabaseError?: (applicationId: string, error: unknown) => void;
}): Promise<TContext> {
  const { data, error } = await params.load();
  if (error) {
    if (params.logDatabaseError) {
      params.logDatabaseError(params.applicationId, error);
    } else {
      console.error("[submit] load-submit-context Supabase query failed", {
        applicationId: params.applicationId,
        error,
      });
    }
    throw new SubmitContextLoadError("db_error", params.applicationId);
  }
  if (!data) {
    throw new SubmitContextLoadError("application_not_found", params.applicationId);
  }
  if (data.user_id !== params.userId) {
    throw new Error("Application ownership mismatch.");
  }
  return params.resolve(data);
}
