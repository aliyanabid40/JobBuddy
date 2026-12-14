"use client";

/**
 * @file components/jobs/low-match-confirm-dialog.tsx
 * Confirmation dialog shown before AI auto-apply when a job match score is below 60%.
 */

import React from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AlertTriangle, Sparkles } from "lucide-react";

interface LowMatchConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  score: number;
  jobTitle: string;
  company: string;
  onConfirm: () => void;
}

export function LowMatchConfirmDialog({
  open,
  onOpenChange,
  score,
  jobTitle,
  company,
  onConfirm,
}: LowMatchConfirmDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-md rounded-2xl">
        <AlertDialogHeader className="space-y-2">
          <div className="flex items-center gap-2 text-warning font-bold text-sm">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Low Match Warning ({score}%)</span>
          </div>
          <AlertDialogTitle className="text-base font-bold text-foreground leading-snug">
            Low match ({score}%). Apply anyway?
          </AlertDialogTitle>
          <AlertDialogDescription className="text-xs text-muted-foreground leading-relaxed">
            Your profile match for <strong className="text-foreground">{jobTitle}</strong> at <strong className="text-foreground">{company}</strong> is below the recommended 60% threshold.
            Applying might consume 1 of your daily credits with a lower probability of recruiter response.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex-col-reverse sm:flex-row gap-2 pt-2">
          <AlertDialogCancel className="w-full sm:w-auto text-xs rounded-xl">
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            className="w-full sm:w-auto text-xs font-semibold rounded-xl bg-accent text-accent-foreground hover:bg-accent-hover flex items-center justify-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Apply Anyway</span>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
