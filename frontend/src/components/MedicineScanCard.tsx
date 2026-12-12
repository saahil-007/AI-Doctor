import React from "react";
import {
  AlertTriangle,
  BadgeCheck,
  Building2,
  CheckCircle2,
  ExternalLink,
  Info,
  MapPin,
  MessageSquarePlus,
  Pill,
  ShieldCheck,
  Stethoscope,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { MedicineSafetyItem } from "./MedicineSafetyCard";
import {
  RegionHelplinesData,
  buildNearbyDoctorUrl,
  buildNearbyPharmacyUrl,
} from "@/lib/regionHelplines";

export interface GenericEquivalent {
  name: string;
  manufacturer: string;
  pack_size: string;
  composition: string;
  price: number;
  savings_rs: number;
  savings_pct: number;
  source?: string;
  is_jan_aushadhi?: boolean;
  safety: MedicineSafetyItem;
}

export interface MedicineScanResult {
  scanned: {
    brand_name: string;
    compositions: string[];
    dosage_form: string;
    release_type?: string;
    manufacturer: string;
    pack_size?: string;
    printed_price: number | null;
    therapeutic_use?: string;
    key_usage_note?: string;
    schedule_note?: string;
  };
  reference_price: number | null;
  scanned_safety: MedicineSafetyItem | null;
  bioequivalence_note?: string;
  equivalents: GenericEquivalent[];
  vision_engine?: string;
}

interface MedicineScanCardProps {
  result: MedicineScanResult;
  regionData?: RegionHelplinesData | null;
  compact?: boolean;
  onDiscussInChat?: () => void;
}

export function MedicineScanCard({
  result,
  regionData,
  compact = false,
  onDiscussInChat,
}: MedicineScanCardProps) {
  const { scanned, reference_price, scanned_safety, bioequivalence_note, equivalents } = result;
  const displayMrp = scanned.printed_price || reference_price;
  const doctorUrl = buildNearbyDoctorUrl(regionData, scanned.therapeutic_use);
  const pharmacyUrl = buildNearbyPharmacyUrl(regionData);
  const hasRealConflict = scanned_safety?.status === "caution";

  return (
    <div className="space-y-3">
      {/* Evaluated Strip Summary Card */}
      <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/90 dark:bg-gray-800/70 p-3.5 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Pill className="h-4 w-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
              <span className="text-sm font-bold text-gray-900 dark:text-white break-words">
                {scanned.brand_name || "Scanned Medicine"}
              </span>
              {scanned.dosage_form && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200 border border-blue-200/70 dark:border-blue-800">
                  {scanned.dosage_form}
                  {scanned.release_type ? ` · ${scanned.release_type}` : ""}
                </span>
              )}
              {scanned.schedule_note && (
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-gray-200/80 dark:bg-gray-700 text-gray-700 dark:text-gray-200">
                  {scanned.schedule_note}
                </span>
              )}
            </div>

            <div className="text-xs text-gray-700 dark:text-gray-200 pt-0.5">
              <span className="text-gray-500 dark:text-gray-400">Active Salt: </span>
              <span className="font-semibold text-emerald-800 dark:text-emerald-300">
                {scanned.compositions.length > 0
                  ? scanned.compositions.join(" + ")
                  : "Not detected"}
              </span>
            </div>

            {(scanned.manufacturer || scanned.pack_size) && (
              <div className="text-[11px] text-gray-500 dark:text-gray-400">
                {[scanned.manufacturer, scanned.pack_size].filter(Boolean).join(" · ")}
              </div>
            )}
          </div>

          {displayMrp && (
            <div className="flex-shrink-0 text-right">
              <span className="inline-block text-xs font-bold px-2.5 py-1 rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-900 dark:text-gray-100 tabular-nums">
                MRP ₹{displayMrp}
              </span>
            </div>
          )}
        </div>

        {/* Clinical Evaluation: What it treats & practical usage */}
        {(scanned.therapeutic_use || scanned.key_usage_note) && (
          <div className="rounded-lg bg-white dark:bg-gray-900/60 border border-gray-200/80 dark:border-gray-700/80 p-2.5 space-y-1 text-xs">
            {scanned.therapeutic_use && (
              <p className="text-gray-800 dark:text-gray-200">
                <span className="font-semibold text-gray-900 dark:text-white">Used for: </span>
                {scanned.therapeutic_use}
              </p>
            )}
            {scanned.key_usage_note && (
              <p className="text-gray-600 dark:text-gray-300">
                <span className="font-semibold text-gray-700 dark:text-gray-200">Usage note: </span>
                {scanned.key_usage_note}
              </p>
            )}
          </div>
        )}

        {/* Profile Allergy/Condition Check — Fair & Non-Alarmist */}
        {scanned_safety && (
          <div
            className={cn(
              "rounded-lg px-2.5 py-2 text-xs flex items-start gap-2",
              hasRealConflict
                ? "bg-amber-100 text-amber-950 dark:bg-amber-900/50 dark:text-amber-100 border border-amber-300 dark:border-amber-700"
                : "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200 border border-emerald-200/80 dark:border-emerald-800/70"
            )}
          >
            {hasRealConflict ? (
              <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            ) : (
              <ShieldCheck className="h-4 w-4 flex-shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
            )}
            <div className="min-w-0">
              <span className="font-semibold">{scanned_safety.badge}</span>
              {scanned_safety.reason && (
                <p className="text-[11px] mt-0.5 opacity-90 leading-relaxed">
                  {scanned_safety.reason}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Fair Same-Salt Bioequivalence Explanation */}
      {bioequivalence_note && (
        <div className="rounded-xl border border-blue-200/80 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/30 p-3 flex items-start gap-2 text-xs text-blue-950 dark:text-blue-100">
          <Info className="h-4 w-4 text-blue-600 dark:text-blue-400 flex-shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <span className="font-semibold">Same-Salt Bioequivalent Generics: </span>
            {bioequivalence_note}
          </p>
        </div>
      )}

      {/* Real In-Market Cheaper Generic / Jan Aushadhi Equivalents */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
            Cheaper Same-Salt Alternatives ({equivalents.length})
          </h3>
          {result.vision_engine && (
            <span className="text-[10px] text-gray-400 dark:text-gray-500">
              Evaluated by {result.vision_engine}
            </span>
          )}
        </div>

        {equivalents.length === 0 ? (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            No exact same-salt generic entries matched automatically. Ask a pharmacist for the generic version of{" "}
            <span className="font-medium text-gray-700 dark:text-gray-200">
              {scanned.compositions.join(" + ") || scanned.brand_name}
            </span>
            .
          </p>
        ) : (
          <div className="space-y-2">
            {equivalents.map((eq, idx) => (
              <div
                key={`${eq.name}-${idx}`}
                className={cn(
                  "rounded-xl border p-3 flex flex-col gap-1.5 transition-colors",
                  eq.is_jan_aushadhi
                    ? "border-emerald-300 dark:border-emerald-700 bg-emerald-50/50 dark:bg-emerald-950/25"
                    : "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/80"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-gray-900 dark:text-white break-words">
                        {eq.name}
                      </span>
                      {eq.is_jan_aushadhi ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-emerald-600 text-white">
                          <BadgeCheck className="h-3 w-3" />
                          Jan Aushadhi
                        </span>
                      ) : eq.source ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
                          <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                          {eq.source}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                      {[eq.manufacturer, eq.pack_size].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <div className="text-sm font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                      ₹{eq.price}
                    </div>
                    {eq.savings_rs > 0 && (
                      <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                        Save ₹{eq.savings_rs} ({eq.savings_pct}%)
                      </div>
                    )}
                  </div>
                </div>
                <div className="text-[11px] text-gray-600 dark:text-gray-300">
                  Exact Salt: <span className="font-medium">{eq.composition}</span>
                </div>
                {eq.safety?.status === "caution" && eq.safety.reason && (
                  <div className="text-[11px] text-amber-800 dark:text-amber-300 font-medium flex items-start gap-1.5 pt-0.5">
                    <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 mt-0.5" />
                    <span>Profile notice: {eq.safety.reason}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* One-Click Direct Action Buttons */}
      <div className={cn("grid gap-2 pt-0.5", compact ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-2")}>
        <a
          href={pharmacyUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 text-xs font-semibold px-3 py-2 transition-colors"
        >
          <Building2 className="h-4 w-4 flex-shrink-0" />
          <span>Find Nearest Jan Aushadhi / Pharmacy</span>
          <ExternalLink className="h-3.5 w-3.5 flex-shrink-0 opacity-75" />
        </a>

        <a
          href={doctorUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-blue-800 dark:text-blue-200 text-xs font-semibold px-3 py-2 transition-colors"
        >
          <Stethoscope className="h-4 w-4 flex-shrink-0" />
          <span>Consult a Real Doctor Nearby</span>
          <MapPin className="h-3.5 w-3.5 flex-shrink-0 opacity-75" />
        </a>
      </div>

      {onDiscussInChat && (
        <button
          type="button"
          onClick={onDiscussInChat}
          className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-sm font-semibold py-2.5 transition-all"
        >
          <MessageSquarePlus className="h-4 w-4" />
          <span>Discuss in Chat with Dr. Vaani</span>
        </button>
      )}
    </div>
  );
}
