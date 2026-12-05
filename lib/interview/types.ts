/**
 * @file lib/interview/types.ts
 * Type definitions for Feature 5: Strict Mock Interview
 */

export type InterviewCategory = "technical" | "behavioral" | "situational" | "role_fit";
export type InterviewSessionStatus = "in_progress" | "completed" | "abandoned";

export interface MockInterviewQuestion {
  id: string;
  sessionId: string;
  questionIndex: number; // 0 to 4
  question: string;
  category: InterviewCategory;
  idealAnswer: string; // Server-side truth, hidden until answered
  keyPointsToCover: string[];
  userAnswer?: string | null;
  score?: number | null; // 0-100
  feedback?: string | null;
  answeredAt?: string | null;
}

/** Sanitized version sent to frontend (idealAnswer hidden until answered) */
export interface SanitizedInterviewQuestion {
  id: string;
  questionIndex: number;
  question: string;
  category: InterviewCategory;
  keyPointsToCover?: string[];
  userAnswer?: string | null;
  score?: number | null;
  feedback?: string | null;
  idealAnswer?: string | null; // ONLY present if question is already answered!
  isAnswered: boolean;
}

export interface MockInterviewSession {
  id: string;
  userId: string;
  jobId?: string | null;
  jobTitle: string;
  company: string;
  status: InterviewSessionStatus;
  currentQuestionIndex: number;
  totalQuestions: number;
  overallScore?: number | null;
  feedbackSummary?: string | null;
  strengths: string[];
  improvements: string[];
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  questions?: SanitizedInterviewQuestion[];
}

export interface AnswerEvaluationResult {
  score: number; // 0-100
  feedback: string;
  strengths: string[];
  gaps: string[];
  idealAnswer: string;
  isCompleted: boolean;
  overallScore?: number;
  feedbackSummary?: string;
}

export const FREE_MOCK_INTERVIEW_LIMIT = 3;
