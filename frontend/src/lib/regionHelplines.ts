export interface HelplineItem {
  name: string;
  number: string;
  tel_href?: string;
  url?: string;
  category: "emergency" | "telehealth" | "mental_health" | "poison";
  hours: string;
  description: string;
  verified_via?: string;
}

export interface RegionHelplinesData {
  country_code: string;
  country_name: string;
  region?: string;
  city?: string;
  region_label: string;
  detection_source?: string;
  live_verified?: boolean;
  helplines: HelplineItem[];
  nearby_doctor_url: string;
  nearby_pharmacy_url: string;
  updated_at?: string;
  coords?: { lat: number; lng: number };
}

const REGION_CACHE_KEY = "ai_doctor_region_helplines_v1";
const REGION_CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

export const DEFAULT_HELPLINES_FALLBACK: RegionHelplinesData = {
  country_code: "IN",
  country_name: "India",
  region_label: "India",
  live_verified: false,
  helplines: [
    {
      name: "National Emergency",
      number: "112",
      tel_href: "tel:112",
      category: "emergency",
      hours: "24/7",
      description: "Pan-India single emergency response number.",
      verified_via: "Govt. of India ERSS",
    },
    {
      name: "Emergency Ambulance",
      number: "108",
      tel_href: "tel:108",
      category: "emergency",
      hours: "24/7",
      description: "Free emergency medical ambulance.",
      verified_via: "National Health Mission",
    },
    {
      name: "24x7 Health & Doctor Advice",
      number: "104",
      tel_href: "tel:104",
      category: "telehealth",
      hours: "24/7",
      description: "Free state medical advice & hospital helpline.",
      verified_via: "National Health Mission",
    },
    {
      name: "Tele-MANAS Mental Health",
      number: "14416",
      tel_href: "tel:14416",
      category: "mental_health",
      hours: "24/7",
      description: "Free 24x7 mental health & counseling support.",
      verified_via: "MoHFW India",
    },
    {
      name: "eSanjeevani Free Govt Doctor Video Consult",
      number: "esanjeevani.mohfw.gov.in",
      url: "https://esanjeevani.mohfw.gov.in/",
      category: "telehealth",
      hours: "Daily OPD",
      description: "Official MoHFW free online doctor consultation.",
      verified_via: "MoHFW India",
    },
  ],
  nearby_doctor_url:
    "https://www.google.com/maps/search/?api=1&query=doctor+clinic+hospital+near+me",
  nearby_pharmacy_url:
    "https://www.google.com/maps/search/?api=1&query=Jan+Aushadhi+Kendra+generic+pharmacy+near+me",
};

export function loadCachedRegionHelplines(): RegionHelplinesData | null {
  try {
    const raw = sessionStorage.getItem(REGION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts: number; data: RegionHelplinesData };
    if (parsed?.data && Date.now() - parsed.ts < REGION_CACHE_TTL_MS) {
      return parsed.data;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function saveCachedRegionHelplines(data: RegionHelplinesData): void {
  try {
    sessionStorage.setItem(
      REGION_CACHE_KEY,
      JSON.stringify({ ts: Date.now(), data })
    );
  } catch {
    // Ignore storage errors
  }
}

export async function fetchRegionHelplines(options?: {
  lat?: number;
  lng?: number;
  forceRefresh?: boolean;
}): Promise<RegionHelplinesData> {
  if (!options?.forceRefresh && options?.lat === undefined) {
    const cached = loadCachedRegionHelplines();
    if (cached) return cached;
  }

  try {
    const response = await fetch("/api/helplines", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(options?.lat !== undefined && options?.lng !== undefined
          ? { lat: options.lat, lng: options.lng }
          : {}),
        live: true,
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = (await response.json()) as RegionHelplinesData;
    const enriched: RegionHelplinesData = {
      ...data,
      ...(options?.lat !== undefined && options?.lng !== undefined
        ? { coords: { lat: options.lat, lng: options.lng } }
        : {}),
    };
    saveCachedRegionHelplines(enriched);
    return enriched;
  } catch {
    return loadCachedRegionHelplines() || DEFAULT_HELPLINES_FALLBACK;
  }
}

/**
 * Request precise browser coordinates on explicit user click to refine nearby doctors & regional helplines.
 */
export function requestPreciseRegionHelplines(): Promise<RegionHelplinesData> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      fetchRegionHelplines({ forceRefresh: true }).then(resolve);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        fetchRegionHelplines({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          forceRefresh: true,
        }).then(resolve);
      },
      () => {
        fetchRegionHelplines({ forceRefresh: true }).then(resolve);
      },
      { enableHighAccuracy: false, timeout: 7000, maximumAge: 300000 }
    );
  });
}

/**
 * Infer a helpful clinical specialty keyword from symptom text for one-click nearby doctor Maps redirect.
 */
function inferDoctorQueryFromContext(symptomText?: string): string {
  const lower = (symptomText || "").toLowerCase();
  if (/(burn|deep wound|diabetic foot|ulcer|laceration|bleeding|amputation|necrosis|pus|bite)/i.test(lower)) {
    return "emergency room wound care burn hospital";
  }
  if (/(rash|acne|eczema|itch|skin|fungal|hair loss|allergy)/i.test(lower)) {
    return "dermatologist skin doctor clinic";
  }
  if (/(chest pain|heart|palpitation|blood pressure|hypertension)/i.test(lower)) {
    return "cardiologist hospital doctor";
  }
  if (/(child|baby|infant|pediatric|kid)/i.test(lower)) {
    return "pediatrician child doctor clinic";
  }
  if (/(tooth|dental|gum|jaw)/i.test(lower)) {
    return "dentist dental clinic";
  }
  if (/(eye|vision|blurry|conjunctivitis)/i.test(lower)) {
    return "eye doctor ophthalmologist clinic";
  }
  if (/(ear|throat|sinus|tonsil|ent)/i.test(lower)) {
    return "ENT specialist doctor clinic";
  }
  if (/(anxiety|depression|panic|stress|mental|insomnia)/i.test(lower)) {
    return "psychiatrist mental health doctor clinic";
  }
  if (/(pregnan|period|gynec|pcos|menstru)/i.test(lower)) {
    return "gynecologist doctor clinic";
  }
  if (/(bone|joint|fracture|knee|back pain|spine|sprain)/i.test(lower)) {
    return "orthopedic doctor clinic";
  }
  return "general physician doctor clinic";
}

/**
 * Build a direct one-click Google Maps redirect URL to consult a real doctor nearby.
 */
export function buildNearbyDoctorUrl(
  regionData?: RegionHelplinesData | null,
  symptomContext?: string,
  explicitSpecialty?: string
): string {
  const cleanedSpecialty = (explicitSpecialty || "").trim();
  const baseQuery = cleanedSpecialty || inferDoctorQueryFromContext(symptomContext);
  if (regionData?.coords) {
    const { lat, lng } = regionData.coords;
    return `https://www.google.com/maps/search/${encodeURIComponent(baseQuery)}/@${lat.toFixed(5)},${lng.toFixed(5)},14z`;
  }
  const locationParts = [regionData?.city, regionData?.region].filter(Boolean).join(" ");
  if (locationParts) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${baseQuery} near ${locationParts}`)}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${baseQuery} near me`)}`;
}

/**
 * Build a direct one-click Google Maps redirect URL to the nearest Jan Aushadhi / generic pharmacy.
 */
export function buildNearbyPharmacyUrl(
  regionData?: RegionHelplinesData | null
): string {
  if (regionData?.nearby_pharmacy_url) {
    return regionData.nearby_pharmacy_url;
  }
  const isIndia = !regionData?.country_code || regionData.country_code === "IN";
  const query = isIndia
    ? "Jan Aushadhi Kendra generic pharmacy near me"
    : "pharmacy near me";
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
