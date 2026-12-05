import { HugeiconsIcon } from "@hugeicons/react";

interface DashboardPlaceholderProps {
  title: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  icon?: any;
}

export function DashboardPlaceholder({ title, icon }: DashboardPlaceholderProps) {
  return (
    <div className="flex min-h-[460px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card p-8 text-center shadow-sm md:p-12 transition-colors">
      {icon && (
        <div className="mb-5 flex size-14 items-center justify-center rounded-2xl border border-accent-border bg-accent-soft text-accent-text">
          <HugeiconsIcon icon={icon} className="size-7" strokeWidth={2} />
        </div>
      )}
      <h2 className="text-2xl font-bold tracking-tight text-foreground mb-3">
        {title}
      </h2>
      <div className="max-w-md rounded-xl border border-border bg-muted p-4">
        <p className="text-sm font-medium leading-relaxed text-muted-foreground">
          Main Content Area - Keep blank for now. Pages will render here later based on navigation.
        </p>
      </div>
      <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-border bg-muted px-3 py-1 text-xs text-muted-foreground">
        <span className="size-1.5 rounded-full bg-accent" />
        <span>Chapter 3 — Dashboard Shell Active</span>
      </div>
    </div>
  );
}
