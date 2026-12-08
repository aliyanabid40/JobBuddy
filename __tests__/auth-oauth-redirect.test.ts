/**
 * @jest-environment node
 *
 * Behavioural tests for the OAuth redirect plumbing. The Node environment is
 * used (rather than the default jsdom) because `next/server` relies on the
 * Fetch API globals that Node provides natively.
 */
import { NextRequest } from "next/server";

// The callback route imports the Supabase server client, which needs env vars
// and Next request context. Stub it so we only exercise our redirect logic.
jest.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      exchangeCodeForSession: async () => ({ error: null }),
    },
  }),
}));

import { proxy } from "../proxy";
import { GET as callbackGET } from "../app/auth/callback/route";

describe("OAuth callback safety net (proxy)", () => {
  it('redirects a stray ?code on "/" to /auth/callback', async () => {
    const request = new NextRequest(
      "http://localhost:3000/?code=abc123&next=%2Fdashboard"
    );

    const response = await proxy(request);

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/auth/callback");
    expect(location.searchParams.get("code")).toBe("abc123");
    expect(location.searchParams.get("next")).toBe("/dashboard");
  });

  it("does not intercept /auth/callback itself", async () => {
    const request = new NextRequest(
      "http://localhost:3000/auth/callback?code=abc123"
    );

    const response = await proxy(request);

    expect(response.headers.get("location")).toBeNull();
  });
});

describe("callback next validation", () => {
  it("rejects an unsafe next (protocol-relative //host)", async () => {
    const request = new NextRequest(
      "http://localhost:3000/auth/callback?code=abc123&next=%2F%2Fevil.com"
    );

    const response = await callbackGET(request);

    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/dashboard"
    );
  });

  it("rejects an absolute URL next", async () => {
    const request = new NextRequest(
      "http://localhost:3000/auth/callback?code=abc123&next=" +
        encodeURIComponent("https://evil.com")
    );

    const response = await callbackGET(request);

    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/dashboard"
    );
  });

  it("keeps a safe relative next", async () => {
    const request = new NextRequest(
      "http://localhost:3000/auth/callback?code=abc123&next=%2Fjobs"
    );

    const response = await callbackGET(request);

    expect(response.headers.get("location")).toBe("http://localhost:3000/jobs");
  });
});
