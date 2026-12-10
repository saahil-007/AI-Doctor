import React from "react";

interface HighlightedMedicalTextProps {
  text: string;
  medicines?: string[];
  isStreaming?: boolean;
}

const SECTION_HEADINGS = new Set([
  "general treatment",
  "medical treatment",
  "precautions",
  "reasons",
  "when to see doctor",
  "acknowledgement and conclusion",
  "सामान्य उपचार",
  "चिकित्सा उपचार",
  "सावधानियां",
  "कारण",
  "डॉक्टर को कब दिखाएं",
  "स्वीकृति और निष्कर्ष",
  "वैद्यकीय उपचार",
  "खबरदारी",
  "डॉक्टरांना कधी भेटावे",
  "ओळख आणि निष्कर्ष",
]);

function isSectionHeading(line: string): boolean {
  const normalized = line.trim().replace(/:$/, "").toLowerCase();
  return SECTION_HEADINGS.has(normalized);
}

function renderHighlightedLine(
  line: string,
  lineKey: number,
  sortedMedicines: string[]
): React.ReactNode {
  if (!sortedMedicines.length) {
    return line;
  }

  const lowerLine = line.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;

  while (cursor < line.length) {
    let earliestIdx = -1;
    let matchedLen = 0;

    for (const med of sortedMedicines) {
      const idx = lowerLine.indexOf(med.toLowerCase(), cursor);
      if (idx !== -1 && (earliestIdx === -1 || idx < earliestIdx)) {
        earliestIdx = idx;
        matchedLen = med.length;
      }
    }

    if (earliestIdx === -1) {
      parts.push(line.slice(cursor));
      break;
    }

    if (earliestIdx > cursor) {
      parts.push(line.slice(cursor, earliestIdx));
    }

    const matchedText = line.slice(earliestIdx, earliestIdx + matchedLen);
    parts.push(
      <strong
        key={`${lineKey}-${earliestIdx}`}
        className="inline-block rounded-md bg-emerald-100 dark:bg-emerald-900/50 text-emerald-900 dark:text-emerald-200 px-1.5 py-0.5 font-bold mx-0.5"
      >
        {matchedText}
      </strong>
    );

    cursor = earliestIdx + matchedLen;
  }

  return parts.length > 0 ? parts : line;
}

export function HighlightedMedicalText({
  text,
  medicines = [],
  isStreaming = false,
}: HighlightedMedicalTextProps) {
  const lines = text.split("\n");
  // Sort longest-first so full names like "Augmentin 625 Duo Tablet" match before shorter substrings
  const sortedMedicines = [...new Set(medicines.map((m) => m.trim()).filter(Boolean))].sort(
    (a, b) => b.length - a.length
  );

  return (
    <div className="space-y-1.5 text-sm leading-relaxed break-words">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1.5" />;
        }

        if (isSectionHeading(trimmed)) {
          return (
            <div
              key={idx}
              className="pt-2 first:pt-0 font-semibold text-blue-700 dark:text-blue-300"
            >
              {trimmed}
            </div>
          );
        }

        return (
          <div key={idx}>
            {renderHighlightedLine(line, idx, sortedMedicines)}
            {isStreaming && idx === lines.length - 1 && (
              <span className="inline-block w-1.5 h-4 ml-1 align-middle bg-blue-500 animate-pulse rounded-sm" />
            )}
          </div>
        );
      })}
    </div>
  );
}
