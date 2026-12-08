"use client";

/**
 * @file components/applications/missing-info-dialog.tsx
 * Missing Information Dialog (Phase 6, Part 3).
 *
 * Renders all missing fields in a single scrollable form with typed inputs,
 * AI draft suggestions for open text, sensitive field protection,
 * and "Remember my answers" persistence.
 */

import React, { useState } from "react";
import Link from "next/link";
import {
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/components/ui/toast";
import { SmartText } from "@/components/ui/smart-text";
import {
  getFieldDisplayLabel,
  isSensitiveField,
  isResumeField,
} from "@/lib/applications/mapProfileToFields";
import { hasUserProvidedAnswer } from "@/lib/applications/answer-validation";
import type { FieldMapping } from "@/lib/automation-types";
import { shortenJobTitle } from "@/lib/text/smartText";

export interface MissingInfoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  applicationId: string;
  jobTitle?: string | null;
  company?: string | null;
  missingFields: FieldMapping[];
  onSaved?: () => void;
}

type AnswerValue = string | boolean | string[];

function makeInitialAnswers(fields: FieldMapping[]): Record<string, AnswerValue> {
  const initial: Record<string, AnswerValue> = {};
  for (const field of fields) {
    if (field.fieldType === "checkbox" && field.options && field.options.length > 1) {
      initial[field.fieldKey] = [];
    } else if (field.fieldType === "checkbox") {
      initial[field.fieldKey] = false;
    } else {
      initial[field.fieldKey] = field.value || "";
    }
  }
  return initial;
}

export function MissingInfoDialog({
  open,
  onOpenChange,
  applicationId,
  jobTitle,
  company,
  missingFields,
  onSaved,
}: MissingInfoDialogProps) {
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>(() =>
    makeInitialAnswers(missingFields)
  );
  const [activeMissingFields, setActiveMissingFields] = useState(missingFields);
  const [remember, setRemember] = useState(true);
  const [loadingSuggestions, setLoadingSuggestions] = useState<Record<string, boolean>>({});
  const [suggestedFields, setSuggestedFields] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleInputChange = (fieldKey: string, val: AnswerValue) => {
    setAnswers((prev) => ({ ...prev, [fieldKey]: val }));
    setSaveError(null);
    if (validationErrors[fieldKey]) {
      setValidationErrors((prev) => {
        const next = { ...prev };
        delete next[fieldKey];
        return next;
      });
    }
  };

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setActiveMissingFields(missingFields);
      setAnswers(makeInitialAnswers(missingFields));
      setValidationErrors({});
      setSaveSuccess(false);
      setSaveError(null);
      setSuggestedFields(new Set());
      setRemember(true);
    }
    onOpenChange(nextOpen);
  };

  const handleRequestSuggestion = async (field: FieldMapping) => {
    setLoadingSuggestions((prev) => ({ ...prev, [field.fieldKey]: true }));
    try {
      const res = await fetch(`/api/applications/${applicationId}/suggest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: field.label,
          category: field.category,
        }),
      });
      const data = await res.json();
      if (data.ok && data.suggestion) {
        handleInputChange(field.fieldKey, data.suggestion);
        setSuggestedFields((previous) => new Set(previous).add(field.fieldKey));
        toast.add({
          type: "info",
          title: "AI suggestion applied",
          description: "Review and edit the suggested response as needed.",
        });
      } else {
        toast.add({
          type: "error",
          title: "Suggestion unavailable",
          description: data.error || "Could not generate an AI draft for this question.",
        });
      }
    } catch {
      toast.add({
        type: "error",
        title: "Network error",
        description: "Failed to load suggestion. Please type your response.",
      });
    } finally {
      setLoadingSuggestions((prev) => ({ ...prev, [field.fieldKey]: false }));
    }
  };

  const handleSaveAndContinue = async () => {
    if (activeMissingFields.length === 0) {
      onOpenChange(false);
      onSaved?.();
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      // Resume/CV fields are handled automatically from the user's uploaded resume —
      // never include them in the user-answer payload sent to the server.
      const nonResumeFields = activeMissingFields.filter(
        (field) =>
          !isResumeField({
            label: field.label,
            type: field.fieldType,
            category: field.category,
          })
      );
      const payloadAnswers = nonResumeFields
        .filter((field) =>
          hasUserProvidedAnswer(answers[field.fieldKey], field.fieldType)
        )
        .map((field) => {
          const currentVal = answers[field.fieldKey];
          return {
          fieldKey: field.fieldKey,
          label: getFieldDisplayLabel(field.fieldKey, field.label),
          category: field.category ?? null,
          fieldType: field.fieldType,
          value: currentVal ?? "",
        };
        });

      const res = await fetch(`/api/applications/${applicationId}/answers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answers: payloadAnswers,
          remember,
        }),
      });

      const data = await res.json();
      if (res.ok && data.ok) {
        if (data.complete === false) {
          const remainingKeys = new Set<string>(data.remainingFieldKeys ?? []);
          const remainingFields = activeMissingFields.filter((field) =>
            remainingKeys.has(field.fieldKey)
          );
          setActiveMissingFields(remainingFields);
          setAnswers((previous) =>
            Object.fromEntries(
              remainingFields.map((field) => [field.fieldKey, previous[field.fieldKey] ?? ""])
            )
          );
          setValidationErrors(data.invalidAnswers ?? {});
          toast.add({
            type: "success",
            title: "Answers saved",
            description: `${data.remainingCount} required answer(s) remain. Your saved answers were kept.`,
          });
          return;
        }

        setSaveSuccess(true);
        toast.add({
          type: "success",
          title: "Answers saved!",
          description: "Your application is resuming automation.",
        });
        setTimeout(() => {
          onOpenChange(false);
          onSaved?.();
        }, 800);
      } else {
        const errorMessage = data.error || "Please try again.";
        if (data.invalidAnswers) setValidationErrors(data.invalidAnswers);
        setSaveError(errorMessage);
        toast.add({
          type: "error",
          title: "Failed to save answers",
          description: errorMessage,
        });
      }
    } catch {
      const errorMessage = "Could not save answers. Check your connection and try again.";
      setSaveError(errorMessage);
      toast.add({
        type: "error",
        title: "Network error",
        description: errorMessage,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="box-border flex w-[min(560px,calc(100vw-32px))] max-w-none min-w-0 max-h-[90dvh] flex-col gap-4 overflow-hidden rounded-3xl border border-border bg-card p-6 [&>*]:box-border [&>*]:w-full [&>*]:min-w-0"
      >
        <DialogHeader showCloseButton className="w-full min-w-0 shrink-0 flex-row items-center border-b border-border bg-card-elevated p-0 pb-4">
          <div className="min-w-0 flex-1">
            <DialogTitle className="min-w-0 text-lg font-bold text-foreground">
              <SmartText text={shortenJobTitle(jobTitle?.trim() || "Complete your application", company ?? undefined)} lines={2} className="block" />
            </DialogTitle>
            <DialogDescription className="min-w-0 text-xs text-muted-foreground">
              <SmartText text={`${company?.trim() || "Company"} • Complete the required application questions`} lines={1} className="block" />
            </DialogDescription>
          </div>
        </DialogHeader>

        {/* Scrollable Form Body */}
        <div className="box-border min-h-0 w-full min-w-0 flex-1 space-y-6 overflow-y-auto overflow-x-hidden">
          {activeMissingFields.length === 0 ? (
            <div className="text-center py-8 text-xs text-muted-foreground">
              No additional answers needed for this application.
            </div>
          ) : (
            activeMissingFields.map((field) => {
              const value = answers[field.fieldKey];
              const inputId = `missing-${field.fieldKey.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
              const hasChoiceOptions =
                (field.fieldType === "radio" && Boolean(field.options && field.options.length > 0)) ||
                (field.fieldType === "checkbox" && Boolean(field.options && field.options.length > 1));
              const labelTargetId = hasChoiceOptions ? `${inputId}-0` : inputId;
              const displayLabel = getFieldDisplayLabel(field.fieldKey, field.label);
              const isSensitive = isSensitiveField(field.label, field.category);
              const error = validationErrors[field.fieldKey];
              const isTextLike =
                field.fieldType === "textarea" ||
                field.fieldType === "text" ||
                !field.fieldType;

              return (
                <div
                  key={field.fieldKey}
                  className="box-border min-w-0 space-y-2 rounded-xl border border-border bg-card p-4 transition-colors"
                >
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <label htmlFor={labelTargetId} className="min-w-0 break-words text-xs font-semibold text-foreground leading-snug [overflow-wrap:anywhere]">
                      {displayLabel}
                      {field.required && (
                        <span className="text-destructive ml-2 text-[10px]">Required</span>
                      )}
                    </label>

                    {/* AI Suggestion button for non-sensitive text fields */}
                    {isTextLike && !isSensitive && (
                      <button
                        type="button"
                        onClick={() => handleRequestSuggestion(field)}
                        disabled={loadingSuggestions[field.fieldKey]}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent-text hover:text-accent-hover transition-colors shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {loadingSuggestions[field.fieldKey] ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Sparkles className="w-3 h-3 text-accent" />
                        )}
                        <span>AI Suggest</span>
                      </button>
                    )}
                  </div>

                  {suggestedFields.has(field.fieldKey) && (
                    <p className="text-[11px] text-accent-text" role="status">
                      AI suggested, please review and edit before continuing.
                    </p>
                  )}

                  {/* Input Rendering per fieldType */}
                  {/* 1. Textarea */}
                  {field.fieldType === "textarea" ? (
                    <Textarea
                      id={inputId}
                      rows={3}
                      required={field.required}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? `${inputId}-error` : undefined}
                      value={typeof value === "string" ? value : ""}
                      onChange={(e) => handleInputChange(field.fieldKey, e.target.value)}
                      placeholder="Type your response..."
                      className="text-xs rounded-lg border-border bg-muted/40 focus:bg-card"
                    />
                  ) : null}

                  {/* 2. Select Dropdown */}
                  {field.fieldType === "select" && field.options && field.options.length > 0 ? (
                    <select
                      id={inputId}
                      value={typeof value === "string" ? value : ""}
                      required={field.required}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? `${inputId}-error` : undefined}
                      onChange={(e) => handleInputChange(field.fieldKey, e.target.value)}
                      className="w-full h-9 rounded-lg border border-border bg-muted/40 px-3 text-xs text-foreground focus:bg-card focus:outline-none focus:ring-1 focus:ring-accent"
                    >
                      <option value="">Select an option...</option>
                      {field.options.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : null}

                  {/* 3. Radio Group */}
                  {field.fieldType === "radio" && field.options && field.options.length > 0 ? (
                    <div className="space-y-1.5 pt-1">
                      {field.options.map((opt, index) => (
                        <label
                          key={opt}
                          className="flex min-w-0 items-center gap-2.5 text-xs text-foreground cursor-pointer rounded-lg p-1.5 hover:bg-muted/50"
                        >
                          <input
                            id={`${inputId}-${index}`}
                            type="radio"
                            name={`radio-${field.fieldKey}`}
                            value={opt}
                            checked={value === opt}
                            required={field.required && index === 0}
                            aria-invalid={Boolean(error)}
                            aria-describedby={error ? `${inputId}-error` : undefined}
                            onChange={() => handleInputChange(field.fieldKey, opt)}
                            className="size-4 accent-accent"
                          />
                          <span className="min-w-0 break-words [overflow-wrap:anywhere]">{opt}</span>
                        </label>
                      ))}
                    </div>
                  ) : null}

                  {/* 3b. Radio without options — fall back to a free-text answer */}
                  {field.fieldType === "radio" && (!field.options || field.options.length === 0) ? (
                    <Input
                      id={inputId}
                      type="text"
                      required={field.required}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? `${inputId}-error` : undefined}
                      value={typeof value === "string" ? value : ""}
                      onChange={(e) => handleInputChange(field.fieldKey, e.target.value)}
                      placeholder="Type your response..."
                      className="text-xs rounded-lg border-border bg-muted/40 focus:bg-card h-9"
                    />
                  ) : null}

                  {/* 4. Single Checkbox / Toggle */}
                  {field.fieldType === "checkbox" && (!field.options || field.options.length <= 1) ? (
                    <label className="flex items-center gap-2.5 text-xs text-foreground cursor-pointer pt-1">
                      <Checkbox
                        id={inputId}
                        checked={Boolean(value)}
                        aria-invalid={Boolean(error)}
                        aria-describedby={error ? `${inputId}-error` : undefined}
                        onCheckedChange={(checked) => handleInputChange(field.fieldKey, Boolean(checked))}
                      />
                      <span>I agree / confirm</span>
                    </label>
                  ) : null}

                  {/* 5. Multi Checkbox */}
                  {field.fieldType === "checkbox" && field.options && field.options.length > 1 ? (
                    <div className="space-y-1.5 pt-1">
                      {field.options.map((opt, index) => {
                        const arr: string[] = Array.isArray(value) ? value : [];
                        const checked = arr.includes(opt);
                        return (
                          <label
                            key={opt}
                            className="flex items-center gap-2.5 text-xs text-foreground cursor-pointer rounded-lg p-1.5 hover:bg-muted/50"
                          >
                            <Checkbox
                              id={`${inputId}-${index}`}
                              checked={checked}
                              aria-invalid={Boolean(error)}
                              aria-describedby={error ? `${inputId}-error` : undefined}
                              onCheckedChange={(c) => {
                                const next = c ? [...arr, opt] : arr.filter((x) => x !== opt);
                                handleInputChange(field.fieldKey, next);
                              }}
                            />
                            <span className="min-w-0 break-words [overflow-wrap:anywhere]">{opt}</span>
                          </label>
                        );
                      })}
                    </div>
                  ) : null}

                  {/* 6. File / Resume Upload Handler */}
                  {isResumeField({
                    label: field.label,
                    type: field.fieldType,
                    category: field.category,
                  }) ? (
                    <div className="rounded-xl border border-border bg-muted/40 p-3.5 space-y-2">
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        Your uploaded resume from JobBuddy will be automatically attached when the application submits. If you want to view or upload a different resume, visit the Resume page.
                      </p>
                      <Link
                        href="/dashboard/resume"
                        target="_blank"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
                      >
                        <span>Manage Resume in Dashboard</span>
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    </div>
                  ) : null}

                  {/* 7. Standard input (text, email, tel, number, date, url) */}
                  {field.fieldType !== "textarea" &&
                    field.fieldType !== "select" &&
                    field.fieldType !== "radio" &&
                    field.fieldType !== "checkbox" &&
                    !isResumeField({
                      label: field.label,
                      type: field.fieldType,
                      category: field.category,
                    }) ? (
                    <Input
                      id={inputId}
                      type={
                        field.fieldType === "email"
                          ? "email"
                          : field.fieldType === "tel"
                            ? "tel"
                            : field.fieldType === "number"
                              ? "number"
                              : field.fieldType === "date"
                                ? "date"
                                : field.fieldType === "url"
                                  ? "url"
                                  : "text"
                      }
                      required={field.required}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? `${inputId}-error` : undefined}
                      value={typeof value === "string" ? value : ""}
                      onChange={(e) => handleInputChange(field.fieldKey, e.target.value)}
                      placeholder={`Enter ${displayLabel.toLowerCase()}...`}
                      className="text-xs rounded-lg border-border bg-muted/40 focus:bg-card h-9"
                    />
                  ) : null}

                  {/* Validation Error */}
                  {error && (
                    <p id={`${inputId}-error`} role="alert" className="text-[11px] text-destructive flex items-center gap-1 font-medium">
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span>{error}</span>
                    </p>
                  )}
                </div>
              );
            })
          )}

          {/* Remember my answers checkbox */}
          <div className="flex items-center gap-2.5 pt-2 border-t border-border">
            <Checkbox
              id="remember-answers"
              checked={remember}
              onCheckedChange={(checked) => setRemember(Boolean(checked))}
            />
            <label
              htmlFor="remember-answers"
              className="text-xs text-foreground font-medium cursor-pointer"
            >
              Remember my answers for future applications
            </label>
          </div>
        </div>

        {/* Footer */}
        {saveError && (
          <p role="alert" className="shrink-0 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {saveError}
          </p>
        )}
        <DialogFooter className="box-border flex w-full min-w-0 shrink-0 flex-col-reverse flex-wrap items-stretch justify-end gap-3 border-t border-border bg-card pt-4 sm:flex-row sm:items-center">
          {activeMissingFields.length === 0 ? (
            <Button
              type="button"
              onClick={() => onOpenChange(false)}
              className="w-full min-w-0 rounded-xl bg-accent text-xs font-semibold text-accent-foreground hover:bg-accent-hover sm:w-auto"
            >
              Close
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpenChange(false)}
                className="w-full min-w-0 text-xs text-muted-foreground hover:text-foreground sm:w-auto"
              >
                Cancel
              </Button>

              <Button
                type="button"
                onClick={handleSaveAndContinue}
                disabled={saving || saveSuccess}
                className="w-full min-w-0 rounded-xl bg-accent text-xs font-semibold text-accent-foreground hover:bg-accent-hover sm:w-auto"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                    Saving answers...
                  </>
                ) : saveSuccess ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1.5 text-accent-foreground" />
                    Saved! Resuming...
                  </>
                ) : (
                  "Fill Missing Data"
                )}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
