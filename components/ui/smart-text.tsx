import type { CSSProperties } from "react";

export interface SmartTextProps {
  text: string;
  lines: 1 | 2;
  className?: string;
}

export function SmartText({ text, lines, className = "" }: SmartTextProps) {
  const clampStyle: CSSProperties = {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: lines,
    overflow: "hidden",
    overflowWrap: "anywhere",
  };

  return (
    <span
      className={`min-w-0 max-w-full ${className}`}
      style={clampStyle}
      title={text}
      aria-label={text}
      tabIndex={0}
    >
      {text}
    </span>
  );
}
