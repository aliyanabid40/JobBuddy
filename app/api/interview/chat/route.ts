/**
 * @file app/api/interview/chat/route.ts
 * POST: Conversational AI Interview Preparation Chatbot (with follow-up questions & coach hints).
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  createGeminiClient,
  getGeminiApiKeys,
  getGeminiCandidateModels,
} from "@/lib/ai/gemini";

const ChatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(6000),
});

const ChatRequestSchema = z.object({
  messages: z.array(ChatMessageSchema).max(40),
  jobTitle: z.string().optional().default("Full Stack Engineer"),
  company: z.string().optional().default("Tech Company"),
  mode: z.enum(["interview", "hint"]).optional().default("interview"),
});

async function callGeminiChat(prompt: string): Promise<string> {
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
          config: { temperature: 0.5 },
        });
        const text = (response.text ?? "").trim();
        if (text) return text;
      } catch (err) {
        lastError = err;
        continue;
      }
    }
  }

  throw lastError || new Error("Failed to get response from Gemini");
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = ChatRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Invalid chat payload" }, { status: 400 });
    }

    const { messages, jobTitle, company, mode } = parsed.data;

    // Fetch candidate skills & summary for personalized interview conversation
    let skillsList = "";
    let summaryText = "";
    try {
      const admin = createAdminClient();
      const [profRes, skillsRes] = await Promise.all([
        admin.from("profiles").select("summary").eq("id", user.id).maybeSingle(),
        admin.from("skills").select("name").eq("user_id", user.id).limit(15),
      ]);
      summaryText = profRes.data?.summary || "";
      skillsList = (skillsRes.data || []).map((s: any) => s.name).filter(Boolean).join(", ");
    } catch {
      // Optional context
    }

    const transcript =
      messages.length > 0
        ? messages.map((m) => `${m.role === "user" ? "Candidate" : "Interviewer"}: ${m.content}`).join("\n\n")
        : "(No messages yet — start the interview)";

    const systemContext = `You are a friendly, realistic, senior Hiring Manager & Interview Coach conducting a live conversational interview prep session for the role of "${jobTitle}" at "${company}".
Candidate background:
- Skills: ${skillsList || "Software Engineering"}
- Summary: ${summaryText.slice(0, 500) || "Experienced candidate"}`;

    let prompt = "";
    if (mode === "hint") {
      prompt = `${systemContext}

Conversation so far:
${transcript}

The candidate clicked "Get Coach Hint".
Provide a concise, actionable coaching tip (2-4 bullet points) on how to structure a standout answer to the last question asked (e.g., STAR method structure, technical trade-offs, or metrics to mention). Do NOT move to a new question yet — encourage them to try answering it.`;
    } else if (messages.length === 0) {
      prompt = `${systemContext}

Start the mock interview prep session:
1. Briefly welcome the candidate for the "${jobTitle}" interview at "${company}".
2. Ask ONE engaging, realistic opening question (tailored to their background and the role).
Keep it conversational, natural, and concise (under 100 words).`;
    } else {
      prompt = `${systemContext}

Conversation so far:
${transcript}

Respond as the live interviewer:
1. Give 1-2 concise sentences of natural feedback on the candidate's last answer (mentioning what was strong and one detail they could sharpen if needed).
2. Ask ONE relevant follow-up question digging deeper into their answer OR smoothly transition to the next interview topic (technical depth, system design, behavioral STAR, or role-fit).
Keep it conversational, realistic, and concise (under 130 words).`;
    }

    const reply = await callGeminiChat(prompt);

    return NextResponse.json({
      ok: true,
      reply,
    });
  } catch (err: any) {
    console.error("[api/interview/chat POST] error:", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to generate interview chat reply" },
      { status: 500 }
    );
  }
}
