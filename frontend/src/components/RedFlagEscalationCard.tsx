import React, { useEffect, useState } from "react";
import {
  AlertOctagon,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  LocateFixed,
  MapPin,
  PhoneCall,
  Printer,
  Share2,
  Stethoscope,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PatientDetailsData } from "./PatientDetailsForm";
import {
  DEFAULT_HELPLINES_FALLBACK,
  RegionHelplinesData,
  buildNearbyDoctorUrl,
} from "@/lib/regionHelplines";

interface RedFlagEscalationCardProps {
  messageId: string;
  originalSymptom?: string;
  patientDetails?: Partial<PatientDetailsData>;
  medicines?: string[];
  regionData?: RegionHelplinesData | null;
  isUpdatingLocation?: boolean;
  onRequestPreciseLocation?: () => void;
}

const TIMER_STORAGE_KEY = "ai_doctor_escalation_timers_v1";
const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;

interface TimerRecord {
  startedAt: number;
  expiresAt: number;
  status: "active" | "resolved" | "worsened";
}

function loadTimer(messageId: string): TimerRecord | null {
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    return map?.[messageId] || null;
  } catch {
    return null;
  }
}

function saveTimer(messageId: string, record: TimerRecord) {
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[messageId] = record;
    localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

function formatRemaining(ms: number): string {
  if (ms <= 0) return "Check-in due now";
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m remaining`;
}

const HANDOFF_LABELS = {
  en: {
    title: "Doctor Handoff Summary",
    subtitle: "Show this card at the clinic",
    complaint: "Chief Complaint",
    patient: "Patient",
    duration: "Duration",
    allergies: "Allergies",
    chronic: "Chronic Conditions",
    severity: "Severity / Notes",
    meds: "OTC / Discussed Meds",
    none: "None reported",
  },
  hi: {
    title: "डॉक्टर हैंडऑफ सारांश",
    subtitle: "क्लिनिक में यह कार्ड दिखाएं",
    complaint: "मुख्य समस्या",
    patient: "रोगी",
    duration: "अवधि",
    allergies: "एलर्जी",
    chronic: "पुरानी बीमारियां",
    severity: "गंभीरता / विवरण",
    meds: "सुझाई गई दवाएं",
    none: "कोई नहीं",
  },
  mr: {
    title: "डॉक्टर हँडऑफ सारांश",
    subtitle: "क्लिनिकमध्ये हे कार्ड दाखवा",
    complaint: "मुख्य तक्रार",
    patient: "रुग्ण",
    duration: "कालावधी",
    allergies: "अ‍ॅलर्जी",
    chronic: "जुनाट आजार",
    severity: "तीव्रता / तपशील",
    meds: "चर्चा केलेली औषधे",
    none: "काहीही नाही",
  },
};

export function RedFlagEscalationCard({
  messageId,
  originalSymptom = "",
  patientDetails,
  medicines = [],
  regionData,
  isUpdatingLocation = false,
  onRequestPreciseLocation,
}: RedFlagEscalationCardProps) {
  const [timer, setTimer] = useState<TimerRecord | null>(() =>
    loadTimer(messageId)
  );
  const [now, setNow] = useState(Date.now());
  const [showHandoff, setShowHandoff] = useState(false);
  const [handoffLang, setHandoffLang] = useState<"en" | "hi" | "mr">("en");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!timer || timer.status !== "active") return;
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, [timer]);

  const effectiveRegion = regionData || DEFAULT_HELPLINES_FALLBACK;
  const doctorUrl = buildNearbyDoctorUrl(effectiveRegion, originalSymptom);
  const helplines = effectiveRegion.helplines || DEFAULT_HELPLINES_FALLBACK.helplines;

  const startTimer = () => {
    const startedAt = Date.now();
    const record: TimerRecord = {
      startedAt,
      expiresAt: startedAt + FORTY_EIGHT_HOURS_MS,
      status: "active",
    };
    saveTimer(messageId, record);
    setTimer(record);
    setNow(startedAt);

    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
  };

  const updateStatus = (status: "resolved" | "worsened") => {
    const base = timer || {
      startedAt: Date.now(),
      expiresAt: Date.now() + FORTY_EIGHT_HOURS_MS,
      status,
    };
    const updated = { ...base, status };
    saveTimer(messageId, updated);
    setTimer(updated);
  };

  const labels = HANDOFF_LABELS[handoffLang];
  const ageGender = [
    patientDetails?.age ? `${patientDetails.age}y` : "",
    patientDetails?.gender || "",
  ]
    .filter(Boolean)
    .join(" · ");

  const buildPlainSummary = () => {
    return [
      `${labels.title}`,
      `${labels.patient}: ${ageGender || labels.none}`,
      `${labels.complaint}: ${originalSymptom || labels.none}`,
      `${labels.duration}: ${patientDetails?.symptoms_duration || labels.none}`,
      `${labels.allergies}: ${patientDetails?.allergies || labels.none}`,
      `${labels.chronic}: ${patientDetails?.chronic_diseases || labels.none}`,
      `${labels.severity}: ${patientDetails?.symptom_specifications || labels.none}`,
      `${labels.meds}: ${medicines.length ? medicines.join(", ") : labels.none}`,
    ].join("\n");
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(buildPlainSummary());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  const handleShare = async () => {
    const text = buildPlainSummary();
    if (typeof navigator !== "undefined" && "share" in navigator) {
      try {
        await navigator.share({ title: labels.title, text });
        return;
      } catch {
        // User cancelled or share unavailable — fall through to copy
      }
    }
    await handleCopy();
  };

  const remainingMs = timer ? timer.expiresAt - now : 0;

  return (
    <div className="mt-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-800 dark:text-rose-200">
          <Clock className="h-4 w-4 text-rose-600 dark:text-rose-400 flex-shrink-0" />
          <span>Care Follow-Up, Local Helplines &amp; Doctor Handoff</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <a
            href={doctorUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <Stethoscope className="h-3.5 w-3.5" />
            <span>Consult a Real Doctor Nearby</span>
            <MapPin className="h-3 w-3 opacity-85" />
          </a>

          <button
            type="button"
            onClick={() => setShowHandoff(true)}
            className="min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg bg-white dark:bg-gray-800 border border-rose-200 dark:border-rose-800 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-100/60 dark:hover:bg-rose-900/40 whitespace-nowrap"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Doctor Handoff Card</span>
          </button>
        </div>
      </div>

      {/* Live Region-Specific Consultation & Emergency Helplines */}
      <div className="rounded-lg bg-white/90 dark:bg-gray-900/60 border border-rose-200/80 dark:border-rose-900/60 p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-700 dark:text-gray-200">
            <PhoneCall className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
            <span>
              Helplines for {effectiveRegion.region_label}
              {effectiveRegion.live_verified ? " · Live Verified" : ""}
            </span>
          </div>
          {onRequestPreciseLocation && (
            <button
              type="button"
              disabled={isUpdatingLocation}
              onClick={onRequestPreciseLocation}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60"
            >
              <LocateFixed className="h-3 w-3" />
              <span>{isUpdatingLocation ? "Locating..." : "Use Precise Location"}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {helplines.slice(0, 5).map((h, idx) =>
            h.tel_href ? (
              <a
                key={`${h.number}-${idx}`}
                href={h.tel_href}
                title={`${h.name} (${h.hours}) — ${h.description}`}
                className={cn(
                  "min-h-[38px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors",
                  h.category === "emergency"
                    ? "bg-red-600 hover:bg-red-700 text-white"
                    : "bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-100 border border-gray-200 dark:border-gray-700"
                )}
              >
                <PhoneCall className="h-3 w-3 flex-shrink-0" />
                <span>{h.number}</span>
                <span className="font-normal opacity-85 truncate max-w-[140px]">
                  {h.name.replace(/\s*\(.*?\)/g, "")}
                </span>
              </a>
            ) : h.url ? (
              <a
                key={`${h.name}-${idx}`}
                href={h.url}
                target="_blank"
                rel="noopener noreferrer"
                title={h.description}
                className="min-h-[38px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors"
              >
                <span>{h.name}</span>
                <ExternalLink className="h-3 w-3 flex-shrink-0" />
              </a>
            ) : null
          )}
        </div>
      </div>

      {/* Timer Controls */}
      {!timer && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={startTimer}
            className="min-h-[42px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold px-3.5 py-2"
          >
            <Clock className="h-3.5 w-3.5" />
            <span>Start 48h Symptom Check-In</span>
          </button>
          <span className="text-[11px] text-gray-600 dark:text-gray-300">
            Get reminded to re-evaluate if symptoms don&apos;t improve in 48 hours.
          </span>
        </div>
      )}

      {timer && timer.status === "active" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white dark:bg-gray-900/70 border border-rose-200 dark:border-rose-800 px-3 py-2">
          <div className="text-xs font-semibold text-rose-700 dark:text-rose-300 tabular-nums">
            ⏱ {formatRemaining(remainingMs)}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => updateStatus("resolved")}
              className="min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200"
            >
              I&apos;m Better
            </button>
            <button
              type="button"
              onClick={() => updateStatus("worsened")}
              className="min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white"
            >
              Symptoms Worsened
            </button>
          </div>
        </div>
      )}

      {timer?.status === "resolved" && (
        <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
          <span>Marked as improving. Keep hydrating and resting!</span>
        </div>
      )}

      {timer?.status === "worsened" && (
        <div className="rounded-lg bg-red-100 dark:bg-red-950/60 border border-red-300 dark:border-red-800 p-3 space-y-2 text-xs text-red-900 dark:text-red-200">
          <div className="flex items-center gap-1.5 font-bold">
            <AlertOctagon className="h-4 w-4 flex-shrink-0" />
            <span>Please Seek Medical Care Promptly</span>
          </div>
          <p className="text-[11px] leading-relaxed">
            If experiencing high fever, chest pain, breathing difficulty, or persistent vomiting, visit the nearest clinic or call your local emergency helpline immediately.
          </p>
          <div className="flex flex-wrap gap-2 pt-0.5">
            {helplines
              .filter((h) => h.tel_href && h.category === "emergency")
              .slice(0, 2)
              .map((h, idx) => (
                <a
                  key={`emerg-${idx}`}
                  href={h.tel_href}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-red-600 text-white px-3 py-1.5 text-xs font-semibold"
                >
                  <PhoneCall className="h-3.5 w-3.5" /> Call {h.number} ({h.name.split(" ")[0]})
                </a>
              ))}
            <a
              href={doctorUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-blue-600 text-white px-3 py-1.5 text-xs font-semibold"
            >
              <MapPin className="h-3.5 w-3.5" /> Nearest Doctor / Clinic
            </a>
            <button
              type="button"
              onClick={() => setShowHandoff(true)}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-white dark:bg-gray-900 border border-red-300 dark:border-red-700 px-3 py-1.5 text-xs font-semibold text-red-800 dark:text-red-200"
            >
              Open Doctor Handoff Card
            </button>
          </div>
        </div>
      )}

      {/* Doctor Handoff Summary Modal */}
      {showHandoff && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowHandoff(false);
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-gray-900 border-t sm:border border-gray-200 dark:border-gray-700 shadow-2xl overflow-hidden">
            <div className="w-10 h-1.5 rounded-full bg-gray-300 dark:bg-gray-700 mx-auto mt-2.5 sm:hidden flex-shrink-0" />
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700">
              <div>
                <h3 className="text-base font-bold text-gray-900 dark:text-white">
                  {labels.title}
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {labels.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHandoff(false)}
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
                aria-label="Close summary"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-4 pb-safe space-y-3 overflow-y-auto">
              {/* Language Switcher */}
              <div className="flex gap-2">
                {(["en", "hi", "mr"] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setHandoffLang(lang)}
                    className={cn(
                      "min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-medium border",
                      handoffLang === lang
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-600"
                    )}
                  >
                    {lang === "en" ? "English" : lang === "hi" ? "हिंदी" : "मराठी"}
                  </button>
                ))}
              </div>

              <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 p-3.5 space-y-2 text-xs sm:text-sm">
                <div>
                  <span className="font-semibold text-gray-500 dark:text-gray-400">
                    {labels.patient}:{" "}
                  </span>
                  <span className="font-medium text-gray-900 dark:text-white">
                    {ageGender || labels.none}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-gray-500 dark:text-gray-400">
                    {labels.complaint}:{" "}
                  </span>
                  <span className="font-medium text-gray-900 dark:text-white">
                    {originalSymptom || labels.none}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-gray-500 dark:text-gray-400">
                    {labels.duration}:{" "}
                  </span>
                  <span className="font-medium text-gray-900 dark:text-white">
                    {patientDetails?.symptoms_duration || labels.none}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-gray-500 dark:text-gray-400">
                    {labels.allergies}:{" "}
                  </span>
                  <span className="font-medium text-gray-900 dark:text-white">
                    {patientDetails?.allergies || labels.none}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-gray-500 dark:text-gray-400">
                    {labels.chronic}:{" "}
                  </span>
                  <span className="font-medium text-gray-900 dark:text-white">
                    {patientDetails?.chronic_diseases || labels.none}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-gray-500 dark:text-gray-400">
                    {labels.severity}:{" "}
                  </span>
                  <span className="font-medium text-gray-900 dark:text-white">
                    {patientDetails?.symptom_specifications || labels.none}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-gray-500 dark:text-gray-400">
                    {labels.meds}:{" "}
                  </span>
                  <span className="font-medium text-gray-900 dark:text-white">
                    {medicines.length ? medicines.join(", ") : labels.none}
                  </span>
                </div>
              </div>

              <a
                href={doctorUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold px-3"
              >
                <Stethoscope className="h-4 w-4" />
                <span>Consult a Real Doctor Nearby</span>
                <MapPin className="h-4 w-4" />
              </a>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold px-2"
                >
                  <Copy className="h-4 w-4 flex-shrink-0" />
                  <span>{copied ? "Copied!" : "Copy"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleShare}
                  className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-200 text-xs sm:text-sm font-semibold px-2"
                >
                  <Share2 className="h-4 w-4 flex-shrink-0" />
                  <span>Share</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 text-xs sm:text-sm font-semibold px-2"
                >
                  <Printer className="h-4 w-4 flex-shrink-0" />
                  <span>Print</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
