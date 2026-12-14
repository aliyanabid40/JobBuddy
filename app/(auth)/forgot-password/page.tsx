"use client";

import React, { useState, useEffect, useTransition } from "react";
import Link from "next/link";
import { Mail, ArrowRight, MailCheck, RefreshCw } from "lucide-react";
import { AuthInput } from "@/components/auth/AuthInput";
import { AuthButton } from "@/components/auth/AuthButton";
import { FormErrorBanner } from "@/components/auth/FormErrorBanner";
import { createClient } from "@/lib/supabase/client";

type Step = "request" | "sent";

export default function ForgotPasswordPage() {
  const [step, setStep] = useState<Step>("request");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isPending, startTransition] = useTransition();

  const supabase = createClient();

  // Cooldown countdown timer for resending the link
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => prev - 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  // Send a password reset link. The link lands on the auth callback so the
  // recovery code is exchanged for a session, then continues to
  // /reset-password where the user sets a new password.
  function sendResetLink(targetEmail: string) {
    return supabase.auth.resetPasswordForEmail(targetEmail, {
      redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
    });
  }

  // Step 1: Send the reset link to the entered email
  function handleSendLink(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail) {
      setError("Please enter your email address.");
      return;
    }

    startTransition(async () => {
      const { error: resetError } = await sendResetLink(trimmedEmail);
      if (resetError) {
        setError(resetError.message);
      } else {
        setStep("sent");
        setResendCooldown(45);
      }
    });
  }

  // Resend the reset link
  function handleResend() {
    if (resendCooldown > 0 || !email) return;
    setError(null);

    startTransition(async () => {
      const { error: resetError } = await sendResetLink(email.trim().toLowerCase());
      if (resetError) {
        setError(resetError.message);
      } else {
        setResendCooldown(45);
      }
    });
  }

  // Step 2: Link sent confirmation
  if (step === "sent") {
    return (
      <div className="w-full space-y-8 animate-fade-in">
        <div className="space-y-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft border border-accent-border text-accent-text">
            <MailCheck size={26} strokeWidth={2} />
          </div>
          <h1 className="text-balance font-display text-3xl font-semibold text-foreground tracking-tight leading-tight">
            Check your email
          </h1>
          <p className="text-muted-foreground font-medium leading-relaxed text-[15px]">
            We sent a password reset link to{" "}
            <span className="font-semibold text-foreground">{email}</span>. Click the
            link in the email to choose a new password.
          </p>
        </div>

        <FormErrorBanner message={error} />

        <div className="rounded-xl border border-border bg-card px-4 py-3 text-[13px] text-muted-foreground">
          Check your spam/junk folder if you don&apos;t see it within a minute.
        </div>

        <div className="flex flex-col items-center gap-3 pt-2 text-center text-sm">
          <button
            type="button"
            onClick={handleResend}
            disabled={resendCooldown > 0 || isPending}
            className="inline-flex items-center gap-1.5 font-semibold text-accent-text hover:underline disabled:opacity-50 disabled:no-underline cursor-pointer"
          >
            <RefreshCw size={14} className={resendCooldown > 0 ? "animate-spin" : ""} />
            {resendCooldown > 0
              ? `Resend link in ${resendCooldown}s`
              : "Didn't get the link? Resend"}
          </button>

          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowRight className="w-3.5 h-3.5 rotate-180" />
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  // Step 1: Request link screen
  return (
    <div className="w-full space-y-8 animate-fade-in">
      <div className="space-y-2">
        <h1 className="text-balance font-display text-3xl font-semibold text-foreground tracking-tight leading-tight">Forgot password?</h1>
        <p className="text-muted-foreground font-medium leading-relaxed text-[15px]">
          No worries. Enter your email and we&apos;ll send you a secure link to reset your password.
        </p>
      </div>

      <FormErrorBanner message={error} />

      <form onSubmit={handleSendLink} className="space-y-6">
        <AuthInput
          label="Email"
          name="email"
          type="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoFocus
          autoComplete="email"
          icon={<Mail size={20} strokeWidth={1.5} />}
        />

        <AuthButton type="submit" isLoading={isPending} showArrow className="h-[52px] text-[15px]">
          Send Reset Link
        </AuthButton>
      </form>

      <div className="text-center pt-2">
        <Link
          href="/login"
          className="inline-flex items-center gap-2 text-sm font-bold text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowRight className="w-4 h-4 rotate-180" />
          Back to sign in
        </Link>
      </div>
    </div>
  );
}
