import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeftRight,
  Camera,
  Clock,
  LayoutDashboard,
  Loader2,
  LocateFixed,
  MessageSquare,
  Pill,
  ScanLine,
  Search,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { Sidebar, SidebarBody, SidebarLink } from "@/components/ui/sidebar";
import { MedicineScanCard, MedicineScanResult } from "@/components/MedicineScanCard";
import { FamilyLockerModal } from "@/components/FamilyLockerModal";
import { SidebarAccountControl, useAppAuth } from "@/lib/clerkAuth";
import { compressMedicineImage } from "@/lib/imageUtils";
import {
  DEFAULT_HELPLINES_FALLBACK,
  RegionHelplinesData,
  buildNearbyDoctorUrl,
  fetchRegionHelplines,
  requestPreciseRegionHelplines,
} from "@/lib/regionHelplines";
import {
  FamilyProfile,
  deleteFamilyProfile,
  getActiveProfileId,
  loadFamilyProfiles,
  setActiveProfileId,
  upsertFamilyProfile,
} from "@/lib/familyLocker";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";

interface SavedScanEntry {
  id: string;
  scannedAt: string;
  result: MedicineScanResult;
}

const SCAN_HISTORY_KEY = "ai_doctor_strip_scans_v1";
const QUICK_EXAMPLES = [
  "Augmentin 625 Duo",
  "Pan-D Capsule",
  "Dolo 650",
  "Telma 40",
];

function loadScanHistory(): SavedScanEntry[] {
  try {
    const raw = localStorage.getItem(SCAN_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 10) : [];
  } catch {
    return [];
  }
}

function saveScanHistory(entries: SavedScanEntry[]): void {
  try {
    localStorage.setItem(SCAN_HISTORY_KEY, JSON.stringify(entries.slice(0, 10)));
  } catch {
    // Ignore storage quota errors
  }
}

export default function Scanner() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { isSignedIn, getToken } = useAppAuth();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [familyProfiles, setFamilyProfiles] = useState<FamilyProfile[]>(() => loadFamilyProfiles());
  const [activeProfileId, setActiveProfileIdState] = useState<string | null>(() => getActiveProfileId());
  const [showLockerModal, setShowLockerModal] = useState(false);
  const [regionData, setRegionData] = useState<RegionHelplinesData>(DEFAULT_HELPLINES_FALLBACK);
  const [isUpdatingLocation, setIsUpdatingLocation] = useState(false);

  const [query, setQuery] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MedicineScanResult | null>(null);
  const [history, setHistory] = useState<SavedScanEntry[]>(() => loadScanHistory());

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const activeFamilyProfile = familyProfiles.find((p) => p.id === activeProfileId) || null;

  useEffect(() => {
    let mounted = true;
    fetchRegionHelplines().then((data) => {
      if (mounted && data) setRegionData(data);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const handleRequestPreciseLocation = useCallback(async () => {
    setIsUpdatingLocation(true);
    try {
      const updated = await requestPreciseRegionHelplines();
      setRegionData(updated);
      toast({
        title: "Location updated",
        description: `Nearby Jan Aushadhi & doctors updated for ${updated.region_label}.`,
      });
    } finally {
      setIsUpdatingLocation(false);
    }
  }, [toast]);

  const recordScanResult = useCallback((scanData: MedicineScanResult) => {
    setResult(scanData);
    setHistory((prev) => {
      const brandKey = (scanData.scanned.brand_name || "").toLowerCase();
      const filtered = prev.filter(
        (item) => (item.result.scanned.brand_name || "").toLowerCase() !== brandKey
      );
      const next: SavedScanEntry[] = [
        {
          id: `scan-${Date.now()}`,
          scannedAt: new Date().toISOString(),
          result: scanData,
        },
        ...filtered,
      ].slice(0, 10);
      saveScanHistory(next);
      return next;
    });
  }, []);

  const executeScan = useCallback(
    async (payload: { imageBase64?: string; mimeType?: string; textQuery?: string }) => {
      setError(null);
      setIsScanning(true);

      try {
        const token = isSignedIn ? await getToken() : null;
        const response = await fetch("/api/scan-medicine", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            ...(payload.imageBase64
              ? {
                  image_base64: payload.imageBase64,
                  mime_type: payload.mimeType || "image/jpeg",
                }
              : {}),
            ...(payload.textQuery ? { query: payload.textQuery } : {}),
            allergies: activeFamilyProfile?.allergies || "",
            chronic_diseases: activeFamilyProfile?.chronic_diseases || "",
          }),
        });

        const data = await response.json();
        if (!response.ok) {
          throw new Error(
            data.error || "Could not evaluate this strip. Please try a clearer photo or search by salt."
          );
        }
        recordScanResult(data as MedicineScanResult);
      } catch (err: unknown) {
        setError(
          err instanceof Error
            ? err.message
            : "Failed to evaluate medicine strip. Please try again."
        );
      } finally {
        setIsScanning(false);
      }
    },
    [activeFamilyProfile, getToken, isSignedIn, recordScanResult]
  );

  const handleImageFile = useCallback(
    async (file: File | undefined | null) => {
      if (!file || !file.type.startsWith("image/")) {
        setError("Please select a valid image file (JPG, PNG, or WebP).");
        return;
      }
      setError(null);
      try {
        const { dataUrl, mimeType } = await compressMedicineImage(file);
        setPreviewUrl(dataUrl);
        await executeScan({ imageBase64: dataUrl, mimeType });
      } catch {
        setError("Could not process this image. Please try another photo.");
      }
    },
    [executeScan]
  );

  // Support direct clipboard paste (Ctrl+V / Cmd+V) anywhere on the Scanner page
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            handleImageFile(file);
            break;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [handleImageFile]);

  const handleTextSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || isScanning) return;
    setPreviewUrl(null);
    executeScan({ textQuery: query.trim() });
  };

  const handleDiscussInChat = () => {
    if (!result) return;
    const brand = result.scanned.brand_name || "Scanned Medicine";
    const salts = result.scanned.compositions.join(" + ");
    const cheapest = result.equivalents[0];
    const prompt = cheapest
      ? `I just scanned ${brand} (${salts || "active salt"}). The cheapest exact same-salt alternative found is ${cheapest.name} at ₹${cheapest.price}${cheapest.savings_rs > 0 ? ` (saves ₹${cheapest.savings_rs})` : ""}. Can you explain its dosage, precautions, and whether it is suitable for me?`
      : `I just scanned ${brand} (${salts || "active salt"}). Can you explain its uses, precautions, and safe dosage?`;

    navigate("/chat", {
      state: {
        scannedPrompt: prompt,
        scannedResult: result,
      },
    });
  };

  const handleClearHistory = () => {
    setHistory([]);
    saveScanHistory([]);
  };

  const handleSelectFamilyProfile = (profile: FamilyProfile | null) => {
    const nextId = profile?.id ?? null;
    setActiveProfileId(nextId);
    setActiveProfileIdState(nextId);
  };

  const handleSaveFamilyProfile = (profile: FamilyProfile) => {
    setFamilyProfiles(upsertFamilyProfile(profile));
  };

  const handleDeleteFamilyProfile = (id: string) => {
    setFamilyProfiles(deleteFamilyProfile(id));
    if (activeProfileId === id) setActiveProfileIdState(null);
  };

  const navLinks = [
    {
      label: "Dashboard",
      href: "/",
      icon: <LayoutDashboard className="text-gray-600 dark:text-gray-300 h-5 w-5 flex-shrink-0" />,
    },
    {
      label: "AI Chat",
      href: "/chat",
      icon: <MessageSquare className="text-gray-600 dark:text-gray-300 h-5 w-5 flex-shrink-0" />,
    },
    {
      label: "Strip Scanner",
      href: "/scanner",
      icon: <ScanLine className="text-emerald-600 dark:text-emerald-400 h-5 w-5 flex-shrink-0" />,
    },
    {
      label: "Model Arena",
      href: "/arena",
      icon: <ArrowLeftRight className="text-gray-600 dark:text-gray-300 h-5 w-5 flex-shrink-0" />,
    },
  ];

  return (
    <div className="flex flex-col md:flex-row bg-gray-50 dark:bg-gray-900 w-full h-[100dvh] overflow-hidden">
      <Sidebar open={sidebarOpen} setOpen={setSidebarOpen}>
        <SidebarBody
          className="justify-between gap-4"
          mobileTitle="Strip Scanner"
          mobileHeaderRight={
            <>
              <button
                type="button"
                onClick={() => setShowLockerModal(true)}
                aria-label="Open Family Health Locker"
                className={cn(
                  "min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl transition-colors active:scale-95",
                  activeFamilyProfile
                    ? "bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-300"
                    : "text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
                )}
              >
                <Users className="h-5 w-5" />
              </button>
              <Link
                to="/chat"
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200 text-xs font-semibold whitespace-nowrap"
              >
                <MessageSquare className="h-4 w-4" />
                <span>Chat</span>
              </Link>
            </>
          }
        >
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="font-normal flex space-x-2 items-center text-lg text-gray-800 dark:text-white py-2">
              <div className="h-8 w-8 bg-gradient-to-b from-emerald-500 to-teal-700 rounded-lg flex-shrink-0 flex items-center justify-center">
                <ScanLine className="h-4 w-4 text-white" />
              </div>
              <motion.span
                initial={{ opacity: 0 }}
                animate={{ opacity: sidebarOpen ? 1 : 0 }}
                className="font-semibold text-gray-800 dark:text-white whitespace-pre"
              >
                AI Doctor
              </motion.span>
            </div>
            <div className="mt-5 flex flex-col gap-1 flex-shrink-0">
              {navLinks.map((link, idx) => (
                <SidebarLink key={idx} link={link} />
              ))}
            </div>
          </div>
          <div className="pt-2 border-t border-gray-200 dark:border-gray-700 flex-shrink-0">
            <SidebarAccountControl open={sidebarOpen} />
          </div>
        </SidebarBody>
      </Sidebar>

      {/* Main Responsive Workspace */}
      <div className="flex flex-1 flex-col min-h-0 min-w-0 h-full overflow-hidden">
        {/* Desktop Top Bar */}
        <header className="hidden md:flex flex-shrink-0 items-center justify-between gap-4 px-6 py-3 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center flex-shrink-0">
              <Pill className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-gray-900 dark:text-white truncate">
                Medicine Strip Scanner &amp; Same-Salt Generic Finder
              </h1>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                Gemini 2.5 Flash Vision · Exact Active Salt Matching · {regionData.region_label}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => setShowLockerModal(true)}
              className={cn(
                "min-h-[40px] inline-flex items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold border transition-colors whitespace-nowrap shrink-0",
                activeFamilyProfile
                  ? "bg-blue-50 border-blue-200 text-blue-700 dark:bg-blue-950/50 dark:border-blue-800 dark:text-blue-200"
                  : "bg-white border-gray-200 text-gray-700 dark:bg-gray-900 dark:border-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
              )}
            >
              <Users className="h-3.5 w-3.5" />
              <span>
                {activeFamilyProfile
                  ? `${activeFamilyProfile.name} (${activeFamilyProfile.age}y)`
                  : "Family Locker"}
              </span>
            </button>

            <a
              href={buildNearbyDoctorUrl(regionData)}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-200 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors whitespace-nowrap shrink-0"
            >
              <Stethoscope className="h-3.5 w-3.5" />
              <span>Consult a Real Doctor Nearby</span>
            </a>
          </div>
        </header>

        {/* Scrollable Content Canvas */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-4 sm:px-6 sm:py-6 lg:px-8 pb-safe">
          <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
            {/* LEFT COLUMN: Capture / Upload / Search Console + Recent Scans */}
            <section className="lg:col-span-5 space-y-5">
              <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950 p-4 sm:p-5 space-y-4">
                <div className="space-y-1">
                  <h2 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white">
                    Scan Any Medicine Strip
                  </h2>
                  <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
                    Snap or upload the back or front of a blister strip. We extract the exact active salt &amp; strength and find real, cheaper Jan Aushadhi &amp; generic equivalents.
                  </p>
                </div>

                {/* Hidden File Inputs */}
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    handleImageFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <input
                  ref={galleryInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    handleImageFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />

                {/* Drag-and-Drop / Preview Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    handleImageFile(e.dataTransfer.files?.[0]);
                  }}
                  className={cn(
                    "rounded-2xl border-2 border-dashed p-4 sm:p-5 text-center transition-colors",
                    isDragging
                      ? "border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30"
                      : "border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-900/50"
                  )}
                >
                  {previewUrl ? (
                    <div className="space-y-3">
                      <img
                        src={previewUrl}
                        alt="Uploaded medicine strip preview"
                        className="max-h-52 mx-auto rounded-xl object-contain border border-gray-200 dark:border-gray-700 bg-black/5"
                      />
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {isScanning
                          ? "Reading brand, salt strength, and MRP..."
                          : "Drop or paste another strip image anytime"}
                      </p>
                    </div>
                  ) : (
                    <div className="py-3 space-y-2">
                      <div className="h-12 w-12 rounded-2xl bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center mx-auto">
                        <ScanLine className="h-6 w-6" />
                      </div>
                      <div className="text-sm font-semibold text-gray-900 dark:text-white">
                        Drop, paste, or snap a strip photo
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Hold the strip flat in good lighting so the salt composition is legible
                      </p>
                    </div>
                  )}

                  {/* Primary Thumb-Friendly Action Buttons (>= 44px) */}
                  <div className="grid grid-cols-2 gap-2.5 mt-4">
                    <button
                      type="button"
                      disabled={isScanning}
                      onClick={() => cameraInputRef.current?.click()}
                      className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-60 text-white text-sm font-semibold px-3 transition-all whitespace-nowrap"
                    >
                      <Camera className="h-4 w-4 flex-shrink-0" />
                      <span>Snap Photo</span>
                    </button>
                    <button
                      type="button"
                      disabled={isScanning}
                      onClick={() => galleryInputRef.current?.click()}
                      className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 hover:bg-gray-100 dark:hover:bg-gray-800 active:scale-[0.98] disabled:opacity-60 text-gray-900 dark:text-white text-sm font-semibold px-3 transition-all whitespace-nowrap"
                    >
                      <Upload className="h-4 w-4 flex-shrink-0" />
                      <span>Upload Photo</span>
                    </button>
                  </div>
                </div>

                {/* Or Search by Medicine / Salt */}
                <div className="space-y-2.5 pt-1">
                  <div className="text-xs font-semibold text-gray-500 dark:text-gray-400">
                    Or search by medicine brand or active salt
                  </div>
                  <form onSubmit={handleTextSearch} className="flex gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Search className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="e.g. Augmentin 625, Pan-D, Atorva 10..."
                        className="w-full min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 pl-9 pr-3 text-sm text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={isScanning || !query.trim()}
                      className="min-h-[44px] px-4 rounded-xl bg-gray-900 hover:bg-gray-800 dark:bg-white dark:hover:bg-gray-200 text-white dark:text-gray-900 text-sm font-semibold disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      Check
                    </button>
                  </form>

                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_EXAMPLES.map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        disabled={isScanning}
                        onClick={() => {
                          setQuery(sample);
                          setPreviewUrl(null);
                          executeScan({ textQuery: sample });
                        }}
                        className="min-h-[34px] text-xs px-2.5 py-1 rounded-lg border border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors whitespace-nowrap"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Active Profile & Region Footer Row */}
                <div className="pt-3 border-t border-gray-200 dark:border-gray-800 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600 dark:text-gray-400">
                  <button
                    type="button"
                    onClick={() => setShowLockerModal(true)}
                    className="inline-flex items-center gap-1.5 hover:text-gray-900 dark:hover:text-white transition-colors"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>
                      {activeFamilyProfile
                        ? `Screening for ${activeFamilyProfile.name} (${activeFamilyProfile.allergies || "No allergies"})`
                        : "Add Family Locker profile for allergy screening"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRequestPreciseLocation}
                    disabled={isUpdatingLocation}
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    {isUpdatingLocation ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <LocateFixed className="h-3.5 w-3.5" />
                    )}
                    <span>{regionData.region_label}</span>
                  </button>
                </div>
              </div>

              {/* Recent Local Scan History */}
              {history.length > 0 && (
                <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                      <Clock className="h-3.5 w-3.5" />
                      <span>Recent Scans ({history.length})</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearHistory}
                      className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Clear</span>
                    </button>
                  </div>

                  <div className="divide-y divide-gray-100 dark:divide-gray-800">
                    {history.map((entry) => {
                      const cheapest = entry.result.equivalents[0];
                      const isSelected =
                        result?.scanned.brand_name === entry.result.scanned.brand_name;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => {
                            setResult(entry.result);
                            setError(null);
                          }}
                          className={cn(
                            "w-full min-h-[54px] py-2.5 px-2 text-left flex items-center justify-between gap-3 rounded-lg transition-colors",
                            isSelected
                              ? "bg-emerald-50/70 dark:bg-emerald-950/30"
                              : "hover:bg-gray-50 dark:hover:bg-gray-900"
                          )}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                              {entry.result.scanned.brand_name || "Medicine"}
                            </div>
                            <div className="text-xs text-gray-500 dark:text-gray-400 truncate">
                              {entry.result.scanned.compositions.join(" + ") || "Active salt"}
                            </div>
                          </div>
                          {cheapest && (
                            <div className="text-right flex-shrink-0">
                              <div className="text-xs font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                                ₹{cheapest.price}
                              </div>
                              {cheapest.savings_pct > 0 && (
                                <div className="text-[11px] text-emerald-600 dark:text-emerald-400 tabular-nums">
                                  -{cheapest.savings_pct}%
                                </div>
                              )}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* RIGHT COLUMN: Evaluated Result & Cheaper Generics Comparison */}
            <section className="lg:col-span-7">
              <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950 p-4 sm:p-6 min-h-[360px]">
                {isScanning ? (
                  <div className="py-16 flex flex-col items-center justify-center text-center gap-3">
                    <div className="h-12 w-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 flex items-center justify-center">
                      <Loader2 className="h-6 w-6 text-emerald-600 dark:text-emerald-400 animate-spin" />
                    </div>
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-gray-900 dark:text-white">
                        Evaluating strip with Gemini 2.5 Flash Vision
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 max-w-sm">
                        Extracting active salt composition, checking allergies, and matching real in-market Jan Aushadhi &amp; generic alternatives...
                      </p>
                    </div>
                  </div>
                ) : error ? (
                  <div className="py-12 flex flex-col items-center justify-center text-center gap-3">
                    <div className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-800 dark:text-red-200 max-w-md">
                      {error}
                    </div>
                    <button
                      type="button"
                      onClick={() => setError(null)}
                      className="min-h-[42px] px-4 rounded-xl border border-gray-300 dark:border-gray-700 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
                    >
                      Try Another Strip
                    </button>
                  </div>
                ) : result ? (
                  <MedicineScanCard
                    result={result}
                    regionData={regionData}
                    onDiscussInChat={handleDiscussInChat}
                  />
                ) : (
                  <div className="py-12 sm:py-16 flex flex-col items-center justify-center text-center space-y-4">
                    <div className="h-14 w-14 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center">
                      <Sparkles className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
                    </div>
                    <div className="space-y-1.5 max-w-md">
                      <h3 className="text-base font-bold text-gray-900 dark:text-white">
                        Ready to Compare Exact Same-Salt Generics
                      </h3>
                      <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 leading-relaxed">
                        Upload a strip photo or tap one of the common medicines on the left. You will see the exact active salt, fair bioequivalence guidance, real Jan Aushadhi &amp; market alternatives with ₹ savings, and one-click nearby pharmacy &amp; doctor links.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full max-w-xl pt-3 text-left">
                      <div className="rounded-xl border border-gray-200 dark:border-gray-800 p-3 space-y-1">
                        <div className="text-xs font-bold text-gray-900 dark:text-white">
                          Exact Salt Match
                        </div>
                        <p className="text-[11px] text-gray-500 dark:text-gray-400">
                          Never swaps drug classes — matches identical active ingredients &amp; mg strength.
                        </p>
                      </div>
                      <div className="rounded-xl border border-gray-200 dark:border-gray-800 p-3 space-y-1">
                        <div className="text-xs font-bold text-gray-900 dark:text-white">
                          Fair Warnings Only
                        </div>
                        <p className="text-[11px] text-gray-500 dark:text-gray-400">
                          No fear-mongering on generics; flags only true allergy or profile conflicts.
                        </p>
                      </div>
                      <div className="rounded-xl border border-gray-200 dark:border-gray-800 p-3 space-y-1">
                        <div className="text-xs font-bold text-gray-900 dark:text-white">
                          Handoff to Dr. Vaani
                        </div>
                        <p className="text-[11px] text-gray-500 dark:text-gray-400">
                          Send any scanned strip directly into Chat for dosage &amp; clinical Q&amp;A.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        </main>
      </div>

      <FamilyLockerModal
        open={showLockerModal}
        profiles={familyProfiles}
        activeProfileId={activeProfileId}
        onClose={() => setShowLockerModal(false)}
        onSelectProfile={handleSelectFamilyProfile}
        onSaveProfile={handleSaveFamilyProfile}
        onDeleteProfile={handleDeleteFamilyProfile}
      />
    </div>
  );
}
