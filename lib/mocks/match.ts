/**
 * @file lib/mocks/match.ts
 * Mock data and client helpers for Feature 1 (Match Score + 60% Filter).
 */

export interface MatchBreakdown {
  skills: number; // max 50
  experience: number; // max 25
  title: number; // max 15
  location: number; // max 10
}

export interface JobMatchDetails {
  jobId: string;
  score: number;
  breakdown: MatchBreakdown;
  matchedKeywords: string[];
  missingKeywords: string[];
  tips: string[];
  isEstimated?: boolean;
}

export const MOCK_MATCH_DETAILS: Record<string, JobMatchDetails> = {
  default_high: {
    jobId: "default_high",
    score: 88,
    breakdown: {
      skills: 44,
      experience: 22,
      title: 14,
      location: 8,
    },
    matchedKeywords: ["React", "TypeScript", "Next.js", "Tailwind CSS", "Node.js", "REST APIs"],
    missingKeywords: ["GraphQL", "Docker", "AWS ECS"],
    tips: [
      "Highlight your Next.js and full-stack projects in the summary.",
      "Add any containerization or Docker exposure to your skills list.",
      "Emphasize teamwork in fast-paced startup environments.",
    ],
  },
  default_mid: {
    jobId: "default_mid",
    score: 68,
    breakdown: {
      skills: 34,
      experience: 16,
      title: 10,
      location: 8,
    },
    matchedKeywords: ["JavaScript", "React", "Git", "CSS"],
    missingKeywords: ["TypeScript", "CI/CD", "Jest", "Microservices"],
    tips: [
      "Mention your testing experience with Jest or unit test libraries.",
      "Add TypeScript experience to bump your score by 15%+.",
    ],
  },
  default_low: {
    jobId: "default_low",
    score: 48,
    breakdown: {
      skills: 22,
      experience: 12,
      title: 8,
      location: 6,
    },
    matchedKeywords: ["Web Development", "HTML/CSS"],
    missingKeywords: ["Distributed Systems", "Kubernetes", "Golang", "System Design"],
    tips: [
      "This position requires backend systems experience that isn't highlighted on your profile.",
      "Consider updating your resume with cloud infrastructure skills if you have them.",
    ],
  },
};

export function getMockMatchDetails(jobId: string, currentScore?: number): JobMatchDetails {
  const score = currentScore ?? 75;
  if (score >= 75) {
    return { ...MOCK_MATCH_DETAILS.default_high, jobId, score };
  }
  if (score >= 60) {
    return { ...MOCK_MATCH_DETAILS.default_mid, jobId, score };
  }
  return { ...MOCK_MATCH_DETAILS.default_low, jobId, score };
}
