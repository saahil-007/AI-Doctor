import React, { useState } from "react";
import { FamilyProfile } from "@/lib/familyLocker";
import { cn } from "@/lib/utils";
import { Plus, Trash2, UserCheck, Users, X } from "lucide-react";

interface FamilyLockerModalProps {
  open: boolean;
  profiles: FamilyProfile[];
  activeProfileId: string | null;
  onClose: () => void;
  onSelectProfile: (profile: FamilyProfile | null) => void;
  onSaveProfile: (profile: FamilyProfile) => void;
  onDeleteProfile: (id: string) => void;
}

const RELATIONS: FamilyProfile["relation"][] = [
  "Self",
  "Child",
  "Parent",
  "Spouse",
  "Other",
];

const GENDERS = ["Male", "Female", "Other"];

export function FamilyLockerModal({
  open,
  profiles,
  activeProfileId,
  onClose,
  onSelectProfile,
  onSaveProfile,
  onDeleteProfile,
}: FamilyLockerModalProps) {
  const [showAddForm, setShowAddForm] = useState(profiles.length === 0);
  const [name, setName] = useState("");
  const [relation, setRelation] = useState<FamilyProfile["relation"]>("Self");
  const [age, setAge] = useState("");
  const [gender, setGender] = useState("");
  const [allergies, setAllergies] = useState("");
  const [chronicDiseases, setChronicDiseases] = useState("");
  const [recentHistory, setRecentHistory] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const resetForm = () => {
    setName("");
    setRelation("Self");
    setAge("");
    setGender("");
    setAllergies("");
    setChronicDiseases("");
    setRecentHistory("");
    setError(null);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !age.trim() || !gender.trim()) {
      setError("Name, age, and gender are required.");
      return;
    }
    const newProfile: FamilyProfile = {
      id: `profile-${Date.now()}`,
      name: name.trim(),
      relation,
      age: age.trim(),
      gender,
      allergies: allergies.trim() || "None",
      chronic_diseases: chronicDiseases.trim() || "None",
      recent_medical_history: recentHistory.trim() || "None",
    };
    onSaveProfile(newProfile);
    onSelectProfile(newProfile);
    resetForm();
    setShowAddForm(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-lg max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-base font-semibold text-gray-900 dark:text-white">
                Family Health Locker
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Local-first caregiver profiles for one-tap form fill
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Family Health Locker"
            className="p-2 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {profiles.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  Saved Profiles
                </span>
                {activeProfileId && (
                  <button
                    type="button"
                    onClick={() => onSelectProfile(null)}
                    className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Clear active
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {profiles.map((p) => {
                  const isActive = p.id === activeProfileId;
                  return (
                    <div
                      key={p.id}
                      className={cn(
                        "flex items-start justify-between gap-3 rounded-xl border p-3 transition-colors",
                        isActive
                          ? "border-blue-500 bg-blue-50/70 dark:bg-blue-950/30"
                          : "border-gray-200 dark:border-gray-700 bg-gray-50/50 dark:bg-gray-800/40"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProfile(p);
                          onClose();
                        }}
                        className="flex-1 text-left min-w-0"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-gray-900 dark:text-white">
                            {p.name}
                          </span>
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200">
                            {p.relation}
                          </span>
                          <span className="text-xs text-gray-500 dark:text-gray-400">
                            {p.age}y · {p.gender}
                          </span>
                          {isActive && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                              <UserCheck className="h-3.5 w-3.5" /> Active
                            </span>
                          )}
                        </div>
                        <div className="mt-1 text-xs text-gray-600 dark:text-gray-300 space-y-0.5">
                          {p.allergies && p.allergies !== "None" && (
                            <div>Allergies: {p.allergies}</div>
                          )}
                          {p.chronic_diseases && p.chronic_diseases !== "None" && (
                            <div>Conditions: {p.chronic_diseases}</div>
                          )}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProfile(p.id)}
                        aria-label={`Delete ${p.name}`}
                        className="p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 flex-shrink-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {!showAddForm ? (
            <button
              type="button"
              onClick={() => setShowAddForm(true)}
              className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-dashed border-blue-400 dark:border-blue-600 text-blue-600 dark:text-blue-400 text-sm font-medium py-2.5 hover:bg-blue-50/50 dark:hover:bg-blue-950/20"
            >
              <Plus className="h-4 w-4" />
              <span>Add Family Member Profile</span>
            </button>
          ) : (
            <form
              onSubmit={handleCreate}
              className="space-y-3 rounded-xl border border-gray-200 dark:border-gray-700 p-3.5 bg-gray-50/70 dark:bg-gray-800/50"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                  New Caregiver Profile
                </span>
                {profiles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="text-xs text-gray-500 hover:underline"
                  >
                    Cancel
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  placeholder="Name (e.g. Aarav, Mom)"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="min-h-[42px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 text-sm text-gray-900 dark:text-white"
                />
                <input
                  type="number"
                  min={0}
                  max={120}
                  placeholder="Age (years)"
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  className="min-h-[42px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 text-sm text-gray-900 dark:text-white"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {RELATIONS.map((rel) => (
                  <button
                    key={rel}
                    type="button"
                    onClick={() => setRelation(rel)}
                    className={cn(
                      "px-2.5 py-1.5 rounded-lg text-xs font-medium border",
                      relation === rel
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600"
                    )}
                  >
                    {rel}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2">
                {GENDERS.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGender(g)}
                    className={cn(
                      "min-h-[40px] rounded-lg text-xs font-medium border",
                      gender === g
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600"
                    )}
                  >
                    {g}
                  </button>
                ))}
              </div>

              <input
                type="text"
                placeholder="Allergies (e.g. Penicillin, Dust, or None)"
                value={allergies}
                onChange={(e) => setAllergies(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 text-sm text-gray-900 dark:text-white"
              />
              <input
                type="text"
                placeholder="Chronic diseases (e.g. Asthma, Diabetes, or None)"
                value={chronicDiseases}
                onChange={(e) => setChronicDiseases(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 text-sm text-gray-900 dark:text-white"
              />
              <input
                type="text"
                placeholder="Recent medical history (optional)"
                value={recentHistory}
                onChange={(e) => setRecentHistory(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 text-sm text-gray-900 dark:text-white"
              />

              {error && (
                <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
              )}

              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold py-2.5"
              >
                Save & Set Active
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
