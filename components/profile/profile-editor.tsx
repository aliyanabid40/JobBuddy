"use client";

import * as React from "react";
import { cn } from "cn";
import type { FieldMapping } from "@/lib/automation-types";
import { FullProfileData, ProfileInfo, SkillItem, ExperienceItem, EducationItem, ProjectItem, CertificationItem } from "@/features/resume/schema";
import {
  getFullProfile,
  updatePersonalInfo,
  saveSkills,
  saveExperiences,
  saveEducations,
  saveProjects,
  saveCertifications,
} from "@/features/resume/actions";
import { ProfileCompletenessCard } from "./completeness-card";
import {
  calculateDetailedCompleteness,
  isValidUrl,
  REQUIRED_SECTIONS,
  OPTIONAL_SECTIONS,
  type ProfileSectionKey,
} from "@/lib/profile/completeness";
import { SavedAnswersManager } from "./saved-answers-manager";
import { BookmarkCheck, Download, FileCheck2, Loader2 } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  UserIcon,
  DocumentCodeIcon,
  Briefcase01Icon,
  GraduationCapIcon,
  CodeCircleIcon,
  Award01Icon,
  PlusSignIcon,
  Delete02Icon,
  CheckmarkCircle02Icon,
  Loading03Icon,
  FloppyDiskIcon,
  Certificate01Icon,
  RefreshIcon,
  Alert02Icon,
} from "@hugeicons/core-free-icons";

/** A paused automation run awaiting answers the profile can supply. */
export interface MissingInfoApplication {
  id: string;
  jobTitle: string | null;
  company: string | null;
  missingFields: FieldMapping[];
}

interface ProfileEditorProps {
  initialData: FullProfileData;
  /** Set when an application is paused in the `missing_info` state. */
  missingInfoApplication?: MissingInfoApplication | null;
}

/**
 * Profile keys the editor can render an input for, grouped by the tab they
 * live in. `missing_fields[].profileKey` is matched against these.
 */
const MISSING_FIELD_ALIASES: Record<string, string[]> = {
  personal: [
    "full_name",
    "first_name",
    "last_name",
    "email",
    "phone",
    "location",
    "linkedin_url",
    "github_url",
    "website_url",
  ],
  summary: ["summary"],
  skills: ["skills"],
  experience: ["current_company", "current_title"],
  education: ["institution", "degree", "field_of_study", "gpa"],
};

/** Soft amber treatment applied to inputs a paused application is waiting on. */
const HIGHLIGHT_FIELD_CLASS =
  "border-warning-border bg-warning-soft focus-visible:border-warning focus-visible:ring-warning/30";

/** Marks the tab that holds a field a paused application is waiting on. */
function MissingTabDot() {
  return (
    <span
      role="img"
      aria-label="Needs your input"
      className="size-1.5 rounded-full bg-warning"
    />
  );
}

export function ProfileEditor({
  initialData,
  missingInfoApplication = null,
}: ProfileEditorProps) {
  const [profile, setProfile] = React.useState<ProfileInfo>(initialData.profile);
  const [skills, setSkills] = React.useState<SkillItem[]>(initialData.skills);
  const [experiences, setExperiences] = React.useState<ExperienceItem[]>(initialData.experiences);
  const [educations, setEducations] = React.useState<EducationItem[]>(initialData.educations);
  const [projects, setProjects] = React.useState<ProjectItem[]>(initialData.projects);
  const [certifications, setCertifications] = React.useState<CertificationItem[]>(initialData.certifications);

  // Sync state whenever initialData changes from Server Component
  React.useEffect(() => {
    setProfile(initialData.profile);
    setSkills(initialData.skills);
    setExperiences(initialData.experiences);
    setEducations(initialData.educations);
    setProjects(initialData.projects);
    setCertifications(initialData.certifications);
  }, [initialData]);

  // Syncing state
  const [isSyncing, setIsSyncing] = React.useState(false);

  // Client-side auto-fetch on mount: ensures that if Next.js pre-fetched before
  // resume parse finished, the live hydrated data from DB is applied immediately!
  const syncWithDatabase = React.useCallback(async (showToast = false) => {
    try {
      setIsSyncing(true);
      const res = await getFullProfile();
      if (res.ok && res.data) {
        setProfile(res.data.profile);
        setSkills(res.data.skills);
        setExperiences(res.data.experiences);
        setEducations(res.data.educations);
        setProjects(res.data.projects);
        setCertifications(res.data.certifications);
        if (showToast) {
          showFeedback("Profile synced with latest database records!");
        }
      }
    } finally {
      setIsSyncing(false);
    }
  }, []);

  React.useEffect(() => {
    syncWithDatabase(false);
  }, [syncWithDatabase]);

  // Controlled active tab
  const [activeTab, setActiveTab] = React.useState<string>("personal");
  const [isDownloadingResume, setIsDownloadingResume] = React.useState(false);
  const [isSyncingResume, setIsSyncingResume] = React.useState(false);

  const handleDownloadResume = async () => {
    setIsDownloadingResume(true);
    try {
      const res = await fetch("/api/profile/resume");
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to generate resume PDF");
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safeName = (profile.full_name || "JobBuddy_Resume").replace(/[^a-zA-Z0-9_-]/g, "_");
      a.download = `${safeName}_Updated_Resume.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      showFeedback("Updated Resume PDF downloaded!", "success");
    } catch (err: any) {
      showFeedback(err?.message || "Failed to download resume PDF", "error");
    } finally {
      setIsDownloadingResume(false);
    }
  };

  const handleSyncActiveResume = async () => {
    setIsSyncingResume(true);
    try {
      const res = await fetch("/api/profile/resume", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to sync active resume");
      }
      showFeedback("Updated Resume saved & set as Active Resume for AI Apply!", "success");
    } catch (err: any) {
      showFeedback(err?.message || "Failed to sync active resume", "error");
    } finally {
      setIsSyncingResume(false);
    }
  };

  // New Skill Input state
  const [newSkillName, setNewSkillName] = React.useState("");
  const [newSkillCategory, setNewSkillCategory] = React.useState("Languages");

  // Save states
  const [savingSection, setSavingSection] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<{ text: string; type: "success" | "error" } | null>(null);

  // Inline field validation errors state
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const clearError = (key: string) =>
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });

  // Live dynamic detailed completeness scores
  const detailedCompleteness = calculateDetailedCompleteness({
    profile,
    skills,
    experiences,
    educations,
    projects,
    certifications,
  });

  const isTabMissingRequired = (tab: ProfileSectionKey) =>
    (detailedCompleteness.missingFields ?? []).some((f) => f.tab === tab);

  const isTabRecommending = (tab: ProfileSectionKey) =>
    (detailedCompleteness.recommendedFields ?? []).some((f) => f.tab === tab);

  const recommendedFields = detailedCompleteness.recommendedFields ?? [];

  const showFeedback = (text: string, type: "success" | "error" = "success") => {
    setFeedback({ text, type });
    setTimeout(() => setFeedback(null), 3500);
  };

  // ── Paused automation (status === 'missing_info') ──
  // Profile keys the agent could not resolve, so the matching inputs (and the
  // tab that holds them) can be flagged for the user.
  const missingKeys = React.useMemo(() => {
    const keys = new Set<string>();
    for (const field of missingInfoApplication?.missingFields ?? []) {
      const key = field.profileKey?.trim().toLowerCase();
      if (key) keys.add(key);
    }
    return keys;
  }, [missingInfoApplication]);

  const missingLabels = React.useMemo(() => {
    const labels: string[] = [];
    for (const field of missingInfoApplication?.missingFields ?? []) {
      const label = field.label.trim();
      if (label.length > 0) labels.push(label);
    }
    return labels;
  }, [missingInfoApplication]);

  const isFieldMissing = (...aliases: string[]) =>
    aliases.some((alias) => missingKeys.has(alias));

  const isTabMissing = (tab: string) =>
    (MISSING_FIELD_ALIASES[tab] ?? []).some((alias) => missingKeys.has(alias));

  /** Input/textarea classes for a profile field, amber when the agent needs it. */
  const fieldClassName = (...aliases: string[]) =>
    cn(
      "rounded-xl text-xs",
      isFieldMissing(...aliases) && HIGHLIGHT_FIELD_CLASS
    );

  /** Amber treatment for a non-blocking "recommended" field left blank. */
  const RECOMMENDED_FIELD_CLASS =
    "rounded-xl text-xs border-warning-border bg-warning-soft";

  // --- Handlers: Personal Info ---
  const handleSavePersonalInfo = async () => {
    const errs: Record<string, string> = {};
    if (!profile.full_name?.trim()) errs["personal.full_name"] = "Full name is required";
    if (!profile.email?.trim()) errs["personal.email"] = "Email address is required";
    if (!profile.phone?.trim()) errs["personal.phone"] = "Phone number is required";
    if (!profile.location?.trim()) errs["personal.location"] = "Location is required";

    if (Object.keys(errs).length > 0) {
      setErrors((prev) => ({ ...prev, ...errs }));
      showFeedback("Please complete all required personal fields", "error");
      return;
    }

    setSavingSection("personal");
    const res = await updatePersonalInfo(profile);
    setSavingSection(null);
    if (res.ok) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next["personal.full_name"];
        delete next["personal.email"];
        delete next["personal.phone"];
        delete next["personal.location"];
        return next;
      });
      showFeedback("Personal information updated successfully!");
    } else {
      showFeedback(res.error || "Failed to save profile", "error");
    }
  };

  // --- Handlers: Summary ---
  const handleSaveSummary = async () => {
    if (!profile.summary?.trim()) {
      setErrors((prev) => ({ ...prev, "summary.summary": "Professional summary is required" }));
      showFeedback("Professional summary is required", "error");
      return;
    }

    setSavingSection("summary");
    const res = await updatePersonalInfo(profile);
    setSavingSection(null);
    if (res.ok) {
      clearError("summary.summary");
      showFeedback("Professional summary saved successfully!");
    } else {
      showFeedback(res.error || "Failed to save summary", "error");
    }
  };

  // --- Handlers: Skills ---
  const handleAddSkill = () => {
    if (!newSkillName.trim()) return;
    const item: SkillItem = {
      name: newSkillName.trim(),
      category: newSkillCategory.trim() || "General",
    };
    setSkills((prev) => [...prev, item]);
    setNewSkillName("");
    clearError("skills.general");
  };

  const handleRemoveSkill = (index: number) => {
    setSkills((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSaveSkills = async () => {
    if (skills.length === 0 || !skills.some((s) => s.name?.trim())) {
      setErrors((prev) => ({ ...prev, "skills.general": "At least one skill is required" }));
      showFeedback("Please add at least one skill", "error");
      return;
    }

    setSavingSection("skills");
    const res = await saveSkills(skills);
    setSavingSection(null);
    if (res.ok) {
      clearError("skills.general");
      showFeedback("Skills list saved successfully!");
    } else {
      showFeedback(res.error || "Failed to save skills", "error");
    }
  };

  // --- Handlers: Experiences ---
  const handleAddExperience = () => {
    const item: ExperienceItem = {
      company: "",
      title: "",
      location: "",
      start_date: "",
      end_date: "Present",
      is_current: true,
      description: "",
      responsibilities: [""],
    };
    setExperiences((prev) => [item, ...prev]);
  };

  const handleUpdateExperience = <K extends keyof ExperienceItem>(
    index: number,
    field: K,
    value: ExperienceItem[K]
  ) => {
    setExperiences((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };

  const handleRemoveExperience = (index: number) => {
    setExperiences((prev) => prev.filter((_, i) => i !== index));
  };

  const handleAddResponsibility = (expIndex: number) => {
    setExperiences((prev) => {
      const next = [...prev];
      const resps = [...(next[expIndex].responsibilities || []), ""];
      next[expIndex] = { ...next[expIndex], responsibilities: resps };
      return next;
    });
  };

  const handleUpdateResponsibility = (expIndex: number, respIndex: number, text: string) => {
    setExperiences((prev) => {
      const next = [...prev];
      const resps = [...(next[expIndex].responsibilities || [])];
      resps[respIndex] = text;
      next[expIndex] = { ...next[expIndex], responsibilities: resps };
      return next;
    });
  };

  const handleRemoveResponsibility = (expIndex: number, respIndex: number) => {
    setExperiences((prev) => {
      const next = [...prev];
      const resps = next[expIndex].responsibilities.filter((_, i) => i !== respIndex);
      next[expIndex] = { ...next[expIndex], responsibilities: resps };
      return next;
    });
  };

  const handleSaveExperiences = async () => {
    const errs: Record<string, string> = {};
    if (experiences.length === 0) {
      errs["experiences.general"] = "At least one work experience entry is required";
    } else {
      experiences.forEach((exp, idx) => {
        if (!exp.company?.trim()) errs[`experiences.${idx}.company`] = "Company name is required";
        if (!exp.title?.trim()) errs[`experiences.${idx}.title`] = "Job title is required";
        if (!exp.start_date?.trim()) errs[`experiences.${idx}.start_date`] = "Start date is required";
      });
    }

    if (Object.keys(errs).length > 0) {
      setErrors((prev) => ({ ...prev, ...errs }));
      showFeedback("Please complete all required work experience fields", "error");
      return;
    }

    setSavingSection("experiences");
    const res = await saveExperiences(experiences);
    setSavingSection(null);
    if (res.ok) {
      setErrors((prev) => {
        const next = { ...prev };
        Object.keys(next).forEach((k) => {
          if (k.startsWith("experiences.")) delete next[k];
        });
        return next;
      });
      showFeedback("Work experience entries saved!");
    } else {
      showFeedback(res.error || "Failed to save experiences", "error");
    }
  };

  // --- Handlers: Education ---
  const handleAddEducation = () => {
    const item: EducationItem = {
      institution: "",
      degree: "",
      field_of_study: "",
      start_date: "",
      end_date: "",
      gpa: "",
    };
    setEducations((prev) => [item, ...prev]);
  };

  const handleUpdateEducation = <K extends keyof EducationItem>(
    index: number,
    field: K,
    value: EducationItem[K]
  ) => {
    setEducations((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };

  const handleRemoveEducation = (index: number) => {
    setEducations((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSaveEducation = async () => {
    const errs: Record<string, string> = {};
    if (educations.length === 0) {
      errs["education.general"] = "At least one education record is required";
    } else {
      educations.forEach((edu, idx) => {
        if (!edu.institution?.trim()) errs[`education.${idx}.institution`] = "Institution is required";
        if (!edu.degree?.trim()) errs[`education.${idx}.degree`] = "Degree is required";
      });
    }

    if (Object.keys(errs).length > 0) {
      setErrors((prev) => ({ ...prev, ...errs }));
      showFeedback("Please complete all required education fields", "error");
      return;
    }

    setSavingSection("education");
    const res = await saveEducations(educations);
    setSavingSection(null);
    if (res.ok) {
      setErrors((prev) => {
        const next = { ...prev };
        Object.keys(next).forEach((k) => {
          if (k.startsWith("education.")) delete next[k];
        });
        return next;
      });
      showFeedback("Education details saved!");
    } else {
      showFeedback(res.error || "Failed to save education", "error");
    }
  };

  // --- Handlers: Projects ---
  const handleAddProject = () => {
    const item: ProjectItem = {
      title: "",
      description: "",
      url: "",
      github_url: "",
      technologies: [],
    };
    setProjects((prev) => [item, ...prev]);
  };

  const handleUpdateProject = <K extends keyof ProjectItem>(
    index: number,
    field: K,
    value: ProjectItem[K]
  ) => {
    setProjects((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };

  const handleRemoveProject = (index: number) => {
    setProjects((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSaveProjects = async () => {
    const errs: Record<string, string> = {};
    if (projects.length > 0) {
      projects.forEach((proj, idx) => {
        if (!proj.title?.trim()) errs[`projects.${idx}.title`] = "Project title is required";
        if (!proj.description?.trim()) errs[`projects.${idx}.description`] = "Description is required";
        if (proj.url?.trim() && !isValidUrl(proj.url)) {
          errs[`projects.${idx}.url`] = "Enter a valid URL (e.g. https://...) or leave blank";
        }
      });
    }

    if (Object.keys(errs).length > 0) {
      setErrors((prev) => ({ ...prev, ...errs }));
      showFeedback("Please complete all required fields for projects", "error");
      return;
    }

    setSavingSection("projects");
    const res = await saveProjects(projects);
    setSavingSection(null);
    if (res.ok) {
      setErrors((prev) => {
        const next = { ...prev };
        Object.keys(next).forEach((k) => {
          if (k.startsWith("projects.")) delete next[k];
        });
        return next;
      });
      showFeedback("Projects updated successfully!");
    } else {
      showFeedback(res.error || "Failed to save projects", "error");
    }
  };

  // --- Handlers: Certifications ---
  const handleAddCertification = () => {
    const item: CertificationItem = {
      name: "",
      issuer: "",
      issue_date: "",
      expiration_date: "",
      credential_url: "",
    };
    setCertifications((prev) => [item, ...prev]);
  };

  const handleUpdateCertification = <K extends keyof CertificationItem>(
    index: number,
    field: K,
    value: CertificationItem[K]
  ) => {
    setCertifications((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };

  const handleRemoveCertification = (index: number) => {
    setCertifications((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSaveCertifications = async () => {
    const errs: Record<string, string> = {};
    if (certifications.length > 0) {
      certifications.forEach((cert, idx) => {
        if (!cert.name?.trim()) errs[`certifications.${idx}.name`] = "Certification name is required";
        if (!cert.issuer?.trim()) errs[`certifications.${idx}.issuer`] = "Issuer is required";
        if (!cert.issue_date?.trim()) errs[`certifications.${idx}.issue_date`] = "Issue date is required";
        if (cert.credential_url?.trim() && !isValidUrl(cert.credential_url)) {
          errs[`certifications.${idx}.credential_url`] = "Enter a valid URL (e.g. https://...) or leave blank";
        }
      });
    }

    if (Object.keys(errs).length > 0) {
      setErrors((prev) => ({ ...prev, ...errs }));
      showFeedback("Please complete all required fields for certifications (with valid Credential URLs)", "error");
      return;
    }

    setSavingSection("certifications");
    const res = await saveCertifications(certifications);
    setSavingSection(null);
    if (res.ok) {
      setErrors((prev) => {
        const next = { ...prev };
        Object.keys(next).forEach((k) => {
          if (k.startsWith("certifications.")) delete next[k];
        });
        return next;
      });
      showFeedback("Certifications saved!");
    } else {
      showFeedback(res.error || "Failed to save certifications", "error");
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Profile
          </h1>
          <p className="text-muted-foreground mt-0.5 text-xs">
            Review and edit the information extracted from your resume.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleDownloadResume}
            disabled={isDownloadingResume}
            className="border-border text-xs font-medium gap-1.5"
          >
            {isDownloadingResume ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{isDownloadingResume ? "Generating..." : "Download Resume"}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleSyncActiveResume}
            disabled={isSyncingResume}
            className="bg-accent hover:bg-accent-hover text-accent-foreground text-xs font-semibold gap-1.5 shadow-xs"
          >
            {isSyncingResume ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileCheck2 className="w-3.5 h-3.5" />
            )}
            <span>{isSyncingResume ? "Syncing Resume..." : "Sync to AI Apply Resume"}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => syncWithDatabase(true)}
            disabled={isSyncing}
            className="border-border text-xs font-medium gap-1.5"
          >
            <HugeiconsIcon
              icon={isSyncing ? Loading03Icon : RefreshIcon}
              size={14}
              className={isSyncing ? "animate-spin text-accent-text" : ""}
            />
            <span>{isSyncing ? "Syncing..." : "Refresh"}</span>
          </Button>
        </div>
      </div>

      {/* Required fields gating banner */}
      {(detailedCompleteness.missingFields ?? []).length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 shadow-sm"
        >
          <HugeiconsIcon
            icon={Alert02Icon}
            size={18}
            className="mt-0.5 shrink-0 text-destructive"
          />
          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-destructive">
                Complete these fields to continue
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                All required profile fields must be completed to unlock automatic job applications and full dashboard access.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {(detailedCompleteness.missingFields ?? []).map((field, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActiveTab(field.tab)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/30 bg-background/90 hover:bg-destructive/15 px-2.5 py-1 text-xs font-medium text-foreground transition-all cursor-pointer shadow-xs"
                >
                  <span className="size-1.5 rounded-full bg-destructive animate-pulse" />
                  <span>{field.label}</span>
                  <span className="text-[10px] text-muted-foreground">→</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Recommended (non-blocking) fields banner */}
      {recommendedFields.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-warning-border bg-warning-soft p-3.5"
        >
          <HugeiconsIcon
            icon={Alert02Icon}
            size={16}
            className="mt-0.5 shrink-0 text-warning"
          />
          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-warning">
                Recommended (not required)
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Add these to strengthen your profile and improve job-match accuracy. You can still apply without them.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {recommendedFields.map((field, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActiveTab(field.tab)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-warning-border bg-background/90 hover:bg-warning-soft px-2.5 py-1 text-xs font-medium text-foreground transition-all cursor-pointer shadow-xs"
                >
                  <span className="size-1.5 rounded-full bg-warning" />
                  <span>{field.label}</span>
                  <span className="text-[10px] text-muted-foreground">→</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Paused automated application */}
      {missingInfoApplication && missingLabels.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-warning-border bg-warning-soft p-3.5"
        >
          <HugeiconsIcon
            icon={Alert02Icon}
            size={16}
            className="mt-0.5 shrink-0 text-warning"
          />
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-semibold text-warning">
              Your automated application is paused. Please complete the
              highlighted fields below to continue.
            </p>
            <p className="text-[11px] leading-relaxed text-warning">
              {missingInfoApplication.jobTitle
                ? `${missingInfoApplication.jobTitle}${missingInfoApplication.company
                  ? ` at ${missingInfoApplication.company}`
                  : ""
                } — awaiting: `
                : "Awaiting: "}
              {missingLabels.slice(0, 4).join(", ")}
              {missingLabels.length > 4
                ? ` +${missingLabels.length - 4} more`
                : ""}
            </p>
          </div>
        </div>
      )}

      {/* Toast Feedback */}
      {feedback && (
        <div
          className={`p-3.5 rounded-2xl text-xs flex items-center gap-2.5 transition-all shadow-sm ${feedback.type === "success"
              ? "bg-accent-soft border border-accent-border text-accent-text"
              : "bg-error-soft border border-error-border text-error"
            }`}
        >
          <HugeiconsIcon icon={CheckmarkCircle02Icon} size={16} />
          <span className="font-semibold">{feedback.text}</span>
        </div>
      )}

      {/* 2-Column Responsive Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Reusable Profile Completeness Card */}
        <div className="lg:col-span-4 order-2 lg:order-1">
          <ProfileCompletenessCard
            details={detailedCompleteness}
            activeTab={activeTab}
            onSelectTab={(tabId) => setActiveTab(tabId)}
          />
        </div>

        {/* Right Column: Tabbed Category Content */}
        <div className="lg:col-span-8 order-1 lg:order-2 space-y-6">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="bg-transparent border-b border-border flex flex-nowrap items-center justify-start gap-1.5 h-auto w-full overflow-x-auto pb-2.5 p-0 rounded-none">
              {[
                { value: "personal" as const, label: "Personal", icon: UserIcon, isSection: true },
                { value: "summary" as const, label: "Summary", icon: DocumentCodeIcon, isSection: true },
                { value: "skills" as const, label: "Skills", icon: Award01Icon, isSection: true },
                { value: "experience" as const, label: "Experience", icon: Briefcase01Icon, isSection: true },
                { value: "education" as const, label: "Education", icon: GraduationCapIcon, isSection: true },
                { value: "projects" as const, label: "Projects", icon: CodeCircleIcon, isSection: true },
                { value: "certifications" as const, label: "Certifications", icon: Certificate01Icon, isSection: true },
              ].map((tab) => {
                const missing = isTabMissingRequired(tab.value);
                const recommended = !missing && isTabRecommending(tab.value);
                return (
                  <TabsTrigger
                    key={tab.value}
                    value={tab.value}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 flex-none text-muted-foreground hover:text-foreground hover:bg-muted/80 data-active:bg-accent-soft data-active:text-accent-text data-active:font-semibold data-active:border data-active:border-accent-border data-[selected]:bg-accent-soft data-[selected]:text-accent-text data-[selected]:font-semibold data-[selected]:border data-[selected]:border-accent-border focus-visible:outline-none focus-visible:ring-0 transition-all cursor-pointer"
                  >
                    <HugeiconsIcon icon={tab.icon} size={14} className="shrink-0" />
                    <span>{tab.label}</span>
                    {missing ? (
                      <span
                        className="text-destructive font-bold text-sm leading-none -mt-1"
                        title="Missing required fields"
                      >
                        *
                      </span>
                    ) : recommended ? (
                      <span
                        className="size-1.5 rounded-full bg-warning"
                        title="Recommended field missing"
                      />
                    ) : null}
                  </TabsTrigger>
                );
              })}
              <TabsTrigger
                value="saved_answers"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 flex-none text-muted-foreground hover:text-foreground hover:bg-muted/80 data-active:bg-accent-soft data-active:text-accent-text data-active:font-semibold data-active:border data-active:border-accent-border data-[selected]:bg-accent-soft data-[selected]:text-accent-text data-[selected]:font-semibold data-[selected]:border data-[selected]:border-accent-border focus-visible:outline-none focus-visible:ring-0 transition-all cursor-pointer"
              >
                <BookmarkCheck className="w-3.5 h-3.5 text-accent-text shrink-0" />
                <span>Saved Answers</span>
              </TabsTrigger>
            </TabsList>

            {/* --- Tab 1: Personal --- */}
            <TabsContent value="personal" className="mt-6 space-y-6">
              <Card className="border-border bg-card shadow-sm rounded-2xl">
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle className="text-base font-bold">Contact & Location</CardTitle>
                    <CardDescription className="text-xs">
                      Primary candidate details used for job application submissions.
                    </CardDescription>
                  </div>
                  <Badge variant="outline" className="border-destructive/40 text-destructive text-[10px] font-semibold">
                    Required
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="full_name" className="text-xs font-medium">Full Name <span className="text-destructive">*</span></Label>
                      <Input
                        id="full_name"
                        value={profile.full_name}
                        onChange={(e) => {
                          setProfile({ ...profile, full_name: e.target.value });
                          clearError("personal.full_name");
                        }}
                        placeholder="e.g. Alex Mercer"
                        className={cn(
                          fieldClassName(
                            "full_name",
                            "first_name",
                            "last_name"
                          ),
                          errors["personal.full_name"] && "border-destructive focus-visible:ring-destructive/30"
                        )}
                      />
                      {errors["personal.full_name"] && (
                        <p className="text-[11px] font-medium text-destructive">{errors["personal.full_name"]}</p>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="email" className="text-xs font-medium">Email Address <span className="text-destructive">*</span></Label>
                      <Input
                        id="email"
                        type="email"
                        value={profile.email}
                        onChange={(e) => {
                          setProfile({ ...profile, email: e.target.value });
                          clearError("personal.email");
                        }}
                        placeholder="alex@example.com"
                        className={cn(
                          fieldClassName("email"),
                          errors["personal.email"] && "border-destructive focus-visible:ring-destructive/30"
                        )}
                      />
                      {errors["personal.email"] && (
                        <p className="text-[11px] font-medium text-destructive">{errors["personal.email"]}</p>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="phone" className="text-xs font-medium">Phone Number <span className="text-destructive">*</span></Label>
                      <Input
                        id="phone"
                        value={profile.phone}
                        onChange={(e) => {
                          setProfile({ ...profile, phone: e.target.value });
                          clearError("personal.phone");
                        }}
                        placeholder="+1 (555) 019-2834"
                        className={cn(
                          fieldClassName("phone"),
                          errors["personal.phone"] && "border-destructive focus-visible:ring-destructive/30"
                        )}
                      />
                      {errors["personal.phone"] && (
                        <p className="text-[11px] font-medium text-destructive">{errors["personal.phone"]}</p>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="location" className="text-xs font-medium">Location <span className="text-destructive">*</span></Label>
                      <Input
                        id="location"
                        value={profile.location}
                        onChange={(e) => {
                          setProfile({ ...profile, location: e.target.value });
                          clearError("personal.location");
                        }}
                        placeholder="San Francisco, CA or Remote"
                        className={cn(
                          fieldClassName("location"),
                          errors["personal.location"] && "border-destructive focus-visible:ring-destructive/30"
                        )}
                      />
                      {errors["personal.location"] && (
                        <p className="text-[11px] font-medium text-destructive">{errors["personal.location"]}</p>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-border grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="linkedin_url" className="text-xs font-medium">LinkedIn URL</Label>
                      <Input
                        id="linkedin_url"
                        value={profile.linkedin_url}
                        onChange={(e) => setProfile({ ...profile, linkedin_url: e.target.value })}
                        placeholder="https://linkedin.com/in/..."
                        className={fieldClassName("linkedin_url")}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="github_url" className="text-xs font-medium">GitHub URL</Label>
                      <Input
                        id="github_url"
                        value={profile.github_url}
                        onChange={(e) => setProfile({ ...profile, github_url: e.target.value })}
                        placeholder="https://github.com/..."
                        className={fieldClassName("github_url")}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="website_url" className="text-xs font-medium">Website / Portfolio</Label>
                      <Input
                        id="website_url"
                        value={profile.website_url}
                        onChange={(e) => setProfile({ ...profile, website_url: e.target.value })}
                        placeholder="https://myportfolio.dev"
                        className={fieldClassName("website_url")}
                      />
                    </div>
                  </div>

                  <div className="flex justify-end pt-2">
                    <Button
                      onClick={handleSavePersonalInfo}
                      disabled={savingSection === "personal"}
                      className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover px-5 py-2 text-xs rounded-xl shadow-sm transition-all cursor-pointer"
                    >
                      {savingSection === "personal" ? (
                        <span className="flex items-center gap-1.5">
                          <HugeiconsIcon icon={Loading03Icon} size={15} className="animate-spin" />
                          Saving...
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5">
                          <HugeiconsIcon icon={FloppyDiskIcon} size={15} />
                          Save Personal Info
                        </span>
                      )}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* --- Tab 2: Summary --- */}
            <TabsContent value="summary" className="mt-6">
              <Card className="border-border bg-card shadow-sm rounded-2xl">
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle className="text-base font-bold">Professional Summary</CardTitle>
                    <CardDescription className="text-xs">
                      Overview of your career, engineering experience, and technical leadership.
                    </CardDescription>
                  </div>
                  <Badge variant="outline" className="border-destructive/40 text-destructive text-[10px] font-semibold">
                    Required
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-4">
                  <Textarea
                    rows={8}
                    value={profile.summary}
                    onChange={(e) => {
                      setProfile({ ...profile, summary: e.target.value });
                      clearError("summary.summary");
                    }}
                    placeholder="Senior Full Stack Software Engineer with extensive experience in cloud architecture and AI agents..."
                    className={cn(
                      fieldClassName("summary"),
                      "leading-relaxed",
                      errors["summary.summary"] && "border-destructive focus-visible:ring-destructive/30"
                    )}
                  />
                  {errors["summary.summary"] && (
                    <p className="text-[11px] font-medium text-destructive">{errors["summary.summary"]}</p>
                  )}
                  <div className="flex justify-end pt-2">
                    <Button
                      onClick={handleSaveSummary}
                      disabled={savingSection === "summary"}
                      className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover px-5 py-2 text-xs rounded-xl shadow-sm transition-all cursor-pointer"
                    >
                      Save Summary
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* --- Tab 3: Skills --- */}
            <TabsContent value="skills" className="mt-6 space-y-6">
              <Card className="border-border bg-card shadow-sm rounded-2xl">
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle className="text-base font-bold">Skills & Technologies</CardTitle>
                    <CardDescription className="text-xs">
                      Add technologies and frameworks you excel at.
                    </CardDescription>
                  </div>
                  <Badge variant="outline" className="border-destructive/40 text-destructive text-[10px] font-semibold">
                    Required
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-5">
                  {errors["skills.general"] && (
                    <p className="text-[11px] font-medium text-destructive">{errors["skills.general"]}</p>
                  )}
                  <div className="flex flex-col sm:flex-row gap-2.5 p-3 rounded-xl bg-muted border border-border">
                    <Input
                      value={newSkillName}
                      onChange={(e) => {
                        setNewSkillName(e.target.value);
                        clearError("skills.general");
                      }}
                      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), handleAddSkill())}
                      placeholder="e.g. Next.js, TypeScript, PostgreSQL"
                      className="bg-input-bg rounded-xl text-xs"
                    />
                    <Input
                      value={newSkillCategory}
                      onChange={(e) => setNewSkillCategory(e.target.value)}
                      placeholder="Category (e.g. Frontend)"
                      className="bg-input-bg rounded-xl text-xs sm:w-44"
                    />
                    <Button
                      type="button"
                      onClick={handleAddSkill}
                      className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover rounded-xl px-4 py-2 text-xs cursor-pointer shrink-0"
                    >
                      <HugeiconsIcon icon={PlusSignIcon} size={15} />
                      Add Skill
                    </Button>
                  </div>

                  {skills.length === 0 ? (
                    <p className="text-muted-foreground text-xs py-4 text-center">No skills logged yet.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {skills.map((skill, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-muted border border-border text-foreground"
                        >
                          <span className="font-semibold text-foreground">{skill.name}</span>
                          <span className="text-[10px] text-muted-foreground bg-background px-1.5 py-0.5 rounded">
                            {skill.category || "General"}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveSkill(idx)}
                            className="text-muted-foreground hover:text-error cursor-pointer ml-1"
                          >
                            <HugeiconsIcon icon={Delete02Icon} size={13} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex justify-end pt-2 border-t border-border">
                    <Button
                      onClick={handleSaveSkills}
                      disabled={savingSection === "skills"}
                      className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover px-5 py-2 text-xs rounded-xl shadow-sm transition-all cursor-pointer"
                    >
                      Save Skills
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* --- Tab 4: Experience --- */}
            <TabsContent value="experience" className="mt-6 space-y-6">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <span>Positions & Employment ({experiences.length})</span>
                  <Badge variant="outline" className="border-destructive/40 text-destructive text-[10px] font-semibold">
                    Required
                  </Badge>
                </h3>
                <Button
                  onClick={handleAddExperience}
                  className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover rounded-xl px-4 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <HugeiconsIcon icon={PlusSignIcon} size={15} />
                  Add Position
                </Button>
              </div>

              {errors["experiences.general"] && (
                <p className="text-[11px] font-medium text-destructive">{errors["experiences.general"]}</p>
              )}

              {experiences.length === 0 ? (
                <Card className="border-dashed border-border p-8 text-center rounded-2xl">
                  <p className="text-muted-foreground text-xs">No experience added yet.</p>
                </Card>
              ) : (
                experiences.map((exp, expIdx) => (
                  <Card
                    key={expIdx}
                    className="border-border bg-card shadow-sm rounded-2xl"
                  >
                    <CardHeader className="flex flex-row items-center justify-between pb-3">
                      <CardTitle className="text-sm font-bold">
                        Experience {expIdx + 1}
                      </CardTitle>
                      <button
                        type="button"
                        onClick={() => handleRemoveExperience(expIdx)}
                        className="text-muted-foreground hover:text-error p-1 cursor-pointer"
                        title="Delete Experience"
                      >
                        <HugeiconsIcon icon={Delete02Icon} size={16} />
                      </button>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <Label className="text-xs">Job Title <span className="text-destructive">*</span></Label>
                          <Input
                            value={exp.title}
                            onChange={(e) => {
                              handleUpdateExperience(expIdx, "title", e.target.value);
                              clearError(`experiences.${expIdx}.title`);
                            }}
                            placeholder="e.g. Lead Engineer"
                            className={cn("rounded-xl text-xs", errors[`experiences.${expIdx}.title`] && "border-destructive focus-visible:ring-destructive/30")}
                          />
                          {errors[`experiences.${expIdx}.title`] && (
                            <p className="text-[10px] font-medium text-destructive">{errors[`experiences.${expIdx}.title`]}</p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Company Name <span className="text-destructive">*</span></Label>
                          <Input
                            value={exp.company}
                            onChange={(e) => {
                              handleUpdateExperience(expIdx, "company", e.target.value);
                              clearError(`experiences.${expIdx}.company`);
                            }}
                            placeholder="e.g. Acme Corp"
                            className={cn("rounded-xl text-xs", errors[`experiences.${expIdx}.company`] && "border-destructive focus-visible:ring-destructive/30")}
                          />
                          {errors[`experiences.${expIdx}.company`] && (
                            <p className="text-[10px] font-medium text-destructive">{errors[`experiences.${expIdx}.company`]}</p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Start Date <span className="text-destructive">*</span></Label>
                          <Input
                            value={exp.start_date}
                            onChange={(e) => {
                              handleUpdateExperience(expIdx, "start_date", e.target.value);
                              clearError(`experiences.${expIdx}.start_date`);
                            }}
                            placeholder="Jan 2021"
                            className={cn("rounded-xl text-xs", errors[`experiences.${expIdx}.start_date`] && "border-destructive focus-visible:ring-destructive/30")}
                          />
                          {errors[`experiences.${expIdx}.start_date`] && (
                            <p className="text-[10px] font-medium text-destructive">{errors[`experiences.${expIdx}.start_date`]}</p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">End Date</Label>
                          <Input
                            value={exp.end_date}
                            onChange={(e) => handleUpdateExperience(expIdx, "end_date", e.target.value)}
                            placeholder="Present"
                            className="rounded-xl text-xs"
                          />
                        </div>
                      </div>

                      <div className="space-y-2 pt-2 border-t border-border">
                        <div className="flex justify-between items-center">
                          <Label className="text-xs font-semibold">Responsibilities & Achievements</Label>
                          <button
                            type="button"
                            onClick={() => handleAddResponsibility(expIdx)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent-text hover:underline cursor-pointer"
                          >
                            <HugeiconsIcon icon={PlusSignIcon} size={12} />
                            Add Bullet Point
                          </button>
                        </div>
                        {(exp.responsibilities || []).map((resp, respIdx) => (
                          <div key={respIdx} className="flex items-start gap-2">
                            <span className="text-accent-text mt-2 font-bold">•</span>
                            <Textarea
                              rows={2}
                              value={resp}
                              onChange={(e) => handleUpdateResponsibility(expIdx, respIdx, e.target.value)}
                              placeholder="Key achievement or responsibility..."
                              className="rounded-xl text-xs leading-relaxed"
                            />
                            <button
                              type="button"
                              onClick={() => handleRemoveResponsibility(expIdx, respIdx)}
                              className="text-muted-foreground hover:text-error p-1 mt-1 cursor-pointer"
                            >
                              <HugeiconsIcon icon={Delete02Icon} size={14} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}

              <div className="flex justify-end pt-2">
                <Button
                  onClick={handleSaveExperiences}
                  disabled={savingSection === "experiences"}
                  className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover px-5 py-2 text-xs rounded-xl shadow-sm transition-all cursor-pointer"
                >
                  Save Experience
                </Button>
              </div>
            </TabsContent>

            {/* --- Tab 5: Education --- */}
            <TabsContent value="education" className="mt-6 space-y-6">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <span>Degrees & Education ({educations.length})</span>
                  <Badge variant="outline" className="border-destructive/40 text-destructive text-[10px] font-semibold">
                    Required
                  </Badge>
                </h3>
                <Button
                  onClick={handleAddEducation}
                  className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover rounded-xl px-4 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <HugeiconsIcon icon={PlusSignIcon} size={15} />
                  Add Education
                </Button>
              </div>

              {errors["education.general"] && (
                <p className="text-[11px] font-medium text-destructive">{errors["education.general"]}</p>
              )}

              {educations.length === 0 ? (
                <Card className="border-dashed border-border p-8 text-center rounded-2xl">
                  <p className="text-muted-foreground text-xs">No education records added yet.</p>
                </Card>
              ) : (
                educations.map((edu, idx) => (
                  <Card
                    key={idx}
                    className="border-border bg-card shadow-sm rounded-2xl"
                  >
                    <CardHeader className="flex flex-row items-center justify-between pb-3">
                      <CardTitle className="text-sm font-bold">
                        Education {idx + 1}
                      </CardTitle>
                      <button
                        type="button"
                        onClick={() => handleRemoveEducation(idx)}
                        className="text-muted-foreground hover:text-error p-1 cursor-pointer"
                      >
                        <HugeiconsIcon icon={Delete02Icon} size={16} />
                      </button>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <Label className="text-xs">Institution <span className="text-destructive">*</span></Label>
                          <Input
                            value={edu.institution}
                            onChange={(e) => {
                              handleUpdateEducation(idx, "institution", e.target.value);
                              clearError(`education.${idx}.institution`);
                            }}
                            placeholder="e.g. Stanford University"
                            className={cn("rounded-xl text-xs", errors[`education.${idx}.institution`] && "border-destructive focus-visible:ring-destructive/30")}
                          />
                          {errors[`education.${idx}.institution`] && (
                            <p className="text-[10px] font-medium text-destructive">{errors[`education.${idx}.institution`]}</p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Degree <span className="text-destructive">*</span></Label>
                          <Input
                            value={edu.degree}
                            onChange={(e) => {
                              handleUpdateEducation(idx, "degree", e.target.value);
                              clearError(`education.${idx}.degree`);
                            }}
                            placeholder="e.g. Bachelor of Science"
                            className={cn("rounded-xl text-xs", errors[`education.${idx}.degree`] && "border-destructive focus-visible:ring-destructive/30")}
                          />
                          {errors[`education.${idx}.degree`] && (
                            <p className="text-[10px] font-medium text-destructive">{errors[`education.${idx}.degree`]}</p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Field of Study</Label>
                          <Input
                            value={edu.field_of_study}
                            onChange={(e) => handleUpdateEducation(idx, "field_of_study", e.target.value)}
                            placeholder="e.g. Computer Science"
                            className="rounded-xl text-xs"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <Label className="text-xs">Graduation Year</Label>
                            <Input
                              value={edu.end_date}
                              onChange={(e) => handleUpdateEducation(idx, "end_date", e.target.value)}
                              placeholder="2022"
                              className="rounded-xl text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">GPA (Optional)</Label>
                            <Input
                              value={edu.gpa}
                              onChange={(e) => handleUpdateEducation(idx, "gpa", e.target.value)}
                              placeholder="3.9"
                              className="rounded-xl text-xs"
                            />
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}

              <div className="flex justify-end pt-2">
                <Button
                  onClick={handleSaveEducation}
                  disabled={savingSection === "education"}
                  className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover px-5 py-2 text-xs rounded-xl shadow-sm transition-all cursor-pointer"
                >
                  Save Education
                </Button>
              </div>
            </TabsContent>

            {/* --- Tab 6: Projects (Matching the Reference Image Exactly) --- */}
            <TabsContent value="projects" className="mt-6 space-y-6">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <span>Featured Projects ({projects.length})</span>
                  <Badge variant="secondary" className="text-[10px] font-semibold">Optional</Badge>
                </h3>
                <Button
                  onClick={handleAddProject}
                  className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover rounded-xl px-4 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <HugeiconsIcon icon={PlusSignIcon} size={15} />
                  Add Project
                </Button>
              </div>

              {projects.length === 0 ? (
                <Card className="border-dashed border-border p-8 text-center rounded-2xl">
                  <p className="text-muted-foreground text-xs">No projects added yet.</p>
                </Card>
              ) : (
                projects.map((proj, idx) => (
                  <Card
                    key={idx}
                    className="border-border bg-card shadow-sm rounded-2xl"
                  >
                    <CardHeader className="flex flex-row items-center justify-between pb-3">
                      <CardTitle className="text-sm font-bold text-foreground">
                        Project {idx + 1}
                      </CardTitle>
                      <button
                        type="button"
                        onClick={() => handleRemoveProject(idx)}
                        className="text-muted-foreground hover:text-error p-1 cursor-pointer"
                        title="Delete Project"
                      >
                        <HugeiconsIcon icon={Delete02Icon} size={16} />
                      </button>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {/* Name */}
                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold text-foreground">Name <span className="text-destructive">*</span></Label>
                        <Input
                          value={proj.title}
                          onChange={(e) => {
                            handleUpdateProject(idx, "title", e.target.value);
                            clearError(`projects.${idx}.title`);
                          }}
                          placeholder="e.g. ScaleETL"
                          className={cn("rounded-xl text-xs bg-input-bg", errors[`projects.${idx}.title`] && "border-destructive focus-visible:ring-destructive/30")}
                        />
                        {errors[`projects.${idx}.title`] && (
                          <p className="text-[10px] font-medium text-destructive">{errors[`projects.${idx}.title`]}</p>
                        )}
                      </div>

                      {/* URL */}
                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                          URL
                          <span className="text-[10px] font-medium text-warning">Recommended</span>
                        </Label>
                        <Input
                          value={proj.url}
                          onChange={(e) => {
                            handleUpdateProject(idx, "url", e.target.value);
                            clearError(`projects.${idx}.url`);
                          }}
                          placeholder="https://..."
                          className={cn(
                            RECOMMENDED_FIELD_CLASS,
                            errors[`projects.${idx}.url`] && "border-destructive focus-visible:ring-destructive/30"
                          )}
                        />
                        {errors[`projects.${idx}.url`] && (
                          <p className="text-[10px] font-medium text-destructive">{errors[`projects.${idx}.url`]}</p>
                        )}
                      </div>

                      {/* Description */}
                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold text-foreground">Description <span className="text-destructive">*</span></Label>
                        <Textarea
                          rows={3}
                          value={proj.description}
                          onChange={(e) => {
                            handleUpdateProject(idx, "description", e.target.value);
                            clearError(`projects.${idx}.description`);
                          }}
                          placeholder="High-performance CLI for partitioning, transforming, loading, and searching CSV datasets..."
                          className={cn("rounded-xl text-xs leading-relaxed bg-input-bg", errors[`projects.${idx}.description`] && "border-destructive focus-visible:ring-destructive/30")}
                        />
                        {errors[`projects.${idx}.description`] && (
                          <p className="text-[10px] font-medium text-destructive">{errors[`projects.${idx}.description`]}</p>
                        )}
                      </div>

                      {/* Technologies (comma-separated) */}
                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold text-foreground">
                          Technologies (comma-separated)
                        </Label>
                        <Input
                          value={(proj.technologies || []).join(", ")}
                          onChange={(e) => {
                            const list = e.target.value
                              .split(",")
                              .map((t) => t.trim())
                              .filter(Boolean);
                            handleUpdateProject(idx, "technologies", list);
                          }}
                          placeholder="e.g. Rust, ClickHouse, Docker"
                          className="rounded-xl text-xs bg-input-bg"
                        />
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}

              <div className="flex justify-end pt-2">
                <Button
                  onClick={handleSaveProjects}
                  disabled={savingSection === "projects"}
                  className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover px-5 py-2 text-xs rounded-xl shadow-sm transition-all cursor-pointer"
                >
                  Save Projects
                </Button>
              </div>
            </TabsContent>

            {/* --- Tab 7: Certifications --- */}
            <TabsContent value="certifications" className="mt-6 space-y-6">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <span>Certificates & Credentials ({certifications.length})</span>
                  <Badge variant="secondary" className="text-[10px] font-semibold">Optional</Badge>
                </h3>
                <Button
                  onClick={handleAddCertification}
                  className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover rounded-xl px-4 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <HugeiconsIcon icon={PlusSignIcon} size={15} />
                  Add Certification
                </Button>
              </div>

              {certifications.length === 0 ? (
                <Card className="border-dashed border-border p-8 text-center rounded-2xl">
                  <p className="text-muted-foreground text-xs">No certifications added yet.</p>
                </Card>
              ) : (
                certifications.map((cert, idx) => (
                  <Card
                    key={idx}
                    className="border-border bg-card shadow-sm rounded-2xl"
                  >
                    <CardHeader className="flex flex-row items-center justify-between pb-3">
                      <CardTitle className="text-sm font-bold text-foreground">
                        Certification {idx + 1}
                      </CardTitle>
                      <button
                        type="button"
                        onClick={() => handleRemoveCertification(idx)}
                        className="text-muted-foreground hover:text-error p-1 cursor-pointer"
                        title="Delete Certification"
                      >
                        <HugeiconsIcon icon={Delete02Icon} size={16} />
                      </button>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold">Name <span className="text-destructive">*</span></Label>
                        <Input
                          value={cert.name}
                          onChange={(e) => {
                            handleUpdateCertification(idx, "name", e.target.value);
                            clearError(`certifications.${idx}.name`);
                          }}
                          placeholder="e.g. AWS Certified Solutions Architect"
                          className={cn("rounded-xl text-xs bg-input-bg", errors[`certifications.${idx}.name`] && "border-destructive focus-visible:ring-destructive/30")}
                        />
                        {errors[`certifications.${idx}.name`] && (
                          <p className="text-[10px] font-medium text-destructive">{errors[`certifications.${idx}.name`]}</p>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <Label className="text-xs font-semibold">Issuer <span className="text-destructive">*</span></Label>
                          <Input
                            value={cert.issuer}
                            onChange={(e) => {
                              handleUpdateCertification(idx, "issuer", e.target.value);
                              clearError(`certifications.${idx}.issuer`);
                            }}
                            placeholder="e.g. Amazon Web Services"
                            className={cn("rounded-xl text-xs bg-input-bg", errors[`certifications.${idx}.issuer`] && "border-destructive focus-visible:ring-destructive/30")}
                          />
                          {errors[`certifications.${idx}.issuer`] && (
                            <p className="text-[10px] font-medium text-destructive">{errors[`certifications.${idx}.issuer`]}</p>
                          )}
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs font-semibold">Issue Date <span className="text-destructive">*</span></Label>
                          <Input
                            value={cert.issue_date}
                            onChange={(e) => {
                              handleUpdateCertification(idx, "issue_date", e.target.value);
                              clearError(`certifications.${idx}.issue_date`);
                            }}
                            placeholder="2023"
                            className={cn("rounded-xl text-xs bg-input-bg", errors[`certifications.${idx}.issue_date`] && "border-destructive focus-visible:ring-destructive/30")}
                          />
                          {errors[`certifications.${idx}.issue_date`] && (
                            <p className="text-[10px] font-medium text-destructive">{errors[`certifications.${idx}.issue_date`]}</p>
                          )}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold flex items-center gap-1.5">
                          Credential URL
                          <span className="text-[10px] font-medium text-warning">Recommended</span>
                        </Label>
                        <Input
                          value={cert.credential_url}
                          onChange={(e) => {
                            handleUpdateCertification(idx, "credential_url", e.target.value);
                            clearError(`certifications.${idx}.credential_url`);
                          }}
                          placeholder="https://..."
                          className={cn(
                            "rounded-xl text-xs border-warning-border bg-warning-soft",
                            errors[`certifications.${idx}.credential_url`] && "border-destructive focus-visible:ring-destructive/30"
                          )}
                        />
                        {errors[`certifications.${idx}.credential_url`] && (
                          <p className="text-[10px] font-medium text-destructive">{errors[`certifications.${idx}.credential_url`]}</p>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}

              <div className="flex justify-end pt-2">
                <Button
                  onClick={handleSaveCertifications}
                  disabled={savingSection === "certifications"}
                  className="bg-accent text-accent-foreground font-semibold hover:bg-accent-hover px-5 py-2 text-xs rounded-xl shadow-sm transition-all cursor-pointer"
                >
                  Save Certifications
                </Button>
              </div>
            </TabsContent>

            {/* --- Tab 8: Reusable Saved Answers --- */}
            <TabsContent value="saved_answers" className="mt-6 space-y-6">
              <SavedAnswersManager />
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}
