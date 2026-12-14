"use client";

import * as React from "react";
import { ResumeListItem, deleteResume, getResumesList, uploadAndParseResume } from "@/features/resume/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  File01Icon,
  Download01Icon,
  Delete02Icon,
  Upload04Icon,
  CheckmarkCircle02Icon,
  AlertCircleIcon,
  Loading03Icon,
} from "@hugeicons/core-free-icons";
import { useRouter } from "next/navigation";
import { AtsScoreCard } from "./ats-score-card";

interface ResumeListProps {
  initialResumes: ResumeListItem[];
}

export function ResumeList({ initialResumes }: ResumeListProps) {
  const router = useRouter();
  const [resumes, setResumes] = React.useState<ResumeListItem[]>(initialResumes);
  const [isUploading, setIsUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  // Keep state synchronized with parent/RSC props
  React.useEffect(() => {
    setResumes(initialResumes);
  }, [initialResumes]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || !e.target.files[0]) return;
    const file = e.target.files[0];

    // Explicit validation check: intercept immediately if file stream is empty / 0 bytes
    if (file.size === 0) {
      setUploadError("Corrupted document stream - File size is 0 bytes.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    const name = file.name.toLowerCase();
    if (!name.endsWith(".pdf") && !name.endsWith(".docx")) {
      setUploadError("Please upload a PDF or DOCX file.");
      return;
    }

    setUploadError(null);
    setIsUploading(true);

    try {
      const formData = new FormData();
      // Ensure native File binary contents are fully preservation-appended with filename
      formData.append("file", file, file.name);

      const res = await uploadAndParseResume(formData);
      if (!res.ok) {
        setUploadError(res.error || "Failed to upload and parse resume.");
      } else {
        setUploadError(null);
        // Refresh local state immediately so user sees the newly uploaded resume right away
        const fresh = await getResumesList();
        if (fresh.ok) {
          setResumes(fresh.data);
        }
        router.refresh();
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Upload error";
      setUploadError(msg);
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to delete this resume?")) return;
    setDeletingId(id);
    const res = await deleteResume(id);
    setDeletingId(null);
    if (res.ok) {
      setResumes((prev) => prev.filter((r) => r.id !== id));
      router.refresh();
    } else {
      alert(res.error || "Failed to delete resume");
    }
  };

  const formatFileSize = (bytes: number) => {
    if (!bytes) return "0 KB";
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${Math.round(bytes / 1024)} KB`;
  };

  const formatDate = (dateStr: string) => {
    try {
      const d = new Date(dateStr);
      return d.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return dateStr;
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground">
            Resumes
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Manage your uploaded resumes stored in Supabase private storage and parsed with Gemini AI.
          </p>
        </div>
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="hidden"
            onChange={handleFileChange}
            onClick={(e) => {
              // Reset value so selecting the same file triggers onChange
              (e.currentTarget as HTMLInputElement).value = "";
            }}
            disabled={isUploading}
          />
          <Button
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
            className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover rounded-xl px-5 py-2.5 shadow-md flex items-center gap-2"
          >
            {isUploading ? (
              <>
                <HugeiconsIcon icon={Loading03Icon} size={16} className="animate-spin" />
                Parsing Resume...
              </>
            ) : (
              <>
                <HugeiconsIcon icon={Upload04Icon} size={16} />
                Upload New Resume
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Uploading progress notification */}
      {isUploading && (
        <div className="flex items-center gap-3 p-4 text-xs rounded-xl bg-accent-soft border border-accent-border text-foreground">
          <HugeiconsIcon icon={Loading03Icon} size={18} className="animate-spin text-accent-text shrink-0" />
          <div>
            <p className="font-semibold text-sm text-foreground">Uploading & Parsing Resume...</p>
            <p className="text-muted-foreground mt-0.5">
              Gemini AI is reading your document and extracting work experiences, skills, and education. This takes approximately 10–15 seconds.
            </p>
          </div>
        </div>
      )}

      {/* Error notification */}
      {uploadError && (
        <div className="flex items-start justify-between gap-3 p-4 text-xs rounded-xl bg-error-soft border border-error-border text-error">
          <div className="flex items-start gap-2.5">
            <HugeiconsIcon icon={AlertCircleIcon} size={18} className="shrink-0 text-error mt-0.5" />
            <div>
              <p className="font-semibold text-sm text-error">Upload Issue</p>
              <p className="text-error/90 mt-0.5">{uploadError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="text-error hover:opacity-80 text-xs font-semibold px-2 py-1 rounded"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ATS Score Card (Feature 2) */}
      <AtsScoreCard hasResume={resumes.length > 0} latestResumeId={resumes[0]?.id ?? null} />

      {/* Resumes List */}
      <Card className="border-border bg-card shadow-sm rounded-2xl overflow-hidden">
        <CardHeader className="pb-3 border-b border-border">
          <CardTitle className="text-base font-semibold">Uploaded Documents</CardTitle>
          <CardDescription className="text-xs">
            Documents parsed into your job application candidate profile.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {resumes.length === 0 ? (
            <div className="text-center py-16 px-4 space-y-3">
              <div className="h-12 w-12 rounded-2xl bg-muted flex items-center justify-center mx-auto text-muted-foreground">
                <HugeiconsIcon icon={File01Icon} size={24} />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground">
                  No resumes uploaded yet
                </p>
                <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
                  Upload your resume in PDF or DOCX format to populate your profile and enable AI job applications.
                </p>
              </div>
              <Button
                onClick={() => fileInputRef.current?.click()}
                className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover rounded-xl text-xs px-4 py-2 mt-2"
              >
                Upload Resume
              </Button>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {resumes.map((resume) => (
                <div
                  key={resume.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between p-4 sm:p-5 gap-4 hover:bg-muted transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="h-11 w-11 rounded-xl bg-accent-soft border border-accent-border flex items-center justify-center text-accent-text shrink-0">
                      <HugeiconsIcon icon={File01Icon} size={22} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-foreground truncate">
                          {resume.file_name}
                        </p>
                        <span className="uppercase text-[10px] font-bold px-1.5 py-0.5 rounded bg-muted text-foreground">
                          {resume.file_type}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                        <span>{formatFileSize(resume.file_size)}</span>
                        <span>•</span>
                        <span>Uploaded {formatDate(resume.created_at)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
                    {/* Find matching jobs (resume-driven search) */}
                    {resume.parse_status === "done" && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => router.push(`/dashboard/jobs?resumeId=${resume.id}`)}
                        className="rounded-xl text-xs font-semibold"
                        title="Search jobs matching this resume"
                      >
                        Find matching jobs
                      </Button>
                    )}

                    {/* Status Badge */}
                    {resume.parse_status === "done" ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-success-soft text-success border border-success-border">
                        <HugeiconsIcon icon={CheckmarkCircle02Icon} size={14} />
                        Parsed & Synced
                      </span>
                    ) : resume.parse_status === "parsing" ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-warning-soft text-warning border border-warning-border">
                        <HugeiconsIcon icon={Loading03Icon} size={14} className="animate-spin" />
                        Parsing...
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-error-soft text-error border border-error-border">
                        <HugeiconsIcon icon={AlertCircleIcon} size={14} />
                        Failed
                      </span>
                    )}

                    {/* Download Button */}
                    {resume.download_url && (
                      <a
                        href={resume.download_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center h-9 w-9 rounded-xl border border-border bg-card text-foreground hover:text-accent-text hover:border-accent-border transition-colors"
                        title="Download / View Resume"
                      >
                        <HugeiconsIcon icon={Download01Icon} size={16} />
                      </a>
                    )}

                    {/* Delete Button */}
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => handleDelete(resume.id)}
                      disabled={deletingId === resume.id}
                      className="text-muted-foreground hover:text-error h-9 w-9"
                      title="Delete Resume"
                    >
                      {deletingId === resume.id ? (
                        <HugeiconsIcon icon={Loading03Icon} size={16} className="animate-spin" />
                      ) : (
                        <HugeiconsIcon icon={Delete02Icon} size={16} />
                      )}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
