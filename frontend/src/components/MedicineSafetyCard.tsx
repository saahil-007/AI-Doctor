import React from "react";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

export interface MedicineSafetyItem {
  name: string;
  composition: string;
  manufacturer?: string;
  price?: number | null;
  status: "safe" | "caution";
  badge: string;
  reason?: string;
}

interface MedicineSafetyCardProps {
  items: MedicineSafetyItem[];
}

export function MedicineSafetyCard({ items }: MedicineSafetyCardProps) {
  if (!items || items.length === 0) return null;

  const hasCaution = items.some((i) => i.status === "caution");

  return (
    <div className="mt-3 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50/90 dark:bg-gray-800/70 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-800 dark:text-gray-100">
          {hasCaution ? (
            <AlertTriangle className="h-4 w-4 text-amber-500 flex-shrink-0" />
          ) : (
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
          )}
          <span>Drug-Condition Conflict Radar</span>
        </div>
        <span
          className={cn(
            "text-[11px] font-semibold px-2 py-0.5 rounded-full",
            hasCaution
              ? "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200"
              : "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200"
          )}
        >
          {hasCaution ? "Review Warnings" : "All Checked Safe"}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {items.map((item, idx) => {
          const isSafe = item.status === "safe";
          return (
            <div
              key={`${item.name}-${idx}`}
              className={cn(
                "rounded-lg border p-2.5 text-xs space-y-1",
                isSafe
                  ? "border-emerald-200 dark:border-emerald-800/70 bg-white dark:bg-gray-900/70"
                  : "border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30"
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold text-gray-900 dark:text-white break-words">
                  {item.name}
                </span>
                {item.price ? (
                  <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 flex-shrink-0">
                    ₹{item.price}
                  </span>
                ) : null}
              </div>
              <div className="text-[11px] text-gray-500 dark:text-gray-400 break-words">
                {item.composition}
              </div>
              <div className="pt-0.5">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold",
                    isSafe
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200"
                      : "bg-amber-200/80 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100"
                  )}
                >
                  {isSafe ? (
                    <ShieldCheck className="h-3 w-3 flex-shrink-0" />
                  ) : (
                    <AlertTriangle className="h-3 w-3 flex-shrink-0" />
                  )}
                  <span>{item.badge}</span>
                </span>
              </div>
              {!isSafe && item.reason && (
                <p className="text-[11px] text-amber-900 dark:text-amber-200 leading-snug pt-0.5">
                  {item.reason}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
