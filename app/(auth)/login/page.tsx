"use client";

import React, { Suspense, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Mail, Lock, CheckCircle2 } from "lucide-react";
import { signIn } from "@/features/auth/actions";
import { AuthInput } from "@/components/auth/AuthInput";
import { AuthButton } from "@/components/auth/AuthButton";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { Divider } from "@/components/auth/Divider";
import { FormErrorBanner } from "@/components/auth/FormErrorBanner";
import { Checkbox } from "@/components/ui/checkbox";
import { createClient } from "@/lib/supabase/client";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get("next") ?? "/dashboard";
  const errorParam = searchParams.get("error");
  const resetSuccess = searchParams.get("message") === "password_reset_success";

  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Prefetch the post-login destination so it renders instantly after auth.
  useEffect(() => {
    router.prefetch("/dashboard");
  }, [router]);

  // A "sign-in failed" hint can arrive on the URL after an OAuth round trip.
  // If the login actually succeeded, a session cookie is present — in that case
  // forward the user to their destination instead of showing a false failure.
  // Otherwise keep the hint and strip the param so a refresh or back-navigation
  // can never resurface a stale error.
  useEffect(() => {
    if (errorParam !== "oauth_failed") return;

    setError("Google sign-in failed. Please try again.");

    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (cancelled) return;

      if (user) {
        router.replace(next);
        return;
      }

      const params = new URLSearchParams(searchParams.toString());
      params.delete("error");
      const query = params.toString();
      router.replace(query ? `/login?${query}` : "/login");
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errorParam]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    // Remove error from URL if present
    if (searchParams.has("error")) {
      router.replace("/login");
    }
    const formData = new FormData(e.currentTarget);
    formData.append("next", next);

    startTransition(async () => {
      const result = await signIn(formData);
      if (result && !result.ok) {
        if (result.error?.includes("Invalid login credentials")) {
          setError("We couldn't sign you in. Your email or password doesn't look right. Check your details and try again.");
        } else {
          setError(result.error ?? "Sign-in failed.");
        }
      }
    });
  }

  return (
    <div className="w-full space-y-8">
      {/* Title block */}
      <div className="space-y-2">
        <h1 className="text-balance font-display text-[32px] font-semibold text-foreground tracking-tight">
          Welcome back
        </h1>
        <p className="text-muted-foreground text-[15px] font-medium opacity-80">
          Your next opportunity is waiting. Let&apos;s get to it.
        </p>
      </div>

      {resetSuccess && (
        <div className="flex items-center gap-2.5 p-3.5 text-[14px] font-medium rounded-xl bg-accent-soft border border-accent-border text-accent-text animate-fade-in">
          <CheckCircle2 size={18} className="shrink-0" />
          <span>Password reset successfully! Please sign in with your new password.</span>
        </div>
      )}

      <FormErrorBanner message={error} />

      <div className="space-y-6">
        <GoogleButton
          next={next}
          onError={(msg) => {
            if (msg === "") {
              setError(null);
              // Remove error from URL if present when starting a new attempt
              if (searchParams.has("error")) {
                router.replace("/login");
              }
            } else {
              setError(msg || "Google sign-in failed. Please try again.");
            }
          }}
        />

        <Divider>or continue with email</Divider>

        <form onSubmit={handleSubmit} className="space-y-6">
          <AuthInput
            label="Email"
            name="email"
            type="email"
            placeholder="you@example.com"
            autoComplete="email"
            autoFocus
            required
            icon={<Mail size={20} strokeWidth={1.5} />}
          />

          <div className="space-y-2">
            <div className="flex justify-between items-center mb-1">
              <label className="text-[14px] font-semibold text-foreground">Password</label>
              <Link
                href="/forgot-password"
                className="text-[13px] font-bold text-accent-text hover:underline"
              >
                Forgot password?
              </Link>
            </div>
            <AuthInput
              label=""
              name="password"
              type="password"
              placeholder="Enter your password"
              autoComplete="current-password"
              required
              icon={<Lock size={20} strokeWidth={1.5} />}
            />
          </div>

          <div className="flex items-center space-x-3 py-1">
            <Checkbox 
              id="remember" 
              name="remember" 
            />
            <label
              htmlFor="remember"
              className="text-[13px] font-medium text-muted-foreground cursor-pointer"
            >
              Remember me
            </label>
          </div>

          <AuthButton type="submit" isLoading={isPending} showArrow className="h-[52px] text-[15px]">
            Sign in
          </AuthButton>
        </form>

        <div className="space-y-6">
          <p className="text-[14px] text-muted-foreground font-medium">
            New to JobBuddy?{" "}
            <Link
              href="/signup"
              className="text-accent-text font-bold hover:underline"
            >
              Create account
            </Link>
          </p>
          
          <div className="space-y-4">
            <p className="text-[12px] text-muted-foreground opacity-80">
              Your job search, always private and secure.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="h-96 flex items-center justify-center"><div className="w-8 h-8 border-4 border-accent border-t-transparent rounded-full animate-spin" /></div>}>
      <LoginForm />
    </Suspense>
  );
}
