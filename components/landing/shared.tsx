import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Consistent horizontal rhythm for every landing section. */
export function Container({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("mx-auto w-full max-w-6xl px-5 sm:px-6 lg:px-8", className)}>
      {children}
    </div>
  );
}

/**
 * Wraps a below-the-fold section in the CSS scroll-reveal animation.
 * Server component — the animation is pure CSS (scroll-driven), so nothing
 * hydrates and unsupported browsers just render the content as-is.
 */
export function Reveal({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={cn("landing-reveal", className)}>{children}</div>;
}

interface SectionProps {
  id?: string;
  className?: string;
  children: ReactNode;
}

/**
 * A landing section with the shared vertical rhythm. `scroll-mt` keeps the
 * sticky navbar from covering the heading when an anchor link jumps here.
 */
export function Section({ id, className, children }: SectionProps) {
  return (
    <section id={id} className={cn("scroll-mt-20 py-20 sm:py-24", className)}>
      <Container>{children}</Container>
    </section>
  );
}

interface SectionHeadingProps {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  align?: "center" | "left";
  className?: string;
}

export function SectionHeading({
  eyebrow,
  title,
  description,
  align = "center",
  className,
}: SectionHeadingProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3",
        align === "center" ? "mx-auto max-w-2xl text-center items-center" : "items-start",
        className,
      )}
    >
      {eyebrow ? (
        <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-accent-text">
          <span aria-hidden="true" className="h-px w-6 bg-accent" />
          {eyebrow}
        </span>
      ) : null}
      <h2 className="text-balance font-display text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
        {title}
      </h2>
      {description ? (
        <p className="text-pretty text-base leading-relaxed text-muted-foreground">
          {description}
        </p>
      ) : null}
    </div>
  );
}
