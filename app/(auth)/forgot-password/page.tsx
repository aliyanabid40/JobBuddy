"use client";

import React, { useState, useEffect, useTransition } from "react";
import Link from "next/link";
import { Mail, Lock, KeyRound, ArrowRight, CheckCircle2, RefreshCw } from "lucide-react";
import { AuthInput } from "@/components/auth/AuthInput";
import { AuthButton } from "@/components/auth/AuthButton";
import { FormErrorBanner } from "@/components/auth/FormErrorBanner";
import { PasswordStrengthMeter } from "@/components/auth/PasswordStrengthMeter";
import { createClient } from "@/lib/supabase/client";

type Step = "request" | "verify" | "success";

export default function ForgotPasswordPage() {
  const [step, setStep] = useState<Step>("request");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isPending, startTransition] = useTransition();

  const [strength, setStrength] = useState(0);
  const [strengthHint, setStrengthHint] = useState("Use 8+ characters with a number and a symbol");

  const supabase = createClient();

  // Cooldown countdown timer for resending code
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => prev - 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const calculateStrength = (pwd: string) => {
    let score = 0;
    if (!pwd) return 0;
    if (pwd.length >= 8) score += 1;
    if (/[0-9]/.test(pwd)) score += 1;
    if (/[a-z]/.test(pwd) && /[A-Z]/.test(pwd)) score += 1;
    if (/[^A-Za-z0-9]/.test(pwd)) score += 1;
    return score;
  };

  const handlePasswordChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setPassword(val);
    const score = calculateStrength(val);
    setStrength(score);
    if (score >= 4) {
      setStrengthHint("Strong password. You're good to go");
    } else {
      setStrengthHint("Use 8+ characters with a number and a symbol");
    }
  };

  // Step 1: Send OTP verification code to email
  async function handleSendCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail) {
      setError("Please enter your email address.");
      return;
    }

    startTransition(async () => {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
        redirectTo: `${window.location.origin}/reset-password`,
      });

      if (resetError) {
        setError(resetError.message);
      } else {
        setStep("verify");
        setResendCooldown(45);
      }
    });
  }

  // Resend code action
  async function handleResendCode() {
    if (resendCooldown > 0 || !email) return;
    setError(null);

    startTransition(async () => {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
        redirectTo: `${window.location.origin}/reset-password`,
      });

      if (resetError) {
        setError(resetError.message);
      } else {
        setResendCooldown(45);
      }
    });
  }

  // Step 2: Verify code and reset password
  async function handleVerifyAndReset(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const trimmedCode = code.trim();
    if (!trimmedCode) {
      setError("Please enter the verification code sent to your email.");
      return;
    }

    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    startTransition(async () => {
      // 1. Verify OTP with Supabase recovery type
      const { error: otpError } = await supabase.auth.verifyOtp({
        email: email.trim().toLowerCase(),
        token: trimmedCode,
        type: "recovery",
      });

      if (otpError) {
        setError(
          otpError.message.includes("Token has expired") || otpError.message.includes("invalid")
            ? "Invalid or expired verification code. Please check your email or request a new code."
            : otpError.message
        );
        return;
      }

      // 2. Set new password
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        setError(updateError.message);
      } else {
        // Sign out temporary recovery session so user can cleanly sign in
        await supabase.auth.signOut();
        setStep("success");
      }
    });
  }

  // Step 3: Success Screen
  if (step === "success") {
    return (
      <div className="w-full space-y-8 text-center animate-in fade-in duration-300">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-accent-soft border border-accent-border text-accent-text">
          <CheckCircle2 size={36} strokeWidth={2} />
        </div>

        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-foreground">Password reset complete</h1>
          <p className="text-muted-foreground font-medium leading-relaxed max-w-sm mx-auto">
            Your password has been successfully updated. You can now sign in with your new credentials.
          </p>
        </div>

        <div className="pt-2">
          <Link
            href="/login?message=password_reset_success"
            className="inline-flex w-full h-[52px] items-center justify-center gap-2 rounded-xl bg-accent px-5 text-[15px] font-semibold text-accent-foreground hover:bg-accent-hover transition-colors shadow-sm"
          >
            <span>Sign in to JobBuddy</span>
            <ArrowRight size={18} />
          </Link>
        </div>
      </div>
    );
  }

  // Step 2: Code Verification + Set New Password
  if (step === "verify") {
    return (
      <div className="w-full space-y-8 animate-in fade-in duration-300">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-foreground leading-tight">Verify &amp; Reset</h1>
          <p className="text-muted-foreground font-medium leading-relaxed text-[15px]">
            We sent a verification code to{" "}
            <span className="font-semibold text-foreground">{email}</span>. Enter the code and choose a new password.
          </p>
        </div>

        <FormErrorBanner message={error} />

        <form onSubmit={handleVerifyAndReset} className="space-y-5">
          <AuthInput
            label="Verification Code"
            name="code"
            type="text"
            placeholder="Enter 6-digit code from email"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            autoFocus
            icon={<KeyRound size={20} strokeWidth={1.5} />}
            helperText="Check your spam/junk folder if you don't see it within a minute"
          />

          <div className="space-y-2">
            <AuthInput
              label="New Password"
              name="password"
              type="password"
              placeholder="Create a strong password"
              value={password}
              onChange={handlePasswordChange}
              required
              autoComplete="new-password"
              icon={<Lock size={20} strokeWidth={1.5} />}
            />
            <PasswordStrengthMeter score={strength} hintText={strengthHint} />
          </div>

          <AuthInput
            label="Confirm Password"
            name="confirm_password"
            type="password"
            placeholder="Re-enter your new password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            autoComplete="new-password"
            icon={<Lock size={20} strokeWidth={1.5} />}
          />

          <AuthButton type="submit" isLoading={isPending} showArrow className="h-[52px] text-[15px]">
            Reset Password
          </AuthButton>
        </form>

        <div className="flex flex-col items-center gap-3 pt-2 text-center text-sm">
          <button
            type="button"
            onClick={handleResendCode}
            disabled={resendCooldown > 0 || isPending}
            className="inline-flex items-center gap-1.5 font-semibold text-accent-text hover:underline disabled:opacity-50 disabled:no-underline cursor-pointer"
          >
            <RefreshCw size={14} className={resendCooldown > 0 ? "animate-spin" : ""} />
            {resendCooldown > 0 ? `Resend code in ${resendCooldown}s` : "Didn't get a code? Resend"}
          </button>

          <button
            type="button"
            onClick={() => {
              setStep("request");
              setError(null);
            }}
            className="text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            ← Use a different email address
          </button>
        </div>
      </div>
    );
  }

  // Step 1: Request Code Screen
  return (
    <div className="w-full space-y-8 animate-in fade-in duration-300">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold text-foreground leading-tight">Forgot password?</h1>
        <p className="text-muted-foreground font-medium leading-relaxed text-[15px]">
          No worries. Enter your email and we&apos;ll send you a real-time verification code to reset your password.
        </p>
      </div>

      <FormErrorBanner message={error} />

      <form onSubmit={handleSendCode} className="space-y-6">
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
          Send Verification Code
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
