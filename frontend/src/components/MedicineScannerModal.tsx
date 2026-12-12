import React, { useRef, useState } from "react";
import {
  Camera,
  Loader2,
  Pill,
  Search,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { compressMedicineImage } from "@/lib/imageUtils";
import { RegionHelplinesData } from "@/lib/regionHelplines";
import { MedicineScanCard, MedicineScanResult } from "./MedicineScanCard";

interface MedicineScannerModalProps {
  open: boolean;
  allergies?: string;
  chronicDiseases?: string;
  userId?: string;
  conversationId?: string | null;
  regionData?: RegionHelplinesData | null;
  onClose: () => void;
  onInsertIntoChat: (
    summaryText: string,
    medicineNames: string[],
    scanResult?: MedicineScanResult
  ) => void;
}

export function MedicineScannerModal({
  open,
  allergies = "",
  chronicDiseases = "",
  userId,
  conversationId,
  regionData,
  onClose,
  onInsertIntoChat,
}: MedicineScannerModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMimeType, setImageMimeType] = useState<string>("image/jpeg");
  const [textQuery, setTextQuery] = useState("");
  const [isPreparingImage, setIsPreparingImage] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MedicineScanResult | null>(null);

  if (!open) return null;

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setResult(null);
    setIsPreparingImage(true);
    try {
      const { dataUrl, mimeType } = await compressMedicineImage(file);
      setPreviewUrl(dataUrl);
      setImageBase64(dataUrl);
      setImageMimeType(mimeType);
    } catch {
      setError("Could not read this photo. Please try another image.");
    } finally {
      setIsPreparingImage(false);
    }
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
      const response = await fetch("/api/scan-medicine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image_base64: useTextOnly ? undefined : imageBase64,
          mime_type: useTextOnly ? undefined : imageMimeType,
          query: textQuery.trim(),
          allergies,
          chronic_diseases: chronicDiseases,
          user_id: userId,
          conversation_id: conversationId || undefined,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || `HTTP error ${response.status}`);
      }
      setResult(data as MedicineScanResult);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to scan medicine strip.";
      setError(msg);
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
      ? `I scanned ${medName} (${salts}). The cheapest same-salt alternative found is ${cheapest.name} at ₹${cheapest.price}${cheapest.savings_rs > 0 ? ` (saving ₹${cheapest.savings_rs})` : ""}. Can you guide me on safe usage and whether switching to this generic is appropriate for me?`
      : `I scanned ${medName} (${salts}). Can you tell me how to take this safely and whether it suits my profile?`;

    const names = [
      medName,
      ...result.equivalents.map((e) => e.name),
    ].filter(Boolean);

    onInsertIntoChat(summary, names, result);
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
                Google Gemini Vision OCR · Exact same-salt cheaper generics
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
              onChange={(e) => {
                handleFileSelected(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                handleFileSelected(e.target.files?.[0]);
                e.target.value = "";
              }}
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

          {isPreparingImage && (
            <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Optimizing photo for crisp OCR...</span>
            </div>
          )}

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
                    <span>Evaluating Strip &amp; Finding Same-Salt Generics...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>Evaluate Strip &amp; Find Cheaper Generics</span>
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
              {isScanning ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              <span>Find</span>
            </button>
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Unified Scan Evaluation Card */}
          {result && (
            <div className="pt-1">
              <MedicineScanCard
                result={result}
                regionData={regionData}
                onDiscussInChat={handleAskInChat}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
