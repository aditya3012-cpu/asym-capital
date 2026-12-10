"use client";
import { Notice } from "@/components/ui";

export function RiskWarnings({ items }: { items: { tone: "warn" | "down" | "accent"; text: string }[] }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-1.5" aria-live="polite">
      {items.map((w, i) => <Notice key={i} tone={w.tone}>{w.text}</Notice>)}
    </div>
  );
}
