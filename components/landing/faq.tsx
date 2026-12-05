"use client";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Section, SectionHeading } from "@/components/landing/shared";

const FAQS = [
  {
    q: "Is it safe to use?",
    a: "Yes. Your resume and profile stay in your own account, and we never store your logins or passwords for the job platforms. Sensitive questions like visa status or criminal background are always left for you to answer.",
  },
  {
    q: "Which platforms does the agent apply on?",
    a: "It works with Greenhouse, Lever, Workable and Wellfound. The agent opens the real job page on each of these and fills the form directly, so there is no third-party integration to trust.",
  },
  {
    q: "What happens if some of my info is missing?",
    a: "The agent only asks you for the required details it genuinely cannot find in your profile. A short prompt shows up in your dashboard and the run waits until you answer — it never invents personal data.",
  },
  {
    q: "What if a CAPTCHA appears?",
    a: "The agent tries to solve it first. If it can't, the run pauses and you can take over the live browser session to finish it yourself, then let the agent continue.",
  },
  {
    q: "Can I watch the agent while it works?",
    a: "Always. Every application runs in a real browser session you can open and watch in real time, and you can replay any finished run step by step.",
  },
  {
    q: "What do credits mean?",
    a: "A credit equals one AI application. Your plan gives you a set number of free applies every day, and a credit is only spent when an application is actually submitted. If a run fails, the credit is refunded.",
  },
  {
    q: "Can I still apply manually?",
    a: "Of course. You can browse jobs, save them, and apply yourself at any time. The AI agent is there to save you time, not to take over your job search.",
  },
] as const;

export function Faq() {
  return (
    <Section id="faq" className="border-t border-border bg-muted/30">
      <SectionHeading
        eyebrow="FAQ"
        title="Questions, answered"
        description="Everything you might want to know before handing the busywork to the agent."
      />

      <div className="mx-auto mt-12 max-w-3xl">
        <Accordion className="bg-card">
          {FAQS.map((item) => (
            <AccordionItem key={item.q} value={item.q}>
              <AccordionTrigger className="text-[15px] font-semibold text-foreground hover:no-underline">
                {item.q}
              </AccordionTrigger>
              <AccordionContent className="text-[14px] leading-relaxed text-muted-foreground">
                {item.a}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </Section>
  );
}
