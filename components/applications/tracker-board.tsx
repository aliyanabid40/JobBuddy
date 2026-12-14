"use client";

/**
 * @file components/applications/tracker-board.tsx
 * Drag-and-drop Kanban Application Tracker Board using @dnd-kit/core (Feature 4).
 */

import * as React from "react";
import Link from "next/link";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  useDraggable,
  useDroppable,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import {
  GripVertical,
  Calendar,
  FilePlus2,
  Plus,
  MessageSquare,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { CompanyLogo } from "@/components/jobs/company-logo";
import { getMatchBadgeColor } from "@/config/match";
import {
  TRACKER_COLUMNS,
  type TrackerCardItem,
  type TrackerStage,
} from "@/lib/mocks/tracker";
import { toast } from "@/components/ui/toast";

interface TrackerBoardProps {
  initialCards?: TrackerCardItem[];
  onMoveStage?: (cardId: string, newStage: TrackerStage) => Promise<boolean> | void;
  onSaveNotes?: (cardId: string, notes: string) => Promise<boolean> | void;
  onManualAdd?: (input: {
    company: string;
    title: string;
    jobUrl?: string;
    notes?: string;
  }) => Promise<TrackerCardItem | null> | void;
}

function TrackerCardBody({
  card,
  notes,
  onNotesChange,
  onNotesBlur,
  isOverlay = false,
}: {
  card: TrackerCardItem;
  notes: string;
  onNotesChange?: (v: string) => void;
  onNotesBlur?: () => void;
  isOverlay?: boolean;
}) {
  const badgeStyle =
    card.matchScore !== null && card.matchScore !== undefined
      ? getMatchBadgeColor(card.matchScore)
      : null;

  const dateLabel = React.useMemo(() => {
    try {
      return new Date(card.date).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      });
    } catch {
      return "";
    }
  }, [card.date]);

  return (
    <div
      className={`rounded-xl border border-border bg-card p-3.5 space-y-2.5 shadow-2xs transition-shadow ${
        isOverlay ? "shadow-xl ring-2 ring-accent cursor-grabbing" : "hover:border-accent-border"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <CompanyLogo company={card.company || "Company"} className="size-8 shrink-0 rounded-lg" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-foreground truncate" title={card.title}>
              {card.title}
            </p>
            <p className="text-[11px] text-muted-foreground truncate">{card.company}</p>
          </div>
        </div>
        <span className="p-1 rounded text-muted-foreground shrink-0">
          <GripVertical className="w-3.5 h-3.5" />
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1 text-muted-foreground">
          <Calendar className="w-3 h-3" />
          <span>{dateLabel}</span>
        </span>
        {badgeStyle && card.matchScore !== null && (
          <span
            className={`px-1.5 py-0.5 rounded border text-[10px] font-bold tabular-nums ${badgeStyle.badgeBg} ${badgeStyle.badgeBorder} ${badgeStyle.badgeText}`}
          >
            {card.matchScore}% Match
          </span>
        )}
      </div>

      <Textarea
        value={notes}
        onChange={(e) => onNotesChange?.(e.target.value)}
        onBlur={onNotesBlur}
        onPointerDown={(e) => e.stopPropagation()}
        placeholder="Add quick notes..."
        rows={2}
        className="text-[11px] leading-snug resize-none min-h-[48px] rounded-lg bg-muted/40 border-border px-2.5 py-1.5 cursor-text"
      />

      {card.stage === "interview" && (
        <Link
          href={`/dashboard/interview?jobId=${encodeURIComponent(card.jobId)}`}
          onPointerDown={(e) => e.stopPropagation()}
          className="w-full inline-flex items-center justify-center gap-1.5 h-8 rounded-lg text-[11px] font-semibold bg-accent text-accent-foreground hover:bg-accent-hover transition-colors shadow-2xs"
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Prep Interview</span>
        </Link>
      )}
    </div>
  );
}

function DraggableTrackerCard({
  card,
  onNotesBlur,
}: {
  card: TrackerCardItem;
  onNotesBlur: (cardId: string, notes: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: card.id,
    data: { stage: card.stage },
  });
  const [notes, setNotes] = React.useState(card.notes);

  React.useEffect(() => {
    setNotes(card.notes);
  }, [card.notes]);

  const style = transform
    ? {
        transform: CSS.Translate.toString(transform),
      }
    : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      className={`cursor-grab active:cursor-grabbing ${isDragging ? "opacity-30" : ""}`}
    >
      <TrackerCardBody
        card={card}
        notes={notes}
        onNotesChange={setNotes}
        onNotesBlur={() => {
          if (notes !== card.notes) {
            onNotesBlur(card.id, notes);
          }
        }}
      />
    </div>
  );
}

function DroppableColumn({
  id,
  title,
  dotClass,
  countClass,
  cards,
  onNotesBlur,
}: {
  id: TrackerStage;
  title: string;
  dotClass: string;
  countClass: string;
  cards: TrackerCardItem[];
  onNotesBlur: (cardId: string, notes: string) => void;
}) {
  const { isOver, setNodeRef } = useDroppable({ id });

  return (
    <div
      ref={setNodeRef}
      className={`flex flex-col rounded-2xl border p-3 min-h-[380px] transition-colors ${
        isOver
          ? "border-accent bg-accent-soft/40"
          : "border-border bg-muted/30"
      }`}
    >
      <div className="flex items-center justify-between gap-2 pb-3 px-1">
        <div className="flex items-center gap-2">
          <span className={`size-2 rounded-full ${dotClass}`} />
          <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
            {title}
          </h3>
        </div>
        <span
          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums ${countClass}`}
        >
          {cards.length}
        </span>
      </div>

      <div className="space-y-2.5 flex-1">
        {cards.length === 0 ? (
          <div className="h-24 rounded-xl border border-dashed border-border flex items-center justify-center text-[11px] text-muted-foreground">
            Drop cards here
          </div>
        ) : (
          cards.map((card) => (
            <DraggableTrackerCard
              key={card.id}
              card={card}
              onNotesBlur={onNotesBlur}
            />
          ))
        )}
      </div>
    </div>
  );
}

export function TrackerBoard({
  initialCards,
  onMoveStage,
  onSaveNotes,
  onManualAdd,
}: TrackerBoardProps) {
  const [cards, setCards] = React.useState<TrackerCardItem[]>(initialCards ?? []);
  const [loadingBoard, setLoadingBoard] = React.useState<boolean>(!initialCards);
  const [showManualDialog, setShowManualDialog] = React.useState(false);
  const [manualCompany, setManualCompany] = React.useState("");
  const [manualTitle, setManualTitle] = React.useState("");
  const [manualUrl, setManualUrl] = React.useState("");
  const [manualNotes, setManualNotes] = React.useState("");
  const [adding, setAdding] = React.useState(false);
  const [activeCardId, setActiveCardId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (initialCards) {
      setCards(initialCards);
      setLoadingBoard(false);
      return;
    }
    let active = true;
    fetch("/api/applications/tracker", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (active && d?.ok && Array.isArray(d.cards)) {
          setCards(d.cards);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingBoard(false);
      });
    return () => {
      active = false;
    };
  }, [initialCards]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5,
      },
    })
  );

  function handleDragStart(event: DragStartEvent) {
    setActiveCardId(String(event.active.id));
  }

  async function handleDragEnd(event: DragEndEvent) {
    setActiveCardId(null);
    const { active, over } = event;
    if (!over) return;

    const cardId = String(active.id);
    const newStage = String(over.id) as TrackerStage;
    const currentCard = cards.find((c) => c.id === cardId);
    if (!currentCard || currentCard.stage === newStage) return;

    const prevStage = currentCard.stage;

    // Optimistic UI update
    setCards((prev) =>
      prev.map((c) => (c.id === cardId ? { ...c, stage: newStage } : c))
    );

    if (onMoveStage) {
      const ok = await onMoveStage(cardId, newStage);
      if (ok === false) {
        setCards((prev) =>
          prev.map((c) => (c.id === cardId ? { ...c, stage: prevStage } : c))
        );
      }
      return;
    }

    try {
      const res = await fetch(`/api/applications/${encodeURIComponent(cardId)}/tracker`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tracker_stage: newStage }),
      });
      if (!res.ok) throw new Error("Failed to move card");
    } catch {
      // Rollback on error
      setCards((prev) =>
        prev.map((c) => (c.id === cardId ? { ...c, stage: prevStage } : c))
      );
      toast.add({
        type: "error",
        title: "Could not move card",
        description: "Reverted to its previous stage. Please try again.",
      });
    }
  }

  async function handleNotesBlur(cardId: string, notes: string) {
    const prevNotes = cards.find((c) => c.id === cardId)?.notes ?? "";
    setCards((prev) =>
      prev.map((c) => (c.id === cardId ? { ...c, notes } : c))
    );
    if (onSaveNotes) {
      const ok = await onSaveNotes(cardId, notes);
      if (ok === false) {
        setCards((prev) =>
          prev.map((c) => (c.id === cardId ? { ...c, notes: prevNotes } : c))
        );
      }
      return;
    }

    try {
      const res = await fetch(`/api/applications/${encodeURIComponent(cardId)}/tracker`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tracker_notes: notes }),
      });
      if (!res.ok) throw new Error("Failed to save notes");
    } catch {
      setCards((prev) =>
        prev.map((c) => (c.id === cardId ? { ...c, notes: prevNotes } : c))
      );
      toast.add({
        type: "error",
        title: "Could not save notes",
        description: "Your note change could not be saved.",
      });
    }
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!manualCompany.trim() || !manualTitle.trim()) return;
    setAdding(true);

    try {
      if (onManualAdd) {
        const created = await onManualAdd({
          company: manualCompany.trim(),
          title: manualTitle.trim(),
          jobUrl: manualUrl.trim() || undefined,
          notes: manualNotes.trim() || undefined,
        });
        if (created) {
          setCards((prev) => [created, ...prev]);
        }
      } else {
        const res = await fetch("/api/applications/tracker", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            company: manualCompany.trim(),
            title: manualTitle.trim(),
            jobUrl: manualUrl.trim() || undefined,
            notes: manualNotes.trim() || undefined,
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok || !data.card) {
          toast.add({
            type: "error",
            title: "Could not add application",
            description: data?.error || "Please try again.",
          });
          return;
        }
        setCards((prev) => [data.card, ...prev]);
      }

      setManualCompany("");
      setManualTitle("");
      setManualUrl("");
      setManualNotes("");
      setShowManualDialog(false);
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Drag cards across columns to track your pipeline from submission to offer.
        </p>
        <Button
          type="button"
          size="sm"
          onClick={() => setShowManualDialog(true)}
          className="rounded-xl text-xs font-semibold bg-accent text-accent-foreground hover:bg-accent-hover flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>I applied manually</span>
        </Button>
      </div>

      <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
        {loadingBoard ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {TRACKER_COLUMNS.map((col) => (
              <div
                key={col.id}
                className="rounded-2xl border border-border bg-muted/30 p-3 min-h-[300px] animate-pulse space-y-3"
              >
                <div className="h-4 w-24 rounded bg-muted-foreground/20" />
                <div className="h-24 rounded-xl bg-card border border-border" />
              </div>
            ))}
          </div>
        ) : cards.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center space-y-2.5">
            <p className="text-sm font-semibold text-foreground">
              No applications submitted yet
            </p>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              Applications submitted by the AI agent or added via &ldquo;I applied manually&rdquo; will appear here so you can drag them across Submitted, Interview, Offer, and Rejected.
            </p>
          </div>
        ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-start">
          {TRACKER_COLUMNS.map((col) => (
            <DroppableColumn
              key={col.id}
              id={col.id}
              title={col.title}
              dotClass={col.dotClass}
              countClass={col.countClass}
              cards={cards.filter((c) => c.stage === col.id)}
              onNotesBlur={handleNotesBlur}
            />
          ))}
        </div>
        )}
        <DragOverlay>
          {activeCardId ? (() => {
            const activeCard = cards.find((c) => c.id === activeCardId);
            return activeCard ? (
              <TrackerCardBody card={activeCard} notes={activeCard.notes} isOverlay />
            ) : null;
          })() : null}
        </DragOverlay>
      </DndContext>

      <Dialog open={showManualDialog} onOpenChange={setShowManualDialog}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              <FilePlus2 className="w-4 h-4 text-accent-text" strokeWidth={1.5} />
              <span>Add Manual Application</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Log a job you applied to outside the AI agent. It starts in Submitted.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleManualSubmit} className="space-y-3 py-1">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-foreground">Company *</label>
              <Input
                required
                value={manualCompany}
                onChange={(e) => setManualCompany(e.target.value)}
                placeholder="e.g. Stripe"
                className="text-xs rounded-xl"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-foreground">Job Title *</label>
              <Input
                required
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder="e.g. Senior Frontend Engineer"
                className="text-xs rounded-xl"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-foreground">Job URL (optional)</label>
              <Input
                value={manualUrl}
                onChange={(e) => setManualUrl(e.target.value)}
                placeholder="https://..."
                className="text-xs rounded-xl"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-foreground">Notes (optional)</label>
              <Textarea
                value={manualNotes}
                onChange={(e) => setManualNotes(e.target.value)}
                placeholder="Referral, recruiter name, etc."
                rows={2}
                className="text-xs rounded-xl"
              />
            </div>

            <DialogFooter className="pt-2">
              <DialogClose
                render={
                  <Button type="button" variant="ghost" size="sm" className="text-xs rounded-xl">
                    Cancel
                  </Button>
                }
              />
              <Button
                type="submit"
                size="sm"
                disabled={adding || !manualCompany.trim() || !manualTitle.trim()}
                className="text-xs font-semibold rounded-xl bg-accent text-accent-foreground hover:bg-accent-hover"
              >
                {adding ? "Adding..." : "Add to Submitted"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
