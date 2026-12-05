import type { Metadata } from "next";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { SiteNav } from "@/components/landing/site-nav";
import { Hero } from "@/components/landing/hero";
import { Platforms } from "@/components/landing/platforms";
import { Features } from "@/components/landing/features";
import { HowItWorks } from "@/components/landing/how-it-works";
import { TrustSafety } from "@/components/landing/trust-safety";
import { SocialProof } from "@/components/landing/social-proof";
import { Pricing } from "@/components/landing/pricing";
import { Faq } from "@/components/landing/faq";
import { FinalCta } from "@/components/landing/final-cta";
import { Footer } from "@/components/landing/footer";

// The page reads the session to swap the primary CTA for signed-in visitors.
// That is request-time data, so allow a blocking render instead of instant
// prerender validation.
export const instant = false;

export const metadata: Metadata = {
  title: "Job Agent — AI Job Application Agent",
  description:
    "Job Agent is an AI agent that finds jobs from your resume and fills and submits applications on Greenhouse, Lever, Workable and Wellfound — while you stay in control.",
  openGraph: {
    title: "Job Agent — AI Job Application Agent",
    description:
      "An AI agent that finds jobs from your resume and fills and submits applications for you, while you stay in control.",
    type: "website",
    siteName: "Job Agent",
  },
};

export default async function Home() {
  await connection();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isSignedIn = Boolean(user);

  return (
    <>
      <SiteNav isSignedIn={isSignedIn} />
      <main id="top">
        <Hero isSignedIn={isSignedIn} />
        <Platforms />
        <Features />
        <HowItWorks />
        <TrustSafety />
        {/* Renders nothing until we have real, verifiable social proof. */}
        <SocialProof />
        <Pricing isSignedIn={isSignedIn} />
        <Faq />
        <FinalCta isSignedIn={isSignedIn} />
      </main>
      <Footer />
    </>
  );
}
