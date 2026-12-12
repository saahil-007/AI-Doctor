import React, { useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Loader2,
  MessageSquarePlus,
  Pill,
  Search,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { MedicineSafetyItem } from "./MedicineSafetyCard";

interface GenericEquivalent {
  name: string;
  manufacturer: string;
  pack_size: string;
  composition: string;
  price: number;
  savings_rs: number;
  savings_pct: number;
  safety: MedicineSafetyItem;
}

interface ScanResult {
  scanned: {
    brand_name: string;
    compositions: string[];
    dosage_form: string;
    manufacturer: string;
    printed_price: number | null;
  };
  reference_price: number | null;
  scanned_safety: MedicineSafetyItem | null;
  equivalents: GenericEquivalent[];
}

interface MedicineScannerModalProps {
  open: boolean;
  allergies?: string;
  chronicDiseases?: string;
  onClose: () => void;
  onInsertIntoChat: (summaryText: string, medicineNames: string[]) => void;
}

export function MedicineScannerModal({
  open,
  allergies = "",
  chronicDiseases = "",
  onClose,
  onInsertIntoChat,
}: MedicineScannerModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [textQuery, setTextQuery] = useState("");
  const [isScanning, setIsScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);

  if (!open) return null;

  const getScanEndpoint = () => "/api/scan-medicine";

  const handleFileSelected = (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setResult(null);

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setPreviewUrl(dataUrl);
      setImageBase64(dataUrl);
    };
    reader.readAsDataURL(file);
  };

  const runScan = async (useTextOnly = false) => {
    if (!useTextOnly && !imageBase64 && !textQuery.trim()) {
      setError("Please snap/upload a strip photo or enter a medicine name.");
      return;
    }
    if (useTextOnly && !textQuery.trim()) {
      setError("Please enter a medicine or salt name.");
      return;
    }

    setIsScanning(true);
    setError(null);

    try {
      const response = await fetch(getScanEndpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image_base64: useTextOnly ? undefined : imageBase64,
          query: textQuery.trim(),
          allergies,
          chronic_diseases: chronicDiseases,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || `HTTP error ${response.status}`);
      }
      setResult(data);
    } catch (err: any) {
      setError(err?.message || "Failed to scan medicine strip.");
    } finally {
      setIsScanning(false);
    }
  };

  const handleAskInChat = () => {
    if (!result) return;
    const medName = result.scanned.brand_name || "Scanned Medicine";
    const salts = result.scanned.compositions.join(" + ");
    const cheapest = result.equivalents[0];
    const summary = cheapest
      ? `I scanned ${medName} (${salts}). The cheapest generic alternative found is ${cheapest.name} at ₹${cheapest.price} (saving ₹${cheapest.savings_rs}). Can you check if this is safe and appropriate for me?`
      : `I scanned ${medName} (${salts}). Can you tell me about this medicine and whether it is safe for me?`;

    const names = [
      medName,
      ...result.equivalents.map((e) => e.name),
    ].filter(Boolean);

    onInsertIntoChat(summary, names);
    onClose();
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-xl max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-gray-900 border-t sm:border border-gray-200 dark:border-gray-700 shadow-2xl overflow-hidden">
        <div className="w-10 h-1.5 rounded-full bg-gray-300 dark:bg-gray-700 mx-auto mt-2.5 sm:hidden flex-shrink-0" />
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center gap-2 min-w-0">
            <Pill className="h-5 w-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-gray-900 dark:text-white truncate">
                Medicine Strip Scanner
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                Find cheaper generic / Jan Aushadhi salts & allergy checks
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanner"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 flex-shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 pb-safe space-y-4">
          {/* Camera / Upload Controls */}
          <div className="grid grid-cols-2 gap-2.5">
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => handleFileSelected(e.target.files?.[0])}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => handleFileSelected(e.target.files?.[0])}
            />

            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-sm font-semibold px-3 py-2.5 active:scale-[0.98] transition-transform"
            >
              <Camera className="h-4 w-4" />
              <span>Snap Photo</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-gray-200 text-sm font-semibold px-3 py-2.5 active:scale-[0.98] transition-transform"
            >
              <Upload className="h-4 w-4" />
              <span>Upload</span>
            </button>
          </div>

          {previewUrl && (
            <div className="space-y-2">
              <div className="relative rounded-xl overflow-hidden border border-gray-200 dark:border-gray-700 max-h-48 bg-black/5">
                <img
                  src={previewUrl}
                  alt="Medicine strip preview"
                  className="w-full h-44 object-contain"
                />
                <button
                  type="button"
                  onClick={() => {
                    setPreviewUrl(null);
                    setImageBase64(null);
                  }}
                  className="absolute top-2 right-2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full bg-black/60 text-white"
                  aria-label="Remove image"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <button
                type="button"
                disabled={isScanning}
                onClick={() => runScan(false)}
                className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50 text-white text-sm font-semibold py-2.5 transition-all"
              >
                {isScanning ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Scanning Strip & Matching Generics...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>Scan Strip & Find Cheaper Generics</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Or quick text lookup */}
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Or type medicine / salt (e.g. Augmentin 625)"
              value={textQuery}
              onChange={(e) => setTextQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  runScan(true);
                }
              }}
              className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 text-base sm:text-sm text-gray-900 dark:text-white"
            />
            <button
              type="button"
              disabled={isScanning}
              onClick={() => runScan(true)}
              className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-50 text-white text-sm font-semibold flex items-center gap-1.5 flex-shrink-0 transition-all"
            >
              <Search className="h-4 w-4" />
              <span>Find</span>
            </button>
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Scan Results */}
          {result && (
            <div className="space-y-3 pt-1">
              <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-gray-900 dark:text-white">
                      {result.scanned.brand_name || "Scanned Medicine"}
                    </div>
                    <div className="text-xs text-gray-600 dark:text-gray-300">
                      Salt:{" "}
                      <span className="font-medium">
                        {result.scanned.compositions.join(" + ") || "Not detected"}
                      </span>
                    </div>
                  </div>
                  {(result.scanned.printed_price || result.reference_price) && (
                    <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                      MRP ₹{result.scanned.printed_price || result.reference_price}
                    </span>
                  )}
                </div>

                {result.scanned_safety && (
                  <div
                    className={cn(
                      "rounded-lg px-2.5 py-1.5 text-xs flex items-start gap-2",
                      result.scanned_safety.status === "safe"
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200"
                        : "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200"
                    )}
                  >
                    {result.scanned_safety.status === "safe" ? (
                      <ShieldCheck className="h-4 w-4 flex-shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                    )}
                    <div>
                      <span className="font-semibold">
                        {result.scanned_safety.badge}
                      </span>
                      {result.scanned_safety.reason && (
                        <p className="text-[11px] mt-0.5">
                          {result.scanned_safety.reason}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Cheaper Generic Equivalents */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  Cheaper Generic / Same-Salt Alternatives ({result.equivalents.length})
                </h3>
                {result.equivalents.length === 0 ? (
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    No matching generic salt entries found in the local database.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {result.equivalents.map((eq, idx) => (
                      <div
                        key={`${eq.name}-${idx}`}
                        className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/80 p-3 flex flex-col gap-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-gray-900 dark:text-white break-words">
                              {eq.name}
                            </div>
                            <div className="text-[11px] text-gray-500 dark:text-gray-400">
                              {eq.manufacturer} {eq.pack_size ? `· ${eq.pack_size}` : ""}
                            </div>
                          </div>
                          <div className="text-right flex-shrink-0">
                            <div className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
                              ₹{eq.price}
                            </div>
                            {eq.savings_rs > 0 && (
                              <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                Save ₹{eq.savings_rs} ({eq.savings_pct}%)
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="text-[11px] text-gray-600 dark:text-gray-300">
                          {eq.composition}
                        </div>
                        {eq.safety.status === "caution" && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-300 font-medium flex items-center gap-1">
                            <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
                            <span>{eq.safety.reason}</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleAskInChat}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold py-2.5"
              >
                <MessageSquarePlus className="h-4 w-4" />
                <span>Discuss in Chat with Dr. Vaani</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
