import React from "react";
import { Link } from "react-router-dom";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Eye,
  HeartPulse,
  Info,
  Loader2,
  LocateFixed,
  MapPin,
  Phone,
  Pill,
  ShieldAlert,
  Stethoscope,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  RegionHelplinesData,
  buildNearbyDoctorUrl,
} from "@/lib/regionHelplines";

export interface VisualAssessmentResult {
  is_valid_health_image: boolean;
  detected_category:
    | "wound_or_burn"
    | "skin_condition"
    | "swelling_or_injury"
    | "eye_or_oral"
    | "medicine_strip"
    | "other"
    | string;
  title: string;
  urgency_level: "emergency" | "urgent_doctor" | "routine_care";
  urgency_label: string;
  visual_findings: string[];
  possible_causes: string[];
  immediate_first_aid: string[];
  what_not_to_do: string[];
  red_flags: string[];
  patient_risk_alert?: string;
  recommended_specialty: string;
  concise_summary: string;
  clinical_limitation_note?: string;
  vision_engine?: string;
}

interface VisualAssessmentCardProps {
  assessment: VisualAssessmentResult;
  regionData?: RegionHelplinesData | null;
  isUpdatingLocation?: boolean;
  onRequestPreciseLocation?: () => void;
}

export function VisualAssessmentCard({
  assessment,
  regionData,
  isUpdatingLocation = false,
  onRequestPreciseLocation,
}: VisualAssessmentCardProps) {
  // If user uploaded a medicine strip inside Chat, guide them cleanly to the dedicated Strip Scanner page
  if (assessment.detected_category === "medicine_strip") {
    return (
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-3">
        <div className="flex items-start gap-2.5">
          <div className="h-9 w-9 rounded-lg bg-emerald-100 dark:bg-emerald-900/60 flex items-center justify-center flex-shrink-0">
            <Pill className="h-5 w-5 text-emerald-700 dark:text-emerald-300" />
          </div>
          <div className="min-w-0 space-y-1">
            <h3 className="text-sm font-bold text-gray-900 dark:text-white">
              This looks like a medicine strip
            </h3>
            <p className="text-xs text-gray-700 dark:text-gray-300 leading-relaxed">
              Use our dedicated Strip Scanner page to inspect active salts, check Family Locker allergies, and compare cheaper Jan Aushadhi &amp; generic alternatives side-by-side.
            </p>
          </div>
        </div>
        <Link
          to="/scanner"
          className="min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold px-4 py-2.5 transition-colors whitespace-nowrap"
        >
          <span>Open Dedicated Strip Scanner</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    );
  }

  const isEmergency = assessment.urgency_level === "emergency";
  const isUrgent = assessment.urgency_level === "urgent_doctor";

  const doctorUrl = buildNearbyDoctorUrl(
    regionData,
    `${assessment.title} ${assessment.concise_summary}`,
    assessment.recommended_specialty
  );

  const relevantHelplines = (regionData?.helplines || []).filter((h) =>
    isEmergency ? h.category === "emergency" || h.category === "telehealth" : h.category === "telehealth" || h.category === "emergency"
  );

  const urgencySurface = isEmergency
    ? "border-red-300 dark:border-red-800 bg-red-50/80 dark:bg-red-950/40 text-red-950 dark:text-red-100"
    : isUrgent
    ? "border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/35 text-amber-950 dark:text-amber-100"
    : "border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-100";

  const UrgencyIcon = isEmergency
    ? AlertOctagon
    : isUrgent
    ? AlertTriangle
    : HeartPulse;

  return (
    <div className="space-y-3.5">
      {/* Urgency Header */}
      <div className={cn("rounded-xl border p-3.5 space-y-2", urgencySurface)}>
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <UrgencyIcon
              className={cn(
                "h-5 w-5 flex-shrink-0 mt-0.5",
                isEmergency
                  ? "text-red-600 dark:text-red-400"
                  : isUrgent
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-emerald-600 dark:text-emerald-400"
              )}
            />
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider opacity-85">
                {assessment.urgency_label}
              </div>
              <h3 className="text-sm sm:text-base font-bold leading-snug break-words">
                {assessment.title}
              </h3>
            </div>
          </div>
          {assessment.vision_engine && (
            <span className="hidden sm:inline text-[10px] opacity-70 whitespace-nowrap shrink-0 mt-0.5">
              {assessment.vision_engine}
            </span>
          )}
        </div>

        {assessment.concise_summary && (
          <p className="text-xs sm:text-[13px] leading-relaxed opacity-95">
            {assessment.concise_summary}
          </p>
        )}
      </div>

      {/* Patient-Specific High-Risk Alert (e.g. Diabetes + Foot Burn/Wound or Allergy) */}
      {assessment.patient_risk_alert && (
        <div className="rounded-xl border border-red-300 dark:border-red-700 bg-red-100/80 dark:bg-red-950/60 p-3 flex items-start gap-2.5 text-xs text-red-950 dark:text-red-100">
          <ShieldAlert className="h-4 w-4 text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            <span className="font-bold">Patient Risk Alert: </span>
            {assessment.patient_risk_alert}
          </div>
        </div>
      )}

      {/* Visual Findings & Non-Diagnostic Possibilities */}
      {(assessment.visual_findings.length > 0 || assessment.possible_causes.length > 0) && (
        <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-800/60 p-3.5 space-y-3">
          {assessment.visual_findings.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-900 dark:text-white">
                <Eye className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                <span>What I Observe Visually</span>
              </div>
              <ul className="space-y-1 text-xs text-gray-700 dark:text-gray-300">
                {assessment.visual_findings.map((finding, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="text-blue-500 mt-0.5">•</span>
                    <span>{finding}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {assessment.possible_causes.length > 0 && (
            <div className="pt-2 border-t border-gray-200/80 dark:border-gray-700/80 space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                Possible Causes (Requires In-Person Exam)
              </div>
              <p className="text-xs text-gray-700 dark:text-gray-300 leading-relaxed">
                {assessment.possible_causes.join(" · ")}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Actionable Immediate First Aid vs. What NOT to Do */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {assessment.immediate_first_aid.length > 0 && (
          <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/20 p-3 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Immediate Safe First Aid</span>
            </div>
            <ul className="space-y-1.5 text-xs text-gray-800 dark:text-gray-200">
              {assessment.immediate_first_aid.map((step, idx) => (
                <li key={idx} className="flex items-start gap-1.5 leading-relaxed">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {idx + 1}.
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {assessment.what_not_to_do.length > 0 && (
          <div className="rounded-xl border border-red-200/80 dark:border-red-800/70 bg-red-50/40 dark:bg-red-950/20 p-3 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-red-900 dark:text-red-200">
              <Ban className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
              <span>What NOT to Do</span>
            </div>
            <ul className="space-y-1.5 text-xs text-gray-800 dark:text-gray-200">
              {assessment.what_not_to_do.map((item, idx) => (
                <li key={idx} className="flex items-start gap-1.5 leading-relaxed">
                  <span className="text-red-500 font-bold">×</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Red Flags Requiring Immediate ER */}
      {assessment.red_flags.length > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/20 p-3 space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            <span>Go to Emergency Room Immediately If You Notice</span>
          </div>
          <ul className="space-y-1 text-xs text-gray-800 dark:text-gray-200">
            {assessment.red_flags.map((flag, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="text-amber-600 dark:text-amber-400">•</span>
                <span>{flag}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Regional Emergency & Consultation Helplines + Direct One-Click Doctor Redirect */}
      <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/80 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="text-xs font-semibold text-gray-900 dark:text-white">
            Immediate Care &amp; Helplines
            {regionData?.region_label ? (
              <span className="font-normal text-gray-500 dark:text-gray-400">
                {" "}· {regionData.region_label}
              </span>
            ) : null}
          </div>
          {onRequestPreciseLocation && (
            <button
              type="button"
              onClick={onRequestPreciseLocation}
              disabled={isUpdatingLocation}
              className="min-h-[34px] inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60 whitespace-nowrap"
            >
              {isUpdatingLocation ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LocateFixed className="h-3.5 w-3.5" />
              )}
              <span>Refine Location</span>
            </button>
          )}
        </div>

        {/* One-Click Direct Specialist / ER Nearby Redirect */}
        <a
          href={doctorUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            "min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs sm:text-sm font-semibold transition-colors",
            isEmergency
              ? "bg-red-600 hover:bg-red-700 text-white"
              : "bg-blue-600 hover:bg-blue-700 text-white"
          )}
        >
          <Stethoscope className="h-4 w-4 flex-shrink-0" />
          <span>
            {isEmergency
              ? "Find Nearest Emergency / Wound Care Now"
              : "Consult a Real Doctor Nearby"}
          </span>
          <MapPin className="h-4 w-4 flex-shrink-0 opacity-85" />
        </a>

        {relevantHelplines.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
            {relevantHelplines.slice(0, 4).map((hl, idx) =>
              hl.tel_href ? (
                <a
                  key={`${hl.number}-${idx}`}
                  href={hl.tel_href}
                  className="min-h-[42px] flex items-center justify-between gap-2 rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-1.5 text-xs hover:bg-gray-50 dark:hover:bg-gray-700/70 transition-colors"
                >
                  <span className="truncate text-gray-700 dark:text-gray-200 font-medium">
                    {hl.name}
                  </span>
                  <span className="inline-flex items-center gap-1 font-bold text-blue-700 dark:text-blue-300 tabular-nums whitespace-nowrap shrink-0">
                    <Phone className="h-3 w-3" />
                    {hl.number}
                  </span>
                </a>
              ) : null
            )}
          </div>
        )}
      </div>

      {/* Honest Clinical Vision Limitation Note */}
      {assessment.clinical_limitation_note && (
        <div className="flex items-start gap-2 text-[11px] text-gray-500 dark:text-gray-400 leading-relaxed px-0.5">
          <Info className="h-3.5 w-3.5 flex-shrink-0 mt-0.5 text-gray-400" />
          <span>{assessment.clinical_limitation_note}</span>
        </div>
      )}
    </div>
  );
}
