/**
 * @file lib/mocks/ats.ts
 * Mock data and types for Feature 2 (ATS Score - Part 2A).
 */

export interface AtsBreakdown {
  keywords: number; // 0-30
  formatting: number; // 0-20
  sections: number; // 0-20
  length: number; // 0-15
  contactInfo: number; // 0-15
}

/** A single scored/missing signal inside a category. */
export interface AtsDetailItem {
  label: string;
  points: number;
  met: boolean;
  fix?: string;
}

/** Explainable view of one breakdown category: why this score, what is missing. */
export interface AtsCategoryDetail {
  earned: number;
  max: number;
  summary: string;
  items: AtsDetailItem[];
}

export interface AtsBreakdownDetail {
  keywords: AtsCategoryDetail;
  formatting: AtsCategoryDetail;
  sections: AtsCategoryDetail;
  length: AtsCategoryDetail;
  contactInfo: AtsCategoryDetail;
}

/** One best-fitting target role with matched / missing keywords. */
export interface TargetRoleFit {
  role: string;
  fit: number; // 0-100
  matchedKeywords: string[];
  missingKeywords: string[];
}

/** Per-role skill growth guidance (market-aware, cached per resume). */
export interface RoleSkillGuidance {
  role: string;
  youHave: string[];
  inDemand: string[];
  focusNext: string[];
  marketNote: string;
  source: "ai" | "curated";
}

export interface AtsScoreData {
  overall: number; // 0-100
  breakdown: AtsBreakdown;
  detail?: AtsBreakdownDetail;
  tips: string[];
  analyzedAt?: string;
}

/** AI-detected role/skills insights for a resume (resume_insights table). */
export interface AtsInsights {
  primaryRole: string;
  seniority: string;
  topSkills: string[];
  domains: string[];
  suggestedKeywords: string[];
  targetRoles: TargetRoleFit[];
  skillGuidance?: RoleSkillGuidance[];
}

export function getAtsLabel(score: number): {
  label: "Needs work" | "Good" | "Excellent";
  colorClass: string;
  strokeClass: string;
  badgeClass: string;
} {
  if (score >= 95) {
    return {
      label: "Excellent",
      colorClass: "text-emerald-600 dark:text-emerald-400",
      strokeClass: "stroke-emerald-500",
      badgeClass: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
    };
  }
  if (score >= 70) {
    return {
      label: "Good",
      colorClass: "text-amber-600 dark:text-amber-400",
      strokeClass: "stroke-amber-500",
      badgeClass: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30",
    };
  }
  return {
    label: "Needs work",
    colorClass: "text-rose-600 dark:text-rose-400",
    strokeClass: "stroke-rose-500",
    badgeClass: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30",
  };
}

export const MOCK_ATS_SCORE: AtsScoreData = {
  overall: 82,
  breakdown: {
    keywords: 24,
    formatting: 18,
    sections: 17,
    length: 12,
    contactInfo: 11,
  },
  tips: [
    "Add measurable results (e.g. 'Increased conversion by 20%' or 'Saved 5 hours/week') in your recent experience bullets.",
    "Include your LinkedIn or portfolio URL clearly in the top contact header.",
    "Standardize section headings to 'Experience', 'Education', and 'Skills' for strict ATS parsers.",
    "Add 3-5 core domain keywords from your target roles into your Skills section.",
  ],
  analyzedAt: new Date().toISOString(),
};
