/**
 * @file app/dashboard/interview/page.tsx
 * Page for Feature 5: AI Mock Interview Room.
 */

import { connection } from "next/server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { MockInterviewRoom } from "@/components/interview/mock-interview-room";

export const metadata = {
  title: "Mock Interview | JobBuddy",
  description: "Strict, AI-graded mock interview room tailored to your target job listing.",
};

interface InterviewPageProps {
  searchParams: Promise<{
    jobId?: string;
    jobTitle?: string;
    company?: string;
  }>;
}

export default async function InterviewPage({ searchParams }: InterviewPageProps) {
  await connection();
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const resolvedParams = await searchParams;

  return (
    <MockInterviewRoom
      jobId={resolvedParams.jobId || null}
      jobTitle={resolvedParams.jobTitle || null}
      company={resolvedParams.company || null}
    />
  );
}
