"use client";

/**
 * @file components/profile/saved-answers-manager.tsx
 * Manage reusable saved questionnaire answers (Phase 6, Part 3).
 */

import React, { useState, useEffect } from "react";
import { Trash2, Edit3, Check, X, BookmarkCheck, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";

interface SavedAnswerItem {
  id: string;
  field_key: string;
  category: string | null;
  label: string;
  answer: any;
  updated_at: string;
}

export function SavedAnswersManager() {
  const [answers, setAnswers] = useState<SavedAnswerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [actionPending, setActionPending] = useState(false);

  const fetchAnswers = async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/user/saved-answers");
      const data = await res.json();
      if (res.ok && data.ok) {
        setAnswers(data.answers || []);
      }
    } catch {
      // Ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAnswers();
  }, []);

  const handleStartEdit = (item: SavedAnswerItem) => {
    setEditingId(item.id);
    const val =
      typeof item.answer === "string"
        ? item.answer
        : JSON.stringify(item.answer);
    setEditValue(val);
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditValue("");
  };

  const handleSaveEdit = async (id: string) => {
    if (!editValue.trim()) return;
    setActionPending(true);
    try {
      const res = await fetch(`/api/user/saved-answers/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answer: editValue.trim() }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setAnswers((prev) =>
          prev.map((a) => (a.id === id ? { ...a, answer: editValue.trim() } : a))
        );
        toast.add({
          type: "success",
          title: "Saved answer updated",
          description: "This answer will be reused for future applications.",
        });
        handleCancelEdit();
      } else {
        toast.add({
          type: "error",
          title: "Failed to update",
          description: data.error || "Please try again.",
        });
      }
    } catch {
      toast.add({
        type: "error",
        title: "Network error",
        description: "Could not update saved answer.",
      });
    } finally {
      setActionPending(false);
    }
  };

  const handleDelete = async (id: string) => {
    setActionPending(true);
    try {
      const res = await fetch(`/api/user/saved-answers/${id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setAnswers((prev) => prev.filter((a) => a.id !== id));
        toast.add({
          type: "info",
          title: "Answer removed",
          description: "Removed from your reusable saved answers.",
        });
      }
    } catch {
      toast.add({
        type: "error",
        title: "Error",
        description: "Could not delete answer.",
      });
    } finally {
      setActionPending(false);
    }
  };

  return (
    <div className="rounded-2xl border border-border bg-card p-6 shadow-2xs space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-accent-soft text-accent-text">
            <BookmarkCheck className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-foreground">Saved Questionnaire Answers</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Answers saved here are automatically filled in future AI job applications.
            </p>
          </div>
        </div>
        <span className="text-[11px] font-medium text-muted-foreground bg-muted px-2 py-0.5 rounded-full border border-border">
          {answers.length} saved
        </span>
      </div>

      {loading ? (
        <div className="py-8 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-accent" />
          <span>Loading saved answers...</span>
        </div>
      ) : answers.length === 0 ? (
        <div className="py-6 text-center text-xs text-muted-foreground rounded-xl border border-dashed border-border p-4 bg-muted/20">
          No saved answers yet. When applying, checking "Remember my answers" will save your responses here for reuse.
        </div>
      ) : (
        <div className="divide-y divide-border rounded-xl border border-border overflow-hidden">
          {answers.map((item) => {
            const isEditing = editingId === item.id;
            const displayAnswer =
              typeof item.answer === "string"
                ? item.answer
                : JSON.stringify(item.answer);

            return (
              <div
                key={item.id}
                className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-muted/30 transition-colors"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-foreground truncate max-w-sm">
                      {item.label}
                    </span>
                    {item.category && (
                      <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-muted text-muted-foreground border border-border">
                        {item.category}
                      </span>
                    )}
                  </div>

                  {isEditing ? (
                    <div className="mt-2 flex items-center gap-2">
                      <Input
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        className="h-8 text-xs rounded-lg border-border"
                        autoFocus
                      />
                      <Button
                        size="sm"
                        onClick={() => handleSaveEdit(item.id)}
                        disabled={actionPending}
                        className="h-8 px-2.5 bg-accent text-accent-foreground hover:bg-accent-hover text-xs"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={handleCancelEdit}
                        disabled={actionPending}
                        className="h-8 px-2 text-xs"
                      >
                        <X className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground mt-1 truncate">
                      {displayAnswer}
                    </p>
                  )}
                </div>

                {!isEditing && (
                  <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => handleStartEdit(item)}
                      disabled={actionPending}
                      className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                      title="Edit answer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      disabled={actionPending}
                      className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                      title="Delete answer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

