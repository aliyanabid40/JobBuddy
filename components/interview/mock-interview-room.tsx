"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Clock,
  Sparkles,
  ChevronRight,
  ChevronDown,
  RotateCcw,
  Award,
  AlertCircle,
  HelpCircle,
  ArrowLeft,
  Briefcase,
  History,
  Send,
  Loader2,
  Lock,
  MessageSquare,
  ClipboardCheck,
} from "lucide-react";
import { InterviewChatCoach } from "./interview-chat-coach";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import type {
  MockInterviewSession,
  SanitizedInterviewQuestion,
  AnswerEvaluationResult,
  InterviewCategory,
} from "@/lib/interview/types";

interface MockInterviewRoomProps {
  initialSession?: MockInterviewSession | null;
  jobId?: string | null;
  jobTitle?: string | null;
  company?: string | null;
}

const CATEGORY_LABELS: Record<InterviewCategory, { label: string; color: string }> = {
  technical: { label: "Technical Deep-Dive", color: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800" },
  behavioral: { label: "Behavioral (STAR)", color: "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800" },
  situational: { label: "Situational / Incident", color: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800" },
  role_fit: { label: "Role & Company Fit", color: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800" },
};

export function MockInterviewRoom({
  initialSession,
  jobId,
  jobTitle: propJobTitle,
  company: propCompany,
}: MockInterviewRoomProps) {
  const router = useRouter();

  // Session state
  const [mode, setMode] = useState<"chat" | "test">(initialSession ? "test" : "chat");
  const [session, setSession] = useState<MockInterviewSession | null>(initialSession ?? null);
  const [activeQuestionIdx, setActiveQuestionIdx] = useState<number>(0);
  const [userAnswer, setUserAnswer] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isStarting, setIsStarting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Active evaluation for current question
  const [currentEval, setCurrentEval] = useState<AnswerEvaluationResult | null>(null);
  const [showIdealAnswer, setShowIdealAnswer] = useState<boolean>(false);

  // Custom setup inputs (if starting fresh without job)
  const [customJobTitle, setCustomJobTitle] = useState<string>(propJobTitle || "Full Stack Engineer");
  const [customCompany, setCustomCompany] = useState<string>(propCompany || "Linear");

  // History tab
  const [showHistory, setShowHistory] = useState<boolean>(false);
  const [historyList, setHistoryList] = useState<MockInterviewSession[]>([]);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);

  // Timer simulation
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [isTimerRunning, setIsTimerRunning] = useState<boolean>(false);

  // Initialize or resume question index
  useEffect(() => {
    if (session) {
      if (session.status === "completed") {
        setActiveQuestionIdx(session.totalQuestions - 1);
      } else {
        setActiveQuestionIdx(session.currentQuestionIndex || 0);
      }
      setIsTimerRunning(session.status !== "completed");
    }
  }, [session]);

  // Elapsed timer tick
  useEffect(() => {
    let interval: any;
    if (isTimerRunning) {
      interval = setInterval(() => {
        setElapsedSeconds((s) => s + 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [isTimerRunning]);

  const formatTimer = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const handleStartSession = async () => {
    setIsStarting(true);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/interview/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: jobId || undefined,
          jobTitle: customJobTitle,
          company: customCompany,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to start interview");
      }

      setSession(data.session);
      setActiveQuestionIdx(data.session.currentQuestionIndex || 0);
      setUserAnswer("");
      setCurrentEval(null);
      setElapsedSeconds(0);
      setIsTimerRunning(true);
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to start session");
    } finally {
      setIsStarting(false);
    }
  };

  const handleSubmitAnswer = async () => {
    if (!session || !userAnswer.trim()) return;

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const res = await fetch(`/api/interview/${session.id}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questionIndex: activeQuestionIdx,
          userAnswer: userAnswer.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to evaluate answer");
      }

      setCurrentEval(data.evaluation);
      setShowIdealAnswer(true);

      // Update question in session state
      if (session.questions) {
        const updatedQuestions = [...session.questions];
        updatedQuestions[activeQuestionIdx] = {
          ...updatedQuestions[activeQuestionIdx],
          userAnswer: userAnswer.trim(),
          score: data.evaluation.score,
          feedback: data.evaluation.feedback,
          idealAnswer: data.evaluation.idealAnswer,
          isAnswered: true,
        };

        setSession({
          ...session,
          status: data.evaluation.isCompleted ? "completed" : session.status,
          overallScore: data.evaluation.overallScore ?? session.overallScore,
          feedbackSummary: data.evaluation.feedbackSummary ?? session.feedbackSummary,
          questions: updatedQuestions,
        });

        if (data.evaluation.isCompleted) {
          setIsTimerRunning(false);
        }
      }
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to submit answer");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleNextQuestion = () => {
    if (!session?.questions) return;
    const nextIdx = activeQuestionIdx + 1;
    if (nextIdx < session.questions.length) {
      setActiveQuestionIdx(nextIdx);
      const nextQ = session.questions[nextIdx];
      setUserAnswer(nextQ.userAnswer || "");
      setCurrentEval(
        nextQ.isAnswered && nextQ.score !== null && nextQ.score !== undefined
          ? {
              score: nextQ.score,
              feedback: nextQ.feedback || "",
              strengths: [],
              gaps: [],
              idealAnswer: nextQ.idealAnswer || "",
              isCompleted: session.status === "completed",
            }
          : null
      );
      setShowIdealAnswer(Boolean(nextQ.isAnswered));
    }
  };

  const loadHistory = async () => {
    setShowHistory(true);
    setLoadingHistory(true);
    try {
      const res = await fetch("/api/interview/history");
      const data = await res.json();
      if (res.ok) {
        setHistoryList(data.history || []);
      }
    } catch {
      // Ignored
    } finally {
      setLoadingHistory(false);
    }
  };

  // If viewing history modal / tab
  if (showHistory) {
    return (
      <div className="max-w-4xl mx-auto p-6 space-y-6">
        <div className="flex items-center justify-between pb-4 border-b">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => setShowHistory(false)}>
              <ArrowLeft className="w-5 h-5" />
            </Button>
            <div>
              <h2 className="text-xl font-bold text-neutral-900 dark:text-neutral-100">Past Interview Sessions</h2>
              <p className="text-sm text-neutral-500">Review your past evaluations and feedback summaries</p>
            </div>
          </div>
          <Button variant="outline" onClick={() => setShowHistory(false)}>
            Back to Interview
          </Button>
        </div>

        {loadingHistory ? (
          <div className="flex items-center justify-center py-16 text-neutral-500 gap-2">
            <Loader2 className="w-5 h-5 animate-spin" /> Loading past sessions...
          </div>
        ) : historyList.length === 0 ? (
          <div className="text-center py-16 text-neutral-500 space-y-2">
            <History className="w-10 h-10 mx-auto text-neutral-400 stroke-1" />
            <p className="font-medium">No past interview sessions found.</p>
            <p className="text-sm text-neutral-400">Complete a mock interview to see your scores and feedback history here.</p>
          </div>
        ) : (
          <div className="grid gap-4">
            {historyList.map((hist) => (
              <Card key={hist.id} className="p-4 flex items-center justify-between hover:border-lime-400 transition-colors">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-neutral-900 dark:text-neutral-100">{hist.jobTitle}</span>
                    <span className="text-xs text-neutral-400">at</span>
                    <span className="text-sm font-medium text-neutral-600 dark:text-neutral-300">{hist.company}</span>
                    <Badge variant={hist.status === "completed" ? "default" : "secondary"} className="text-xs">
                      {hist.status === "completed" ? "Completed" : "In Progress"}
                    </Badge>
                  </div>
                  <p className="text-xs text-neutral-400">
                    {new Date(hist.createdAt).toLocaleDateString()} • {hist.totalQuestions} Questions
                  </p>
                  {hist.feedbackSummary && (
                    <p className="text-xs text-neutral-600 dark:text-neutral-300 line-clamp-1 italic">
                      "{hist.feedbackSummary}"
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-4">
                  {hist.overallScore !== null && hist.overallScore !== undefined ? (
                    <div className="text-right">
                      <div className="text-xl font-bold text-lime-600 dark:text-lime-400">{hist.overallScore}%</div>
                      <div className="text-[10px] text-neutral-400 uppercase tracking-wider">Score</div>
                    </div>
                  ) : (
                    <span className="text-xs text-neutral-400">Ongoing</span>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      setShowHistory(false);
                      const res = await fetch(`/api/interview/${hist.id}`);
                      const data = await res.json();
                      if (data.session) {
                        setSession(data.session);
                        setActiveQuestionIdx(data.session.currentQuestionIndex || 0);
                      }
                    }}
                  >
                    View
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    );
  }

  // 1. Setup / Welcome State (if no active test session)
  if (!session) {
    return (
      <div className="max-w-3xl mx-auto p-6 space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/dashboard/applications"
            className="inline-flex items-center gap-2 text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Application Status
          </Link>
          <Button variant="ghost" size="sm" onClick={loadHistory} className="gap-2 text-neutral-600">
            <History className="w-4 h-4" /> Past Test Scores
          </Button>
        </div>

        {/* 2-Mode Switcher: AI Interview Prep (Chatbot) vs Strict Mock Test (Practice Exam) */}
        <div className="grid grid-cols-2 gap-2 p-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-900 border">
          <button
            type="button"
            onClick={() => setMode("chat")}
            className={`flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              mode === "chat"
                ? "bg-white dark:bg-neutral-800 text-neutral-950 dark:text-neutral-100 shadow-sm border border-lime-400/60"
                : "text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
            }`}
          >
            <MessageSquare className="w-4 h-4 text-lime-600 dark:text-lime-400" />
            <span>Interview Prep (AI Chatbot)</span>
          </button>
          <button
            type="button"
            onClick={() => setMode("test")}
            className={`flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              mode === "test"
                ? "bg-white dark:bg-neutral-800 text-neutral-950 dark:text-neutral-100 shadow-sm border border-lime-400/60"
                : "text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
            }`}
          >
            <ClipboardCheck className="w-4 h-4 text-lime-600 dark:text-lime-400" />
            <span>Mock Test Practice (Graded)</span>
          </button>
        </div>

        {mode === "chat" ? (
          <InterviewChatCoach
            defaultJobTitle={propJobTitle || customJobTitle}
            defaultCompany={propCompany || customCompany}
          />
        ) : (
        <Card className="border-lime-200 bg-white/70 dark:bg-neutral-900/70 backdrop-blur shadow-sm">
          <CardHeader className="text-center pb-4">
            <div className="w-14 h-14 bg-lime-100 dark:bg-lime-950/60 text-lime-700 dark:text-lime-400 rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-inner">
              <Sparkles className="w-7 h-7" />
            </div>
            <CardTitle className="text-2xl font-bold tracking-tight">AI Mock Interview Room</CardTitle>
            <CardDescription className="max-w-md mx-auto text-neutral-500 text-sm">
              Strict, zero-temperature AI grading tailored to your resume, job description, and match score gaps.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">Target Role / Title</label>
                <input
                  type="text"
                  value={customJobTitle}
                  onChange={(e) => setCustomJobTitle(e.target.value)}
                  placeholder="e.g. Senior Frontend Engineer"
                  className="w-full px-3 py-2 text-sm border rounded-lg bg-neutral-50 dark:bg-neutral-950 focus:outline-none focus:ring-2 focus:ring-lime-500"
                />
              </div>

              <div className="space-y-2">
                <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">Target Company</label>
                <input
                  type="text"
                  value={customCompany}
                  onChange={(e) => setCustomCompany(e.target.value)}
                  placeholder="e.g. Linear, Vercel, Supabase"
                  className="w-full px-3 py-2 text-sm border rounded-lg bg-neutral-50 dark:bg-neutral-950 focus:outline-none focus:ring-2 focus:ring-lime-500"
                />
              </div>
            </div>

            <div className="bg-neutral-50 dark:bg-neutral-800/40 border rounded-xl p-4 space-y-3">
              <div className="text-xs font-semibold text-neutral-600 dark:text-neutral-400 uppercase tracking-wider">
                Interview Structure (5 Questions)
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="p-2 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/40">
                  <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 uppercase block">2 Questions</span>
                  <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Technical Depth</span>
                </div>
                <div className="p-2 rounded-lg bg-purple-50/70 dark:bg-purple-950/30 border border-purple-100 dark:border-purple-900/40">
                  <span className="text-[10px] font-bold text-purple-600 dark:text-purple-400 uppercase block">1 Question</span>
                  <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Behavioral (STAR)</span>
                </div>
                <div className="p-2 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-100 dark:border-amber-900/40">
                  <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase block">1 Question</span>
                  <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Incident / Crisis</span>
                </div>
                <div className="p-2 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/40">
                  <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase block">1 Question</span>
                  <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Role & Mission Fit</span>
                </div>
              </div>
            </div>

            {errorMessage && (
              <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg text-sm flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            <Button
              onClick={handleStartSession}
              disabled={isStarting}
              className="w-full bg-lime-500 hover:bg-lime-600 text-neutral-950 font-semibold py-6 text-base shadow-sm"
            >
              {isStarting ? (
                <>
                  <Loader2 className="w-5 h-5 mr-2 animate-spin" /> Tailoring Questions with Gemini...
                </>
              ) : (
                <>
                  <Sparkles className="w-5 h-5 mr-2" /> Start 5-Question Mock Interview
                </>
              )}
            </Button>
          </CardContent>
        </Card>
        )}
      </div>
    );
  }

  // 2. Active Session View
  const questions = session.questions || [];
  const currentQ: SanitizedInterviewQuestion | undefined = questions[activeQuestionIdx];
  const isSessionFinished = session.status === "completed";

  // Score badge color helper
  const getScoreColor = (score: number) => {
    if (score >= 80) return "text-emerald-700 bg-emerald-50 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300";
    if (score >= 60) return "text-amber-700 bg-amber-50 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300";
    return "text-red-700 bg-red-50 border-red-200 dark:bg-red-950/40 dark:text-red-300";
  };

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-6">
      {/* Session Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b">
        <div className="flex items-center gap-3">
          <Link
            href="/dashboard/applications"
            className="p-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500 transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg sm:text-xl font-bold text-neutral-900 dark:text-neutral-100">{session.jobTitle}</h1>
              <span className="text-xs text-neutral-400">at</span>
              <span className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">{session.company}</span>
            </div>
            <p className="text-xs text-neutral-500">
              {isSessionFinished ? "Session Completed" : "Strict Mock Interview Simulation"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isTimerRunning && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs font-mono text-neutral-600 dark:text-neutral-300">
              <Clock className="w-3.5 h-3.5 text-neutral-500" />
              <span>{formatTimer(elapsedSeconds)}</span>
            </div>
          )}

          <Button variant="outline" size="sm" onClick={loadHistory} className="gap-1.5 text-xs">
            <History className="w-3.5 h-3.5" /> History
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (confirm("Are you sure you want to exit or start a fresh session?")) {
                setSession(null);
              }
            }}
            className="gap-1 text-xs text-neutral-500"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Exit
          </Button>
        </div>
      </div>

      {/* Question Stepper Indicator */}
      <div className="grid grid-cols-5 gap-2">
        {questions.map((q, idx) => {
          const isActive = idx === activeQuestionIdx;
          const isAnswered = q.isAnswered;
          return (
            <button
              key={q.id || idx}
              type="button"
              onClick={() => {
                setActiveQuestionIdx(idx);
                setUserAnswer(q.userAnswer || "");
                if (q.isAnswered && q.score !== null && q.score !== undefined) {
                  setCurrentEval({
                    score: q.score,
                    feedback: q.feedback || "",
                    strengths: [],
                    gaps: [],
                    idealAnswer: q.idealAnswer || "",
                    isCompleted: session.status === "completed",
                  });
                  setShowIdealAnswer(true);
                } else {
                  setCurrentEval(null);
                  setShowIdealAnswer(false);
                }
              }}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                isActive
                  ? "border-lime-500 bg-lime-50/50 dark:bg-lime-950/20 ring-2 ring-lime-500/20"
                  : isAnswered
                  ? "border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-900/50"
                  : "border-neutral-100 dark:border-neutral-800 opacity-60 hover:opacity-100"
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">Q{idx + 1}</span>
                {isAnswered ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                ) : (
                  <span className="w-2 h-2 rounded-full bg-neutral-300 dark:bg-neutral-700" />
                )}
              </div>
              <div className="text-xs font-semibold truncate capitalize">
                {q.category.replace("_", " ")}
              </div>
              {q.score !== null && q.score !== undefined && (
                <div className="text-[11px] font-bold text-lime-600 dark:text-lime-400 mt-0.5">
                  {q.score}/100
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Overall Scorecard Banner (When Completed) */}
      {isSessionFinished && session.overallScore !== null && session.overallScore !== undefined && (
        <Card className="border-lime-300 bg-gradient-to-br from-lime-50/80 to-emerald-50/30 dark:from-lime-950/30 dark:to-emerald-950/10 p-6 shadow-sm">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-2xl bg-lime-500 text-neutral-950 font-black text-2xl flex items-center justify-center shadow-md">
                {session.overallScore}%
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-lg text-neutral-900 dark:text-neutral-100">Interview Evaluation Summary</h3>
                  <Badge variant="outline" className="border-lime-400 text-lime-800 dark:text-lime-300 bg-lime-100/50">
                    Strict Gemini Zero-Temp
                  </Badge>
                </div>
                <p className="text-sm text-neutral-600 dark:text-neutral-300 max-w-xl">
                  {session.feedbackSummary || "All 5 questions completed. Review each question's evaluation below."}
                </p>
              </div>
            </div>

            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => router.push("/dashboard/applications")}
                className="text-xs"
              >
                Return to Tracker
              </Button>
              <Button
                onClick={() => setSession(null)}
                className="bg-lime-500 hover:bg-lime-600 text-neutral-950 text-xs font-semibold"
              >
                Practice Another
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Active Question Card */}
      {currentQ && (
        <Card className="border-neutral-200 dark:border-neutral-800 shadow-sm">
          <CardHeader className="space-y-2 pb-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Badge
                  variant="outline"
                  className={`text-xs px-2.5 py-0.5 font-medium border ${
                    CATEGORY_LABELS[currentQ.category]?.color || ""
                  }`}
                >
                  {CATEGORY_LABELS[currentQ.category]?.label || currentQ.category}
                </Badge>
                <span className="text-xs text-neutral-400">
                  Question {activeQuestionIdx + 1} of {session.totalQuestions}
                </span>
              </div>

              {currentQ.isAnswered && currentQ.score !== null && currentQ.score !== undefined && (
                <Badge
                  variant="outline"
                  className={`font-bold text-xs px-2.5 py-0.5 border ${getScoreColor(currentQ.score)}`}
                >
                  Score: {currentQ.score}/100
                </Badge>
              )}
            </div>

            <h2 className="text-lg sm:text-xl font-bold text-neutral-900 dark:text-neutral-100 leading-snug">
              {currentQ.question}
            </h2>
          </CardHeader>

          <CardContent className="space-y-4">
            {/* Candidate Answer Textarea */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-neutral-600 dark:text-neutral-400">
                  Your Answer:
                </label>
                <span className="text-[11px] text-neutral-400 font-mono">
                  {userAnswer.trim().split(/\s+/).filter(Boolean).length} words
                </span>
              </div>

              <Textarea
                rows={6}
                value={userAnswer}
                onChange={(e) => setUserAnswer(e.target.value)}
                disabled={Boolean(currentQ.isAnswered && !currentEval)}
                placeholder="Type your structured answer here. Be specific about technologies, concrete examples, architectural choices, and measurable results..."
                className="w-full text-sm leading-relaxed p-3.5 rounded-xl border bg-white dark:bg-neutral-900 focus:ring-2 focus:ring-lime-500 font-sans"
              />
            </div>

            {errorMessage && (
              <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-between pt-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={activeQuestionIdx === 0}
                onClick={() => {
                  if (activeQuestionIdx > 0) {
                    const prevIdx = activeQuestionIdx - 1;
                    setActiveQuestionIdx(prevIdx);
                    const prevQ = questions[prevIdx];
                    setUserAnswer(prevQ.userAnswer || "");
                  }
                }}
                className="text-xs text-neutral-500"
              >
                Previous Question
              </Button>

              <div className="flex items-center gap-2">
                {!currentQ.isAnswered && (
                  <Button
                    onClick={handleSubmitAnswer}
                    disabled={isSubmitting || userAnswer.trim().length < 5}
                    className="bg-lime-500 hover:bg-lime-600 text-neutral-950 font-semibold text-xs px-4 py-2 gap-1.5 shadow-sm"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Evaluating Answer...
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" /> Submit Answer for AI Grading
                      </>
                    )}
                  </Button>
                )}

                {activeQuestionIdx < session.totalQuestions - 1 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleNextQuestion}
                    className="text-xs gap-1"
                  >
                    Next Question <ChevronRight className="w-3.5 h-3.5" />
                  </Button>
                )}
              </div>
            </div>

            {/* AI Evaluation Box (Revealed after submission) */}
            {(currentEval || (currentQ.isAnswered && currentQ.feedback)) && (
              <div className="mt-6 border-t pt-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-lime-600 dark:text-lime-400" />
                    <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                      Strict AI Evaluation Feedback
                    </h3>
                  </div>

                  <span
                    className={`text-xs font-bold px-2 py-0.5 rounded-full border ${getScoreColor(
                      currentEval?.score ?? currentQ.score ?? 70
                    )}`}
                  >
                    Score: {currentEval?.score ?? currentQ.score}/100
                  </span>
                </div>

                <div className="p-4 rounded-xl bg-neutral-50 dark:bg-neutral-900/60 border text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed">
                  {currentEval?.feedback ?? currentQ.feedback}
                </div>

                {/* Strengths & Gaps (if returned by eval) */}
                {currentEval?.strengths && currentEval.strengths.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/40">
                      <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 block mb-1">
                        Key Strengths:
                      </span>
                      <ul className="text-xs text-neutral-600 dark:text-neutral-300 space-y-1 list-disc list-inside">
                        {currentEval.strengths.map((str, i) => (
                          <li key={i}>{str}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="p-3 rounded-lg bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40">
                      <span className="text-xs font-bold text-amber-800 dark:text-amber-300 block mb-1">
                        Areas to Improve:
                      </span>
                      <ul className="text-xs text-neutral-600 dark:text-neutral-300 space-y-1 list-disc list-inside">
                        {currentEval.gaps.map((gap, i) => (
                          <li key={i}>{gap}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}

                {/* Expandable Ideal Model Answer */}
                <div className="border rounded-xl overflow-hidden bg-white dark:bg-neutral-950">
                  <button
                    type="button"
                    onClick={() => setShowIdealAnswer(!showIdealAnswer)}
                    className="w-full px-4 py-3 bg-neutral-50 dark:bg-neutral-900 flex items-center justify-between text-left hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                  >
                    <div className="flex items-center gap-2">
                      <Lock className="w-3.5 h-3.5 text-lime-600 dark:text-lime-400" />
                      <span className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                        View Ideal Model Answer & Key Points
                      </span>
                    </div>
                    {showIdealAnswer ? (
                      <ChevronDown className="w-4 h-4 text-neutral-500" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-neutral-500" />
                    )}
                  </button>

                  {showIdealAnswer && (
                    <div className="p-4 space-y-3 border-t">
                      <div className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed italic bg-lime-50/40 dark:bg-lime-950/20 p-3 rounded-lg border border-lime-200/50">
                        "{currentEval?.idealAnswer || currentQ.idealAnswer}"
                      </div>

                      {currentQ.keyPointsToCover && currentQ.keyPointsToCover.length > 0 && (
                        <div className="space-y-1">
                          <span className="text-xs font-semibold text-neutral-500 block">
                            Key Points Covered by Top Candidates:
                          </span>
                          <ul className="text-xs text-neutral-600 dark:text-neutral-400 space-y-1 list-disc list-inside">
                            {currentQ.keyPointsToCover.map((pt, i) => (
                              <li key={i}>{pt}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
