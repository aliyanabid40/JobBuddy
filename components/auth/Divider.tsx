import React from "react";

interface DividerProps {
  children: React.ReactNode;
}

export function Divider({ children }: DividerProps) {
  return (
    <div className="relative w-full py-2">
      <div className="absolute inset-0 flex items-center">
        <span className="w-full border-t border-border" />
      </div>
      <div className="relative flex justify-center text-[12px]">
        <span className="bg-input-bg px-4 text-muted-foreground font-medium">
          {children}
        </span>
      </div>
    </div>
  );
}
