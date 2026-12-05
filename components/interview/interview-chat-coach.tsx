"use client";

import React, { useState, useRef, useEffect } from "react";
import {
  Send,
  Sparkles,
  Bot,
  User,
  Lightbulb,
  RotateCcw,
  Mic,
  MicOff,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  isHint?: boolean;
}

interface InterviewChatCoachProps {
  defaultJobTitle?: string | null;
  defaultCompany?: string | null;
}

export function InterviewChatCoach({
  defaultJobTitle,
  defaultCompany,
}: InterviewChatCoachProps) {
  const [jobTitle, setJobTitle] = useState(defaultJobTitle || "Full Stack Engineer");
  const [company, setCompany] = useState(defaultCompany || "Tech Company");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  const sendToCoach = async (
    nextMessages: ChatMessage[],
    mode: "interview" | "hint" = "interview"
  ) => {
    setIsLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/interview/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextMessages.map((m) => ({ role: m.role, content: m.content })),
          jobTitle,
          company,
          mode,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to get response");
      }

      const aiMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: data.reply,
        isHint: mode === "hint",
      };
      setMessages([...nextMessages, aiMsg]);
    } catch (err: any) {
      setError(err?.message || "Something went wrong");
    } finally {
      setIsLoading(false);
    }
  };

  const handleStartChat = async () => {
    setStarted(true);
    setMessages([]);
    await sendToCoach([], "interview");
  };

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || isLoading) return;

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: trimmed,
    };
    const next = [...messages, userMsg];
    setMessages(next);
    setInput("");
    await sendToCoach(next, "interview");
  };

  const handleRequestHint = async () => {
    if (isLoading || messages.length === 0) return;
    await sendToCoach(messages, "hint");
  };

  const toggleVoiceInput = () => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError("Voice input is not supported in this browser. Please use Chrome or Edge.");
      return;
    }

    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript || "";
      if (transcript) {
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);

    recognitionRef.current = recognition;
    setIsListening(true);
    recognition.start();
  };

  if (!started) {
    return (
      <Card className="border-lime-200 bg-white/80 dark:bg-neutral-900/70 p-6 space-y-6 shadow-sm">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-lime-100 dark:bg-lime-950/60 text-lime-700 dark:text-lime-400 flex items-center justify-center mx-auto">
            <Bot className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold text-neutral-900 dark:text-neutral-100">
            Conversational AI Interview Prep
          </h2>
          <p className="text-sm text-neutral-500 max-w-md mx-auto">
            Practice a live back-and-forth interview with an AI Hiring Manager. Get real follow-up questions, coach hints, and optional voice input.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
              Target Role
            </label>
            <input
              type="text"
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              placeholder="e.g. Senior Frontend Engineer"
              className="w-full px-3 py-2 text-sm border rounded-lg bg-neutral-50 dark:bg-neutral-950 focus:outline-none focus:ring-2 focus:ring-lime-500"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
              Company
            </label>
            <input
              type="text"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="e.g. Linear, Vercel"
              className="w-full px-3 py-2 text-sm border rounded-lg bg-neutral-50 dark:bg-neutral-950 focus:outline-none focus:ring-2 focus:ring-lime-500"
            />
          </div>
        </div>

        <Button
          onClick={handleStartChat}
          className="w-full bg-lime-500 hover:bg-lime-600 text-neutral-950 font-semibold py-5 text-sm shadow-xs"
        >
          <Sparkles className="w-4 h-4 mr-2" />
          Start Live Interview Chat
        </Button>
      </Card>
    );
  }

  return (
    <Card className="border-neutral-200 dark:border-neutral-800 flex flex-col h-[620px] overflow-hidden shadow-sm">
      {/* Chat Header */}
      <div className="px-4 py-3 border-b bg-neutral-50/70 dark:bg-neutral-900/70 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-lime-500/20 text-lime-700 dark:text-lime-400 flex items-center justify-center">
            <Bot className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
              AI Interviewer — {jobTitle}
            </div>
            <div className="text-[11px] text-neutral-500">
              {company} • Live Conversational Prep
            </div>
          </div>
        </div>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setStarted(false);
            setMessages([]);
            setError(null);
          }}
          className="text-xs text-neutral-500 gap-1"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Reset
        </Button>
      </div>

      {/* Chat Thread */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-white dark:bg-neutral-950">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex items-start gap-2.5 ${
              msg.role === "user" ? "flex-row-reverse" : ""
            }`}
          >
            <div
              className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                msg.role === "user"
                  ? "bg-lime-500 text-neutral-950"
                  : msg.isHint
                  ? "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300"
                  : "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
              }`}
            >
              {msg.role === "user" ? (
                <User className="w-3.5 h-3.5" />
              ) : msg.isHint ? (
                <Lightbulb className="w-3.5 h-3.5" />
              ) : (
                <Bot className="w-3.5 h-3.5" />
              )}
            </div>

            <div
              className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                msg.role === "user"
                  ? "bg-lime-500/15 border border-lime-500/30 text-neutral-900 dark:text-neutral-100"
                  : msg.isHint
                  ? "bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-neutral-800 dark:text-neutral-200"
                  : "bg-neutral-100 dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200"
              }`}
            >
              {msg.isHint && (
                <Badge
                  variant="outline"
                  className="mb-1.5 text-[10px] border-amber-300 text-amber-700 dark:text-amber-300"
                >
                  Coach Hint
                </Badge>
              )}
              <div>{msg.content}</div>
            </div>
          </div>
        ))}

        {isLoading && (
          <div className="flex items-center gap-2 text-xs text-neutral-500">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-lime-600" />
            <span>AI Interviewer is thinking...</span>
          </div>
        )}

        {error && (
          <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 text-xs text-red-600">
            {error}
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Input Area */}
      <div className="p-3 border-t bg-neutral-50/50 dark:bg-neutral-900/50 space-y-2">
        <div className="flex items-center justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRequestHint}
            disabled={isLoading || messages.length === 0}
            className="text-xs h-7 gap-1 border-amber-300/70 text-amber-700 hover:bg-amber-50 dark:text-amber-300"
          >
            <Lightbulb className="w-3 h-3" /> Ask Coach for Hint
          </Button>
          <span className="text-[11px] text-neutral-400">
            Press Enter to send • Shift+Enter for new line
          </span>
        </div>

        <div className="flex items-end gap-2">
          <Button
            type="button"
            variant={isListening ? "destructive" : "outline"}
            size="icon"
            onClick={toggleVoiceInput}
            title={isListening ? "Stop voice input" : "Speak answer (Voice-to-Text)"}
            className="shrink-0 h-10 w-10"
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </Button>

          <Textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Type or speak your answer..."
            className="flex-1 resize-none text-sm bg-white dark:bg-neutral-950"
          />

          <Button
            type="button"
            onClick={handleSend}
            disabled={isLoading || !input.trim()}
            className="bg-lime-500 hover:bg-lime-600 text-neutral-950 font-semibold h-10 px-4 shrink-0"
          >
            <Send className="w-4 h-4" />
          </Button>
        </div>
      </div>
    </Card>
  );
}
