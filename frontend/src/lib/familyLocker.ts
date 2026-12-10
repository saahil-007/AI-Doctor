export interface FamilyProfile {
  id: string;
  name: string;
  relation: "Self" | "Child" | "Parent" | "Spouse" | "Other";
  age: string;
  gender: string;
  allergies: string;
  chronic_diseases: string;
  recent_medical_history: string;
}

const PROFILES_STORAGE_KEY = "ai_doctor_family_profiles_v1";
const ACTIVE_PROFILE_KEY = "ai_doctor_active_profile_id_v1";

export function loadFamilyProfiles(): FamilyProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFamilyProfiles(profiles: FamilyProfile[]): void {
  try {
    localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertFamilyProfile(profile: FamilyProfile): FamilyProfile[] {
  const existing = loadFamilyProfiles();
  const idx = existing.findIndex((p) => p.id === profile.id);
  const next =
    idx >= 0
      ? existing.map((p) => (p.id === profile.id ? profile : p))
      : [...existing, profile];
  saveFamilyProfiles(next);
  return next;
}

export function deleteFamilyProfile(id: string): FamilyProfile[] {
  const next = loadFamilyProfiles().filter((p) => p.id !== id);
  saveFamilyProfiles(next);
  if (getActiveProfileId() === id) {
    setActiveProfileId(null);
  }
  return next;
}

export function getActiveProfileId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PROFILE_KEY);
  } catch {
    return null;
  }
}

export function setActiveProfileId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(ACTIVE_PROFILE_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_PROFILE_KEY);
    }
  } catch {
    // Ignore
  }
}
