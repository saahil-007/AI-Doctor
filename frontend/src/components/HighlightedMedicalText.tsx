import React from "react";
import { ExternalLink, MapPin, PhoneCall, Stethoscope } from "lucide-react";
import {
  RegionHelplinesData,
  buildNearbyDoctorUrl,
} from "@/lib/regionHelplines";

interface HighlightedMedicalTextProps {
  text: string;
  medicines?: string[];
  isStreaming?: boolean;
  regionData?: RegionHelplinesData | null;
  symptomContext?: string;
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

const DOCTOR_ADVICE_REGEX =
  /(consult (?:a|your|an)?\s*(?:real\s*)?(?:doctor|physician|healthcare|medical)|see a doctor|visit (?:a|the nearest)\s*(?:doctor|clinic|hospital)|seek (?:immediate\s*)?medical (?:attention|care|help)|डॉक्टर (?:को|से|ना)|वैद्यकीय सल्ला)/i;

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
  regionData,
  symptomContext,
}: HighlightedMedicalTextProps) {
  const lines = text.split("\n");
  // Sort longest-first so full names like "Augmentin 625 Duo Tablet" match before shorter substrings
  const sortedMedicines = [...new Set(medicines.map((m) => m.trim()).filter(Boolean))].sort(
    (a, b) => b.length - a.length
  );

  const advisesSeeingDoctor = !isStreaming && DOCTOR_ADVICE_REGEX.test(text);
  const doctorUrl = buildNearbyDoctorUrl(regionData, symptomContext || text.slice(0, 300));
  const quickHelplines = (regionData?.helplines || []).slice(0, 3);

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

      {/* Direct one-click redirect whenever AI advises consulting a doctor */}
      {advisesSeeingDoctor && (
        <div className="pt-2.5 mt-2 border-t border-gray-200/80 dark:border-gray-600/60 flex flex-wrap items-center gap-2">
          <a
            href={doctorUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[40px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-xs font-semibold px-3.5 py-2 shadow-sm transition-all"
          >
            <Stethoscope className="h-3.5 w-3.5 flex-shrink-0" />
            <span>Consult a Real Doctor Nearby</span>
            <MapPin className="h-3.5 w-3.5 flex-shrink-0 opacity-85" />
          </a>

          {quickHelplines.map((h, hIdx) =>
            h.tel_href ? (
              <a
                key={`${h.number}-${hIdx}`}
                href={h.tel_href}
                title={`${h.name} (${h.hours}) — ${h.description}`}
                className="min-h-[38px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-800 dark:text-rose-200 text-xs font-semibold px-3 py-1.5 transition-colors"
              >
                <PhoneCall className="h-3 w-3 flex-shrink-0" />
                <span>
                  {h.number} ({h.category === "emergency" ? "Emergency" : h.category === "mental_health" ? "Mental Health" : "Health Line"})
                </span>
              </a>
            ) : h.url ? (
              <a
                key={`${h.name}-${hIdx}`}
                href={h.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[38px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 text-xs font-semibold px-3 py-1.5 transition-colors"
              >
                <span>{h.name}</span>
                <ExternalLink className="h-3 w-3 flex-shrink-0" />
              </a>
            ) : null
          )}
        </div>
      )}
    </div>
  );
}
