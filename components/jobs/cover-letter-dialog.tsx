"use client";

/**
 * @file components/jobs/cover-letter-dialog.tsx
 * Cover Letter Dialog supporting both interactive generation/editing and read-only viewing.
 */

import * as React from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Copy, Check, Download, RefreshCw, Loader2, FileText, AlertCircle, Save } from "lucide-react";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

interface CoverLetterDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobId: string;
  jobTitle: string;
  company: string;
  readOnly?: boolean;
  initialContent?: string | null;
  /** Optional custom fetcher override */
  onFetchOrGenerate?: (regenerate: boolean) => Promise<string>;
}

export function CoverLetterDialog({
  open,
  onOpenChange,
  jobId,
  jobTitle,
  company,
  readOnly = false,
  initialContent = null,
  onFetchOrGenerate,
}: CoverLetterDialogProps) {
  const [content, setContent] = React.useState<string>(initialContent ?? "");
  const [loading, setLoading] = React.useState<boolean>(false);
  const [saving, setSaving] = React.useState<boolean>(false);
  const [savedFlag, setSavedFlag] = React.useState<boolean>(false);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState<boolean>(false);

  const loadLetter = React.useCallback(
    async (regenerate: boolean) => {
      setError(null);
      setLoading(true);
      try {
        if (onFetchOrGenerate) {
          const text = await onFetchOrGenerate(regenerate);
          setContent(text);
          return;
        }
        if (readOnly) {
          const res = await fetch(`/api/cover-letter?jobId=${encodeURIComponent(jobId)}`, {
            cache: "no-store",
          });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data?.ok) {
            throw new Error(data?.error || "Could not load cover letter.");
          }
          setContent(data.coverLetter?.content ?? "");
          return;
        }
        const res = await fetch("/api/cover-letter", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId, regenerate }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || "Could not generate cover letter. Please try again.");
        }
        setContent(data.coverLetter?.content ?? "");
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not generate cover letter. Please try again."
        );
      } finally {
        setLoading(false);
      }
    },
    [onFetchOrGenerate, readOnly, jobId]
  );

  async function handleSaveEdits() {
    if (readOnly || !content.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/cover-letter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId, content }),
      });
      if (res.ok) {
        setSavedFlag(true);
        setTimeout(() => setSavedFlag(false), 1800);
      }
    } finally {
      setSaving(false);
    }
  }

  React.useEffect(() => {
    if (!open) return;
    if (initialContent) {
      setContent(initialContent);
      return;
    }
    if (!content) {
      void loadLetter(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, jobId, initialContent]);

  async function handleCopy() {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard permissions error
    }
  }

  const [downloadingPdf, setDownloadingPdf] = React.useState<boolean>(false);

  async function handleDownloadPdf() {
    if (!content) return;
    setDownloadingPdf(true);
    try {
      const pdfDoc = await PDFDocument.create();
      const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

      const pageWidth = 612;
      const pageHeight = 792;
      const marginX = 56;
      const maxWidth = pageWidth - marginX * 2;
      const bottomMargin = 56;

      let page = pdfDoc.addPage([pageWidth, pageHeight]);
      let y = pageHeight - 56;

      const sanitize = (str: string) =>
        str
          .replace(/[\u2018\u2019]/g, "'")
          .replace(/[\u201C\u201D]/g, '"')
          .replace(/[\u2013\u2014]/g, "-")
          .replace(/\u2022/g, "*")
          .replace(/[^\x20-\x7E\n]/g, " ");

      // Header
      page.drawText(sanitize(`${jobTitle} - ${company}`).slice(0, 80), {
        x: marginX,
        y,
        size: 13,
        font: fontBold,
        color: rgb(0.1, 0.1, 0.1),
      });
      y -= 10;
      page.drawLine({
        start: { x: marginX, y },
        end: { x: pageWidth - marginX, y },
        thickness: 0.75,
        color: rgb(0.8, 0.8, 0.8),
      });
      y -= 22;

      const paragraphs = sanitize(content).split(/\r?\n/);
      const fontSize = 10.5;
      const lineHeight = 15;

      for (const para of paragraphs) {
        const trimmed = para.trim();
        if (!trimmed) {
          y -= 10;
          continue;
        }
        const words = trimmed.split(/\s+/);
        let current = "";
        const lines: string[] = [];
        for (const word of words) {
          const candidate = current ? `${current} ${word}` : word;
          if (fontRegular.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
            current = candidate;
          } else {
            if (current) lines.push(current);
            current = word;
          }
        }
        if (current) lines.push(current);

        for (const line of lines) {
          if (y - lineHeight < bottomMargin) {
            page = pdfDoc.addPage([pageWidth, pageHeight]);
            y = pageHeight - 56;
          }
          page.drawText(line, {
            x: marginX,
            y,
            size: fontSize,
            font: fontRegular,
            color: rgb(0.15, 0.15, 0.15),
          });
          y -= lineHeight;
        }
        y -= 4;
      }

      const pdfBytes = await pdfDoc.save();
      const blob = new Blob([new Uint8Array(pdfBytes)], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const cleanCompany = company
        .trim()
        .replace(/[^a-zA-Z0-9]+/g, "_")
        .replace(/^_|_$/g, "");
      a.href = url;
      a.download = `${cleanCompany || "Company"}_Cover_Letter.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setDownloadingPdf(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl">
        <DialogHeader className="shrink-0">
          <div className="flex items-center gap-2 text-accent-text text-xs font-bold uppercase tracking-wider">
            <FileText className="w-4 h-4" />
            <span>{readOnly ? "Auto-Generated Cover Letter" : "Cover Letter"}</span>
          </div>
          <DialogTitle className="text-base font-bold leading-snug">
            {jobTitle}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {company} — {readOnly ? "Read-only copy used for your application" : "Grounded strictly in your profile and resume"}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-3 py-1">
          {loading ? (
            <div className="h-64 rounded-xl border border-border bg-muted/40 flex flex-col items-center justify-center gap-2.5 text-center p-4">
              <Loader2 className="w-6 h-6 animate-spin text-accent-text" />
              <p className="text-xs font-semibold text-foreground">
                Generating tailored cover letter...
              </p>
              <p className="text-[11px] text-muted-foreground">
                Using only verified facts from your profile and resume.
              </p>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-warning-border bg-warning-soft p-4 text-xs text-warning space-y-3">
              <div className="flex items-center gap-2 font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
              {!readOnly && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void loadLetter(true)}
                  className="rounded-lg text-xs"
                >
                  Retry
                </Button>
              )}
            </div>
          ) : (
            <Textarea
              value={content}
              onChange={(e) => {
                if (!readOnly) setContent(e.target.value);
              }}
              readOnly={readOnly}
              rows={14}
              className="text-xs leading-relaxed resize-none h-[340px] max-h-[50dvh] overflow-y-auto [field-sizing:fixed] rounded-xl bg-input-bg border-border"
              placeholder="Your tailored cover letter will appear here..."
            />
          )}
        </div>

        <DialogFooter className="shrink-0 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-2 border-t border-border/50">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading || !content}
              onClick={handleCopy}
              className="rounded-xl text-xs font-semibold flex items-center gap-1.5"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading || downloadingPdf || !content}
              onClick={() => void handleDownloadPdf()}
              className="rounded-xl text-xs font-semibold flex items-center gap-1.5"
            >
              {downloadingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>{downloadingPdf ? "Exporting..." : "Download PDF"}</span>
            </Button>

            {!readOnly && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loading}
                  onClick={() => void loadLetter(true)}
                  className="rounded-xl text-xs font-semibold flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                  <span>Regenerate</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loading || saving || !content.trim()}
                  onClick={() => void handleSaveEdits()}
                  className="rounded-xl text-xs font-semibold flex items-center gap-1.5"
                >
                  {savedFlag ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>{savedFlag ? "Saved" : saving ? "Saving..." : "Save"}</span>
                </Button>
              </>
            )}
          </div>

          <DialogClose
            render={
              <Button variant="ghost" size="sm" className="rounded-xl text-xs">
                Close
              </Button>
            }
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
