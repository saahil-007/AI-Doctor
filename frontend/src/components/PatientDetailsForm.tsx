import React, { useState } from "react";
import { cn } from "@/lib/utils";
import { Check, ChevronDown, ChevronUp, ClipboardList, Send, Users } from "lucide-react";
import { FamilyProfile } from "@/lib/familyLocker";

export interface PatientDetailsData {
  age: string;
  gender: string;
  symptoms_duration: string;
  recent_medical_history: string;
  allergies: string;
  chronic_diseases: string;
  symptom_specifications: string;
  more_details: string;
}

interface PatientDetailsFormProps {
  initialValues?: Partial<PatientDetailsData>;
  originalSymptom: string;
  isSubmitted?: boolean;
  submittedValues?: PatientDetailsData;
  isLoading?: boolean;
  familyProfiles?: FamilyProfile[];
  activeProfileId?: string | null;
  onSaveFamilyProfile?: (profile: FamilyProfile) => void;
  onSubmit: (data: PatientDetailsData) => void;
}

const AGE_PRESETS = [
  { label: "Child (1-12)", value: "8" },
  { label: "Teen (13-19)", value: "16" },
  { label: "Adult (20-40)", value: "28" },
  { label: "Middle-aged (41-60)", value: "50" },
  { label: "Senior (60+)", value: "65" },
];

const GENDER_OPTIONS = ["Male", "Female", "Other"];

const DURATION_OPTIONS = [
  "Today",
  "1-2 days",
  "3-5 days",
  "1 week+",
  "2 weeks+",
  "1 month+",
];

const ALLERGY_OPTIONS = [
  "None",
  "Dust / Pollen",
  "Penicillin / Drugs",
  "Food allergies",
];

const CHRONIC_OPTIONS = [
  "None",
  "Diabetes",
  "Hypertension",
  "Asthma",
  "Thyroid",
];

const HISTORY_OPTIONS = [
  "None",
  "Recent cold / fever",
  "Recent surgery",
  "Currently on medication",
];

const SEVERITY_OPTIONS = ["Mild", "Moderate", "Severe"];

export function PatientDetailsForm({
  initialValues,
  originalSymptom,
  isSubmitted = false,
  submittedValues,
  isLoading = false,
  familyProfiles = [],
  activeProfileId = null,
  onSaveFamilyProfile,
  onSubmit,
}: PatientDetailsFormProps) {
  const activeProfile = familyProfiles.find((p) => p.id === activeProfileId);

  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(
    activeProfile?.id ?? null
  );
  const [age, setAge] = useState(initialValues?.age || activeProfile?.age || "");
  const [gender, setGender] = useState(
    initialValues?.gender || activeProfile?.gender || ""
  );
  const [symptomsDuration, setSymptomsDuration] = useState(
    initialValues?.symptoms_duration ?? ""
  );
  const [allergies, setAllergies] = useState(
    initialValues?.allergies || activeProfile?.allergies || ""
  );
  const [chronicDiseases, setChronicDiseases] = useState(
    initialValues?.chronic_diseases || activeProfile?.chronic_diseases || ""
  );
  const [recentHistory, setRecentHistory] = useState(
    initialValues?.recent_medical_history ||
      activeProfile?.recent_medical_history ||
      ""
  );
  const [symptomSpecs, setSymptomSpecs] = useState(
    initialValues?.symptom_specifications ?? ""
  );
  const [moreDetails, setMoreDetails] = useState(
    initialValues?.more_details ?? ""
  );
  const [saveToLocker, setSaveToLocker] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [showOptional, setShowOptional] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyFamilyProfile = (profile: FamilyProfile) => {
    setSelectedProfileId(profile.id);
    setAge(profile.age);
    setGender(profile.gender);
    setAllergies(profile.allergies === "None" ? "" : profile.allergies);
    setChronicDiseases(
      profile.chronic_diseases === "None" ? "" : profile.chronic_diseases
    );
    setRecentHistory(
      profile.recent_medical_history === "None"
        ? ""
        : profile.recent_medical_history
    );
    setError(null);
  };

  if (isSubmitted && submittedValues) {
    const summaryItems = [
      { label: "Age", value: submittedValues.age },
      { label: "Gender", value: submittedValues.gender },
      { label: "Duration", value: submittedValues.symptoms_duration },
      submittedValues.allergies &&
      submittedValues.allergies !== "None reported" &&
      submittedValues.allergies !== "None"
        ? { label: "Allergies", value: submittedValues.allergies }
        : null,
      submittedValues.chronic_diseases &&
      submittedValues.chronic_diseases !== "None reported" &&
      submittedValues.chronic_diseases !== "None"
        ? { label: "Conditions", value: submittedValues.chronic_diseases }
        : null,
      submittedValues.recent_medical_history &&
      submittedValues.recent_medical_history !== "None reported" &&
      submittedValues.recent_medical_history !== "None"
        ? { label: "History", value: submittedValues.recent_medical_history }
        : null,
      submittedValues.symptom_specifications &&
      submittedValues.symptom_specifications !== "None reported"
        ? { label: "Severity/Notes", value: submittedValues.symptom_specifications }
        : null,
    ].filter(Boolean) as { label: string; value: string }[];

    return (
      <div className="mt-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 sm:p-4">
        <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 text-xs sm:text-sm font-semibold mb-2">
          <Check className="h-4 w-4 flex-shrink-0" />
          <span>Patient details submitted</span>
        </div>
        <div className="flex flex-wrap gap-1.5 sm:gap-2">
          {summaryItems.map((item) => (
            <span
              key={item.label}
              className="inline-flex items-center gap-1 rounded-lg bg-white dark:bg-gray-800 border border-emerald-200 dark:border-emerald-800 px-2.5 py-1 text-xs text-gray-700 dark:text-gray-200"
            >
              <span className="font-medium text-gray-500 dark:text-gray-400">
                {item.label}:
              </span>
              <span className="font-semibold">{item.value}</span>
            </span>
          ))}
        </div>
      </div>
    );
  }

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!age.trim()) {
      setError("Please enter or select the patient's age.");
      return;
    }
    if (!gender.trim()) {
      setError("Please select the patient's gender.");
      return;
    }
    if (!symptomsDuration.trim()) {
      setError("Please select or enter how long the symptoms have lasted.");
      return;
    }
    setError(null);

    if (saveToLocker && onSaveFamilyProfile && newProfileName.trim()) {
      onSaveFamilyProfile({
        id: `profile-${Date.now()}`,
        name: newProfileName.trim(),
        relation: "Other",
        age: age.trim(),
        gender: gender.trim(),
        allergies: allergies.trim() || "None",
        chronic_diseases: chronicDiseases.trim() || "None",
        recent_medical_history: recentHistory.trim() || "None",
      });
    }

    onSubmit({
      age: age.trim(),
      gender: gender.trim(),
      symptoms_duration: symptomsDuration.trim(),
      recent_medical_history: recentHistory.trim() || "None reported",
      allergies: allergies.trim() || "None reported",
      chronic_diseases: chronicDiseases.trim() || "None reported",
      symptom_specifications: symptomSpecs.trim() || originalSymptom,
      more_details: moreDetails.trim() || "None reported",
    });
  };

  return (
    <form
      onSubmit={handleFormSubmit}
      className="mt-3 w-full rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50/90 dark:bg-gray-800/80 p-3.5 sm:p-5 space-y-4"
    >
      <div className="flex items-center gap-2 border-b border-gray-200 dark:border-gray-700 pb-2.5">
        <ClipboardList className="h-4 w-4 text-blue-600 dark:text-blue-400 flex-shrink-0" />
        <span className="text-xs sm:text-sm font-semibold text-gray-800 dark:text-gray-100">
          Patient Details
        </span>
        <span className="ml-auto text-[11px] text-gray-500 dark:text-gray-400">
          * Required
        </span>
      </div>

      {/* One-Tap Family Health Locker Auto-Fill */}
      {familyProfiles.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500 dark:text-gray-400">
            <Users className="h-3.5 w-3.5 text-blue-500" />
            <span>Quick-fill from Family Health Locker:</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {familyProfiles.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyFamilyProfile(p)}
                className={cn(
                  "px-2.5 py-1 rounded-full text-xs font-medium border transition-colors",
                  selectedProfileId === p.id
                    ? "bg-blue-600 text-white border-blue-600"
                    : "bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"
                )}
              >
                {p.name} ({p.age}y)
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Age */}
      <div className="space-y-2">
        <label
          htmlFor="patient-age"
          className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-200"
        >
          Age <span className="text-red-500">*</span>
        </label>
        <input
          id="patient-age"
          type="number"
          min={0}
          max={120}
          inputMode="numeric"
          placeholder="Enter age in years (e.g. 28)"
          value={age}
          onChange={(e) => {
            setAge(e.target.value);
            if (error) setError(null);
          }}
          className="w-full min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-base sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <div className="flex flex-wrap gap-1.5">
          {AGE_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setAge(preset.value);
                if (error) setError(null);
              }}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors min-h-[40px] sm:min-h-[34px]",
                age === preset.value
                  ? "bg-blue-600 text-white border-blue-600"
                  : "bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"
              )}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Gender */}
      <div className="space-y-2">
        <span className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-200">
          Gender <span className="text-red-500">*</span>
        </span>
        <div className="grid grid-cols-3 gap-2">
          {GENDER_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => {
                setGender(option);
                if (error) setError(null);
              }}
              className={cn(
                "min-h-[44px] rounded-lg text-xs sm:text-sm font-medium border transition-colors px-2 py-2",
                gender.toLowerCase() === option.toLowerCase()
                  ? "bg-blue-600 text-white border-blue-600 shadow-sm"
                  : "bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"
              )}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      {/* Symptoms Duration */}
      <div className="space-y-2">
        <label
          htmlFor="symptoms-duration"
          className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-200"
        >
          Symptoms Duration <span className="text-red-500">*</span>
        </label>
        <div className="flex flex-wrap gap-1.5">
          {DURATION_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => {
                setSymptomsDuration(opt);
                if (error) setError(null);
              }}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors min-h-[40px] sm:min-h-[36px]",
                symptomsDuration.toLowerCase() === opt.toLowerCase()
                  ? "bg-blue-600 text-white border-blue-600"
                  : "bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"
              )}
            >
              {opt}
            </button>
          ))}
        </div>
        <input
          id="symptoms-duration"
          type="text"
          placeholder="Or type exact duration (e.g. 4 days)"
          value={symptomsDuration}
          onChange={(e) => {
            setSymptomsDuration(e.target.value);
            if (error) setError(null);
          }}
          className="w-full min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-base sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      {/* Optional Health Details Toggle */}
      <div className="pt-1">
        <button
          type="button"
          onClick={() => setShowOptional((prev) => !prev)}
          className="w-full flex items-center justify-between rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2.5 text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors min-h-[42px]"
        >
          <span>Optional Health Details (Allergies, History, Severity)</span>
          {showOptional ? (
            <ChevronUp className="h-4 w-4 flex-shrink-0" />
          ) : (
            <ChevronDown className="h-4 w-4 flex-shrink-0" />
          )}
        </button>

        {showOptional && (
          <div className="mt-3 space-y-4 pt-2 border-t border-gray-200 dark:border-gray-700">
            {/* Allergies */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                Allergies
              </label>
              <div className="flex flex-wrap gap-1.5">
                {ALLERGY_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setAllergies(opt)}
                    className={cn(
                      "px-3 py-1.5 rounded-lg text-xs border transition-colors min-h-[40px] sm:min-h-[32px]",
                      allergies === opt
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600"
                    )}
                  >
                    {opt}
                  </button>
                ))}
              </div>
              <input
                type="text"
                placeholder="Other allergies (optional)"
                value={allergies}
                onChange={(e) => setAllergies(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-base sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Chronic Diseases */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                Chronic Diseases
              </label>
              <div className="flex flex-wrap gap-1.5">
                {CHRONIC_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setChronicDiseases(opt)}
                    className={cn(
                      "px-3 py-1.5 rounded-lg text-xs border transition-colors min-h-[40px] sm:min-h-[32px]",
                      chronicDiseases === opt
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600"
                    )}
                  >
                    {opt}
                  </button>
                ))}
              </div>
              <input
                type="text"
                placeholder="Other chronic conditions (optional)"
                value={chronicDiseases}
                onChange={(e) => setChronicDiseases(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-base sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Recent Medical History */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                Recent Medical History
              </label>
              <div className="flex flex-wrap gap-1.5">
                {HISTORY_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setRecentHistory(opt)}
                    className={cn(
                      "px-3 py-1.5 rounded-lg text-xs border transition-colors min-h-[40px] sm:min-h-[32px]",
                      recentHistory === opt
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600"
                    )}
                  >
                    {opt}
                  </button>
                ))}
              </div>
              <input
                type="text"
                placeholder="Recent illness, surgery, or medications (optional)"
                value={recentHistory}
                onChange={(e) => setRecentHistory(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-base sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Symptom Specifications / Severity */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                Symptom Severity & Specifications
              </label>
              <div className="flex flex-wrap gap-1.5">
                {SEVERITY_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setSymptomSpecs(opt)}
                    className={cn(
                      "px-3 py-1.5 rounded-lg text-xs border transition-colors min-h-[40px] sm:min-h-[32px]",
                      symptomSpecs === opt
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600"
                    )}
                  >
                    {opt}
                  </button>
                ))}
              </div>
              <input
                type="text"
                placeholder="Additional symptom details (e.g. fever 101°F, dry cough)"
                value={symptomSpecs}
                onChange={(e) => setSymptomSpecs(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-base sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* More Details */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                More Details
              </label>
              <textarea
                rows={2}
                placeholder="Any other relevant information..."
                value={moreDetails}
                onChange={(e) => setMoreDetails(e.target.value)}
                className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-base sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
              />
            </div>
          </div>
        )}
      </div>

      {onSaveFamilyProfile && (
        <div className="space-y-2 pt-1">
          <label className="flex items-center gap-2.5 min-h-[40px] text-xs text-gray-700 dark:text-gray-300 cursor-pointer">
            <input
              type="checkbox"
              checked={saveToLocker}
              onChange={(e) => setSaveToLocker(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            <span>Save details as a new Family Health Locker profile</span>
          </label>
          {saveToLocker && (
            <input
              type="text"
              placeholder="Profile name (e.g. Aarav, Mom, Self)"
              value={newProfileName}
              onChange={(e) => setNewProfileName(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 text-base sm:text-sm text-gray-900 dark:text-white"
            />
          )}
        </div>
      )}

      {error && (
        <p className="text-xs font-medium text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={isLoading}
        className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-sm py-2.5 px-4 shadow-sm transition-colors"
      >
        <Send className="h-4 w-4" />
        <span>{isLoading ? "Generating Medical Advice..." : "Get Medical Advice"}</span>
      </button>
    </form>
  );
}
