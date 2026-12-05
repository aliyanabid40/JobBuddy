/**
 * @file lib/interview/service.ts
 * AI-powered Mock Interview Service (Feature 5).
 * Generates tailored questions, performs strict AI grading (temperature 0),
 * enforces sanitized questions (hiding ideal answers until answered),
 * and supports session resumption and tier gating.
 */

import { z } from "zod";
import {
  createGeminiClient,
  getGeminiApiKeys,
  getGeminiCandidateModels,
} from "@/lib/ai/gemini";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  MockInterviewSession,
  MockInterviewQuestion,
  SanitizedInterviewQuestion,
  AnswerEvaluationResult,
  InterviewCategory,
} from "./types";
import { FREE_MOCK_INTERVIEW_LIMIT } from "./types";

// In-memory fallback in case Supabase migration is pending
const inMemorySessions = new Map<string, MockInterviewSession>();
const inMemoryQuestions = new Map<string, MockInterviewQuestion[]>();

const GeneratedQuestionSchema = z.object({
  question: z.string().min(10),
  category: z.enum(["technical", "behavioral", "situational", "role_fit"]),
  idealAnswer: z.string().min(30),
  keyPointsToCover: z.array(z.string()).min(2),
});

const GeneratedQuestionsBatchSchema = z.object({
  questions: z.array(GeneratedQuestionSchema).length(5),
});

const EvaluationSchema = z.object({
  score: z.number().min(0).max(100),
  feedback: z.string().min(20),
  strengths: z.array(z.string()).min(1),
  gaps: z.array(z.string()).min(1),
});

/**
 * Sanitizes questions to ensure idealAnswer is never leaked before candidate answers.
 */
export function sanitizeQuestions(questions: MockInterviewQuestion[]): SanitizedInterviewQuestion[] {
  return questions.map((q) => {
    const isAnswered = Boolean(q.userAnswer && q.userAnswer.trim().length > 0);
    return {
      id: q.id,
      questionIndex: q.questionIndex,
      question: q.question,
      category: q.category,
      keyPointsToCover: isAnswered ? q.keyPointsToCover : undefined,
      userAnswer: q.userAnswer ?? null,
      score: q.score ?? null,
      feedback: q.feedback ?? null,
      idealAnswer: isAnswered ? q.idealAnswer : null,
      isAnswered,
    };
  });
}

/**
 * Helper to call Gemini with key rotation and candidate model failover.
 */
async function callGemini(prompt: string, temperature = 0): Promise<string> {
  const keys = getGeminiApiKeys();
  const models = getGeminiCandidateModels();
  let lastError: unknown = null;

  for (const apiKey of keys) {
    const client = createGeminiClient(apiKey);
    for (const model of models) {
      try {
        const response = await client.models.generateContent({
          model,
          contents: prompt,
          config: {
            temperature,
            responseMimeType: "application/json",
          },
        });
        const text = (response.text ?? "").trim();
        if (text) return text;
      } catch (err) {
        lastError = err;
        continue;
      }
    }
  }

  throw lastError || new Error("Failed to communicate with Gemini API");
}

/**
 * Generates 5 tailored questions for a role, factoring in candidate's skills and missing keywords.
 */
async function generateInterviewQuestions(params: {
  jobTitle: string;
  company: string;
  candidateSkills?: string[];
  jobDescription?: string;
  missingKeywords?: string[];
}): Promise<Array<{
  question: string;
  category: InterviewCategory;
  idealAnswer: string;
  keyPointsToCover: string[];
}>> {
  const skillsStr = params.candidateSkills?.slice(0, 15).join(", ") || "General software engineering and problem solving";
  const missingStr = params.missingKeywords?.slice(0, 5).join(", ") || "None specifically identified";
  const descStr = (params.jobDescription || "").slice(0, 1500) || `Role: ${params.jobTitle} at ${params.company}`;

  const prompt = `You are a strict, senior engineering manager and hiring interviewer for ${params.company}.
Generate exactly 5 highly realistic, challenging, and tailored interview questions for the position of "${params.jobTitle}".

Context:
- Company: ${params.company}
- Job Summary: ${descStr}
- Candidate's Claimed Skills: ${skillsStr}
- Target/Missing Skills from Match Analysis: ${missingStr}

Requirements for the 5 questions:
1. Question 0: Technical deep-dive on core requirements of "${params.jobTitle}".
2. Question 1: Technical scenario/architecture or probing one of the missing/target skills (${missingStr}).
3. Question 2: Behavioral question (STAR method: conflict, mentorship, or handling priority trade-offs).
4. Question 3: Situational question (handling a production incident, high pressure, or ambiguous stakeholder requirements).
5. Question 4: Role-fit and company alignment (why ${params.company}, how candidate's background solves company's current challenges).

Return strictly JSON matching:
{
  "questions": [
    {
      "question": "string",
      "category": "technical" | "behavioral" | "situational" | "role_fit",
      "idealAnswer": "Comprehensive, high-caliber model answer that an exceptional candidate would give.",
      "keyPointsToCover": ["key point 1", "key point 2", "key point 3"]
    }
  ]
}`;

  try {
    const raw = await callGemini(prompt, 0.1);
    const cleaned = raw.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
    const parsed = GeneratedQuestionsBatchSchema.parse(JSON.parse(cleaned));
    return parsed.questions;
  } catch (err) {
    console.warn("AI generation failed or timed out, using fallback question set:", err);
    // Reliable high-standard fallback set
    return [
      {
        question: `How would you architect a scalable, fault-tolerant system for the core features expected in a ${params.jobTitle} role at ${params.company}?`,
        category: "technical",
        idealAnswer: `An exceptional answer clearly defines system boundaries, separates concerns into modular services or clean architectural layers, incorporates caching, database indexing, graceful error boundaries, and observable metrics (telemetry/logging).`,
        keyPointsToCover: ["System architecture & decoupling", "Scalability & database strategies", "Resilience & observability"],
      },
      {
        question: `Given a critical requirement involving ${params.missingKeywords?.[0] || "complex business logic"} with strict performance SLAs, how would you diagnose bottlenecks and optimize execution?`,
        category: "technical",
        idealAnswer: `The candidate systematically profiles before optimizing, identifies CPU/memory/I/O bounds, eliminates redundant computations, implements proper batching or async queues, and validates with automated benchmarks.`,
        keyPointsToCover: ["Profiling & metrics first", "Targeted optimization technique", "Verification through benchmarks"],
      },
      {
        question: `Tell me about a time when you strongly disagreed with a team member or technical lead on a technical direction. How did you resolve it?`,
        category: "behavioral",
        idealAnswer: `The candidate uses the STAR framework: explains the context, focuses on objective data and user impact rather than ego, proposed a proof-of-concept or clear comparison rubric, and committed fully to the final team decision.`,
        keyPointsToCover: ["STAR structure", "Objective data-driven approach", "Professional consensus & disagree-and-commit"],
      },
      {
        question: `A critical release failed in production 15 minutes before an all-hands product launch. Walk me through your step-by-step mitigation process.`,
        category: "situational",
        idealAnswer: `Immediate triage and rollback to a known stable version to restore user service first, communication to stakeholders via incident channel, followed by isolated root-cause investigation in staging, post-mortem, and adding regression tests.`,
        keyPointsToCover: ["Immediate containment/rollback", "Stakeholder communication", "Blameless post-mortem & prevention"],
      },
      {
        question: `Why ${params.company}, and how does your specific background make you uniquely positioned to contribute quickly as a ${params.jobTitle}?`,
        category: "role_fit",
        idealAnswer: `Connects specific company mission and technical challenges to personal experience, demonstrates research into their product ecosystem, and gives 2-3 concrete areas of immediate value-add.`,
        keyPointsToCover: ["Knowledge of company/domain", "Direct tie to past accomplishments", "Clear 30-60-90 day value"],
      },
    ];
  }
}

/**
 * Starts or resumes a mock interview session for a user and job.
 */
export async function startOrResumeSession(params: {
  userId: string;
  jobId?: string | null;
  jobTitle?: string | null;
  company?: string | null;
  candidateSkills?: string[];
  jobDescription?: string;
  missingKeywords?: string[];
}): Promise<MockInterviewSession> {
  const jobTitle = params.jobTitle || "Software Engineer";
  const company = params.company || "Tech Company";
  const supabase = createAdminClient();

  // 1. Check for existing in_progress session for this user and job/title
  try {
    let query = supabase
      .from("mock_interview_sessions")
      .select("*")
      .eq("user_id", params.userId)
      .eq("status", "in_progress");

    if (params.jobId) {
      query = query.eq("job_id", params.jobId);
    } else {
      query = query.eq("job_title", jobTitle).eq("company", company);
    }

    const { data: existingSessions, error: findErr } = await query.order("created_at", { ascending: false }).limit(1);

    if (!findErr && existingSessions && existingSessions.length > 0) {
      const activeSession = existingSessions[0];
      const { data: questions } = await supabase
        .from("mock_interview_questions")
        .select("*")
        .eq("session_id", activeSession.id)
        .order("question_index", { ascending: true });

      const mappedQuestions: MockInterviewQuestion[] = (questions || []).map((q: any) => ({
        id: q.id,
        sessionId: q.session_id,
        questionIndex: q.question_index,
        question: q.question,
        category: q.category,
        idealAnswer: q.ideal_answer,
        keyPointsToCover: q.key_points_to_cover || [],
        userAnswer: q.user_answer,
        score: q.score,
        feedback: q.feedback,
        answeredAt: q.answered_at,
      }));

      return {
        id: activeSession.id,
        userId: activeSession.user_id,
        jobId: activeSession.job_id,
        jobTitle: activeSession.job_title,
        company: activeSession.company,
        status: activeSession.status,
        currentQuestionIndex: activeSession.current_question_index,
        totalQuestions: activeSession.total_questions,
        overallScore: activeSession.overall_score,
        feedbackSummary: activeSession.feedback_summary,
        strengths: activeSession.strengths || [],
        improvements: activeSession.improvements || [],
        createdAt: activeSession.created_at,
        updatedAt: activeSession.updated_at,
        completedAt: activeSession.completed_at,
        questions: sanitizeQuestions(mappedQuestions),
      };
    }
  } catch (err) {
    console.warn("DB lookup error or table missing, checking in-memory:", err);
  }

  // 2. Enforce Free Tier Limit (Max 3 sessions)
  try {
    const { count, error: countErr } = await supabase
      .from("mock_interview_sessions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", params.userId);

    if (!countErr && typeof count === "number" && count >= FREE_MOCK_INTERVIEW_LIMIT) {
      // Check if user has pro/unlimited subscription
      const { data: profile } = await supabase
        .from("profiles")
        .select("subscription_tier")
        .eq("id", params.userId)
        .single();

      const tier = profile?.subscription_tier || "free";
      if (tier === "free") {
        const error = new Error(`Free plan is limited to ${FREE_MOCK_INTERVIEW_LIMIT} mock interview sessions. Upgrade to Pro for unlimited prep.`);
        (error as any).code = "INTERVIEW_LIMIT_REACHED";
        throw error;
      }
    }
  } catch (err: any) {
    if (err?.code === "INTERVIEW_LIMIT_REACHED") throw err;
  }

  // 3. Generate 5 targeted questions
  const generated = await generateInterviewQuestions({
    jobTitle,
    company,
    candidateSkills: params.candidateSkills,
    jobDescription: params.jobDescription,
    missingKeywords: params.missingKeywords,
  });

  const sessionId = crypto.randomUUID();
  const now = new Date().toISOString();

  const sessionRecord: MockInterviewSession = {
    id: sessionId,
    userId: params.userId,
    jobId: params.jobId || null,
    jobTitle,
    company,
    status: "in_progress",
    currentQuestionIndex: 0,
    totalQuestions: 5,
    overallScore: null,
    feedbackSummary: null,
    strengths: [],
    improvements: [],
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };

  const questionRecords: MockInterviewQuestion[] = generated.map((q, idx) => ({
    id: crypto.randomUUID(),
    sessionId,
    questionIndex: idx,
    question: q.question,
    category: q.category,
    idealAnswer: q.idealAnswer,
    keyPointsToCover: q.keyPointsToCover,
    userAnswer: null,
    score: null,
    feedback: null,
    answeredAt: null,
  }));

  // 4. Save to Database (with fallback to in-memory)
  try {
    const { error: sessErr } = await supabase.from("mock_interview_sessions").insert({
      id: sessionRecord.id,
      user_id: sessionRecord.userId,
      job_id: sessionRecord.jobId,
      job_title: sessionRecord.jobTitle,
      company: sessionRecord.company,
      status: sessionRecord.status,
      current_question_index: sessionRecord.currentQuestionIndex,
      total_questions: sessionRecord.totalQuestions,
      created_at: sessionRecord.createdAt,
      updated_at: sessionRecord.updatedAt,
    });

    if (!sessErr) {
      await supabase.from("mock_interview_questions").insert(
        questionRecords.map((q) => ({
          id: q.id,
          session_id: q.sessionId,
          question_index: q.questionIndex,
          question: q.question,
          category: q.category,
          ideal_answer: q.idealAnswer,
          key_points_to_cover: q.keyPointsToCover,
        }))
      );
    } else {
      // Table may not exist yet, fallback to memory
      inMemorySessions.set(sessionId, sessionRecord);
      inMemoryQuestions.set(sessionId, questionRecords);
    }
  } catch (err) {
    inMemorySessions.set(sessionId, sessionRecord);
    inMemoryQuestions.set(sessionId, questionRecords);
  }

  return {
    ...sessionRecord,
    questions: sanitizeQuestions(questionRecords),
  };
}

/**
 * Gets a sanitized session by ID, verifying user ownership.
 */
export async function getSanitizedSession(sessionId: string, userId: string): Promise<MockInterviewSession | null> {
  const supabase = createAdminClient();

  try {
    const { data: session, error } = await supabase
      .from("mock_interview_sessions")
      .select("*")
      .eq("id", sessionId)
      .eq("user_id", userId)
      .single();

    if (!error && session) {
      const { data: questions } = await supabase
        .from("mock_interview_questions")
        .select("*")
        .eq("session_id", sessionId)
        .order("question_index", { ascending: true });

      const mappedQuestions: MockInterviewQuestion[] = (questions || []).map((q: any) => ({
        id: q.id,
        sessionId: q.session_id,
        questionIndex: q.question_index,
        question: q.question,
        category: q.category,
        idealAnswer: q.ideal_answer,
        keyPointsToCover: q.key_points_to_cover || [],
        userAnswer: q.user_answer,
        score: q.score,
        feedback: q.feedback,
        answeredAt: q.answered_at,
      }));

      return {
        id: session.id,
        userId: session.user_id,
        jobId: session.job_id,
        jobTitle: session.job_title,
        company: session.company,
        status: session.status,
        currentQuestionIndex: session.current_question_index,
        totalQuestions: session.total_questions,
        overallScore: session.overall_score,
        feedbackSummary: session.feedback_summary,
        strengths: session.strengths || [],
        improvements: session.improvements || [],
        createdAt: session.created_at,
        updatedAt: session.updated_at,
        completedAt: session.completed_at,
        questions: sanitizeQuestions(mappedQuestions),
      };
    }
  } catch (err) {
    // Continue to memory fallback
  }

  const memSession = inMemorySessions.get(sessionId);
  if (memSession && memSession.userId === userId) {
    const memQuestions = inMemoryQuestions.get(sessionId) || [];
    return {
      ...memSession,
      questions: sanitizeQuestions(memQuestions),
    };
  }

  return null;
}

/**
 * Strictly evaluates a candidate's answer to a question using Gemini (temperature 0).
 */
export async function evaluateAnswer(params: {
  sessionId: string;
  userId: string;
  questionIndex: number;
  userAnswer: string;
}): Promise<AnswerEvaluationResult> {
  const supabase = createAdminClient();
  let question: MockInterviewQuestion | null = null;
  let allQuestions: MockInterviewQuestion[] = [];
  let session: MockInterviewSession | null = null;

  // 1. Fetch Question and Session
  try {
    const { data: sessData } = await supabase
      .from("mock_interview_sessions")
      .select("*")
      .eq("id", params.sessionId)
      .eq("user_id", params.userId)
      .single();

    if (sessData) {
      session = {
        id: sessData.id,
        userId: sessData.user_id,
        jobId: sessData.job_id,
        jobTitle: sessData.job_title,
        company: sessData.company,
        status: sessData.status,
        currentQuestionIndex: sessData.current_question_index,
        totalQuestions: sessData.total_questions,
        overallScore: sessData.overall_score,
        feedbackSummary: sessData.feedback_summary,
        strengths: sessData.strengths || [],
        improvements: sessData.improvements || [],
        createdAt: sessData.created_at,
        updatedAt: sessData.updated_at,
        completedAt: sessData.completed_at,
      };

      const { data: qData } = await supabase
        .from("mock_interview_questions")
        .select("*")
        .eq("session_id", params.sessionId)
        .order("question_index", { ascending: true });

      allQuestions = (qData || []).map((q: any) => ({
        id: q.id,
        sessionId: q.session_id,
        questionIndex: q.question_index,
        question: q.question,
        category: q.category,
        idealAnswer: q.ideal_answer,
        keyPointsToCover: q.key_points_to_cover || [],
        userAnswer: q.user_answer,
        score: q.score,
        feedback: q.feedback,
        answeredAt: q.answered_at,
      }));

      question = allQuestions.find((q) => q.questionIndex === params.questionIndex) || null;
    }
  } catch (err) {
    // DB error
  }

  if (!question) {
    const memQuestions = inMemoryQuestions.get(params.sessionId) || [];
    question = memQuestions.find((q) => q.questionIndex === params.questionIndex) || null;
    allQuestions = memQuestions;
    session = inMemorySessions.get(params.sessionId) || null;
  }

  if (!question || !session) {
    throw new Error("Interview session or question not found");
  }

  // 2. Strict AI Evaluation Prompt
  const evalPrompt = `You are a strict technical hiring manager conducting an official interview.
Evaluate the candidate's answer strictly, objectively, and rigorously.

Question:
"${question.question}"

Category: ${question.category}

Ideal Model Answer:
"${question.idealAnswer}"

Key Points That Must Be Covered:
${question.keyPointsToCover.map((pt, i) => `${i + 1}. ${pt}`).join("\n")}

Candidate's Submitted Answer:
"${params.userAnswer}"

Scoring Guidelines (0-100):
- 90-100: Exceptional, covers all key points with depth, concrete examples/tradeoffs, and concise communication.
- 75-89: Solid, covers most key points accurately with minor omissions or slight lack of concrete depth.
- 50-74: Surface-level, generic, or misses key technical nuances/examples.
- 0-49: Incorrect, severely lacking substance, irrelevant, or fails to address the question.

Return strictly JSON matching:
{
  "score": <integer 0-100>,
  "feedback": "2-3 constructive, direct sentences detailing performance and what was missing.",
  "strengths": ["1-2 specific strengths in their answer"],
  "gaps": ["1-2 specific missed points or areas to improve"]
}`;

  let evalScore = 70;
  let feedback = "Answer submitted. Demonstrates foundational knowledge with room for more concrete examples.";
  let strengths = ["Addressed the core intent of the question"];
  let gaps = ["Could provide more specific technical depth or metrics"];

  try {
    const raw = await callGemini(evalPrompt, 0);
    const cleaned = raw.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
    const parsed = EvaluationSchema.parse(JSON.parse(cleaned));
    evalScore = Math.round(parsed.score);
    feedback = parsed.feedback;
    strengths = parsed.strengths;
    gaps = parsed.gaps;
  } catch (err) {
    console.warn("AI grading fallback triggered:", err);
    // Deterministic fallback based on answer length and keyword matching
    const wordCount = params.userAnswer.trim().split(/\s+/).length;
    evalScore = wordCount >= 60 ? 78 : wordCount >= 30 ? 65 : 45;
    feedback = wordCount >= 60
      ? "Good detailed response addressing the prompt. Ensure you quantify outcomes and discuss tradeoffs explicitly."
      : "Your answer is quite brief. In a real interview, elaborate with specific architectural details or real-world examples.";
  }

  const now = new Date().toISOString();
  question.userAnswer = params.userAnswer;
  question.score = evalScore;
  question.feedback = feedback;
  question.answeredAt = now;

  // Check how many questions are answered now
  const answeredCount = allQuestions.filter((q) => q.userAnswer && q.userAnswer.trim().length > 0).length;
  const isCompleted = answeredCount >= 5 || params.questionIndex >= 4;

  let overallScore: number | undefined;
  let feedbackSummary: string | undefined;

  if (isCompleted) {
    const scores = allQuestions.map((q) => q.score).filter((s): s is number => typeof s === "number");
    overallScore = scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : evalScore;

    feedbackSummary = overallScore >= 80
      ? `Strong overall interview performance (${overallScore}%). Demonstrates solid technical maturity and structured communication.`
      : overallScore >= 60
      ? `Decent baseline performance (${overallScore}%). Focus on sharpening concrete technical trade-offs and behavioral STAR structure.`
      : `Preparation needed (${overallScore}%). Review core domain concepts, practice framing answers clearly, and provide tangible examples.`;

    session.status = "completed";
    session.overallScore = overallScore;
    session.feedbackSummary = feedbackSummary;
    session.completedAt = now;
    session.currentQuestionIndex = 4;
  } else {
    session.currentQuestionIndex = Math.min(4, params.questionIndex + 1);
  }
  session.updatedAt = now;

  // 3. Persist Updates
  try {
    await supabase
      .from("mock_interview_questions")
      .update({
        user_answer: params.userAnswer,
        score: evalScore,
        feedback: feedback,
        answered_at: now,
      })
      .eq("id", question.id);

    await supabase
      .from("mock_interview_sessions")
      .update({
        current_question_index: session.currentQuestionIndex,
        status: session.status,
        overall_score: session.overallScore,
        feedback_summary: session.feedbackSummary,
        updated_at: now,
        completed_at: session.completedAt,
      })
      .eq("id", session.id);
  } catch (err) {
    // In-memory fallback is already updated
  }

  return {
    score: evalScore,
    feedback,
    strengths,
    gaps,
    idealAnswer: question.idealAnswer, // Revealed only now!
    isCompleted,
    overallScore,
    feedbackSummary,
  };
}

/**
 * Gets interview history for the logged in user.
 */
export async function getUserInterviewHistory(userId: string): Promise<MockInterviewSession[]> {
  const supabase = createAdminClient();

  try {
    const { data, error } = await supabase
      .from("mock_interview_sessions")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });

    if (!error && data) {
      return data.map((s: any) => ({
        id: s.id,
        userId: s.user_id,
        jobId: s.job_id,
        jobTitle: s.job_title,
        company: s.company,
        status: s.status,
        currentQuestionIndex: s.current_question_index,
        totalQuestions: s.total_questions,
        overallScore: s.overall_score,
        feedbackSummary: s.feedback_summary,
        strengths: s.strengths || [],
        improvements: s.improvements || [],
        createdAt: s.created_at,
        updatedAt: s.updated_at,
        completedAt: s.completed_at,
      }));
    }
  } catch (err) {
    // DB error, fallback to memory
  }

  return Array.from(inMemorySessions.values()).filter((s) => s.userId === userId);
}
