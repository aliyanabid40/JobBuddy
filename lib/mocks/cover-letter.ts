/**
 * @file lib/mocks/cover-letter.ts
 * Mock cover letter helper for Feature 3 (Cover Letter - Part 3A).
 */

export interface CoverLetterRecord {
  jobId: string;
  content: string;
  source: "manual" | "ai_apply";
  createdAt: string;
}

export function getMockCoverLetter(jobTitle: string, company: string): string {
  const safeRole = jobTitle?.trim() || "this role";
  const safeCompany = company?.trim() || "your team";

  return [
    `Dear ${safeCompany} Hiring Team,`,
    `I am writing to express my strong interest in the ${safeRole} position at ${safeCompany}. With my hands-on experience building scalable, user-centric solutions and collaborating across cross-functional teams, I am excited about the opportunity to contribute meaningfully to your upcoming initiatives.`,
    `In my previous roles, I consistently delivered measurable improvements in quality, reliability, and execution speed while adapting quickly to new tools and workflows. I bring strong problem-solving fundamentals, clear communication, and a commitment to shipping dependable work.`,
    `Thank you for considering my application for the ${safeRole} role at ${safeCompany}. I would welcome the chance to discuss how my background aligns with your team's goals.`,
  ].join("\n\n");
}
