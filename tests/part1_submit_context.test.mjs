import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyAutomationFailure,
  classifyFailureReason,
} from "../lib/automation/failure.ts";
import {
  SubmitContextLoadError,
  withSubmitApplication,
} from "../lib/inngest/submitContext.ts";

const applicationId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";

test("submit context classifies a missing database column as db_error", async () => {
  const databaseError = {
    code: "42703",
    message: "column job_applications.filled_fields does not exist",
  };
  let loggedError;

  await assert.rejects(
    withSubmitApplication({
      applicationId,
      userId,
      load: async () => ({ data: null, error: databaseError }),
      resolve: async () => assert.fail("must not resolve after a DB error"),
      logDatabaseError: (id, error) => {
        loggedError = { id, error };
      },
    }),
    (error) => {
      assert.ok(error instanceof SubmitContextLoadError);
      assert.equal(error.failureReason, "db_error");
      assert.equal(classifyFailureReason(error, "load-submit-context"), "db_error");
      assert.equal(classifyAutomationFailure(error, "load-submit-context"), "UNKNOWN");
      const wrapped = new Error("[db_error] Supabase query failed.");
      assert.equal(classifyFailureReason(wrapped, "load-submit-context"), "db_error");
      assert.equal(classifyAutomationFailure(wrapped, "load-submit-context"), "UNKNOWN");
      return true;
    },
  );
  assert.deepEqual(loggedError, { id: applicationId, error: databaseError });
});

test("submit context reports application_not_found only for an empty successful query", async () => {
  await assert.rejects(
    withSubmitApplication({
      applicationId,
      userId,
      load: async () => ({ data: null, error: null }),
      resolve: async () => assert.fail("must not resolve when the row is absent"),
    }),
    (error) => {
      assert.ok(error instanceof SubmitContextLoadError);
      assert.equal(error.failureReason, "application_not_found");
      assert.match(error.message, new RegExp(applicationId));
      assert.equal(
        classifyFailureReason(error, "load-submit-context"),
        "application_not_found",
      );
      assert.equal(classifyAutomationFailure(error, "load-submit-context"), "UNKNOWN");
      return true;
    },
  );
});

test("submit context resolves and returns context for a valid application row", async () => {
  const application = { id: applicationId, user_id: userId, job_url: "https://jobs.example/apply" };
  const context = await withSubmitApplication({
    applicationId,
    userId,
    load: async () => ({ data: application, error: null }),
    resolve: async (row) => ({ applicationId: row.id, applyUrl: row.job_url }),
  });

  assert.deepEqual(context, {
    applicationId,
    applyUrl: "https://jobs.example/apply",
  });
});
