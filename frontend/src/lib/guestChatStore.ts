import { PatientDetailsData } from "@/components/PatientDetailsForm";
import {
  ConversationRecord,
  ConversationSummary,
  PersistedMessage,
} from "@/lib/chatApi";

const GUEST_THREADS_KEY = "ai_doctor_guest_threads_v1";
const LEGACY_HISTORY_KEY = "ai_doctor_chat_history_v1";
const LEGACY_PROFILE_KEY = "ai_doctor_consultation_ctx_v1";

export function generateLocalId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `guest-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function deriveGuestTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New Consultation";
  return cleaned.length > 48 ? `${cleaned.slice(0, 45).trimEnd()}...` : cleaned;
}

function readAllThreads(): ConversationRecord[] {
  try {
    const raw = localStorage.getItem(GUEST_THREADS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }

    // One-time migration from legacy single-chat localStorage key
    const legacyRaw = localStorage.getItem(LEGACY_HISTORY_KEY);
    if (legacyRaw) {
      const legacyMsgs = JSON.parse(legacyRaw);
      if (Array.isArray(legacyMsgs) && legacyMsgs.length > 1) {
        let legacyProfile: Partial<PatientDetailsData> = {};
        try {
          const pRaw = localStorage.getItem(LEGACY_PROFILE_KEY);
          if (pRaw) legacyProfile = JSON.parse(pRaw);
        } catch {
          // Ignore
        }
        const firstUserMsg = legacyMsgs.find(
          (m: { role?: string; content?: string }) => m.role === "user" && m.content
        );
        const now = new Date().toISOString();
        const convId = generateLocalId();
        const migrated: ConversationRecord = {
          id: convId,
          title: firstUserMsg ? deriveGuestTitle(firstUserMsg.content) : "Previous Consultation",
          is_pinned: false,
          patient_profile: legacyProfile,
          created_at: now,
          updated_at: now,
          messages: legacyMsgs.map((m: Record<string, unknown>) => ({
            id: String(m.id || generateLocalId()),
            conversation_id: convId,
            role: m.role === "user" ? "user" : "assistant",
            content: String(m.content || ""),
            created_at: now,
            metadata: {
              currentLanguage: (m.currentLanguage as "en" | "hi" | "mr") || "en",
              translatedContent: m.translatedContent as Record<string, string> | undefined,
              formRequest: m.formRequest as PersistedMessage["metadata"] extends infer T
                ? T extends { formRequest?: infer F }
                  ? F
                  : undefined
                : undefined,
              medicines: m.medicines as string[] | undefined,
              medicineSafety: m.medicineSafety as PersistedMessage["metadata"] extends infer T
                ? T extends { medicineSafety?: infer S }
                  ? S
                  : undefined
                : undefined,
              isMedicalConsultation: Boolean(m.isMedicalConsultation),
              consultationSymptom: m.consultationSymptom as string | undefined,
              consultationDetails: m.consultationDetails as Partial<PatientDetailsData> | undefined,
            },
          })),
        };
        writeAllThreads([migrated]);
        localStorage.removeItem(LEGACY_HISTORY_KEY);
        localStorage.removeItem(LEGACY_PROFILE_KEY);
        return [migrated];
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return [];
}

function writeAllThreads(threads: ConversationRecord[]): void {
  try {
    // Keep up to 100 most recent threads to avoid hitting localStorage quota
    const capped = threads.slice(0, 100);
    localStorage.setItem(GUEST_THREADS_KEY, JSON.stringify(capped));
  } catch {
    // Ignore quota errors
  }
}

function sortThreads<T extends ConversationSummary>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
    return (
      new Date(b.updated_at || b.created_at).getTime() -
      new Date(a.updated_at || a.created_at).getTime()
    );
  });
}

function toSummary(record: ConversationRecord): ConversationSummary {
  const lastMsg = record.messages[record.messages.length - 1];
  return {
    id: record.id,
    title: record.title,
    is_pinned: record.is_pinned,
    patient_profile: record.patient_profile,
    summary: record.summary,
    created_at: record.created_at,
    updated_at: record.updated_at,
    last_message_preview: lastMsg ? lastMsg.content.slice(0, 120) : null,
  };
}

export function listGuestConversations(search?: string): ConversationSummary[] {
  const threads = readAllThreads();
  const q = (search || "").trim().toLowerCase();
  const filtered = q
    ? threads.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.messages.some((m) => m.content.toLowerCase().includes(q))
      )
    : threads;
  return sortThreads(filtered).map(toSummary);
}

export function getGuestConversation(id: string): ConversationRecord | null {
  const threads = readAllThreads();
  return threads.find((t) => t.id === id) || null;
}

export function upsertGuestConversation(
  id: string,
  messages: PersistedMessage[],
  patientProfile?: Partial<PatientDetailsData> | null,
  titleOverride?: string,
  summaryOverride?: string
): ConversationSummary {
  const threads = readAllThreads();
  const now = new Date().toISOString();
  const existingIdx = threads.findIndex((t) => t.id === id);

  const firstUserMsg = messages.find((m) => m.role === "user" && m.content.trim());
  const existing = existingIdx >= 0 ? threads[existingIdx] : null;

  let resolvedTitle = existing?.title || "New Consultation";
  if (titleOverride && titleOverride.trim()) {
    resolvedTitle = titleOverride.trim().slice(0, 120);
  } else if (
    (!existing || existing.title === "New Consultation") &&
    firstUserMsg
  ) {
    resolvedTitle = deriveGuestTitle(firstUserMsg.content);
  }

  const nextRecord: ConversationRecord = {
    id,
    title: resolvedTitle,
    is_pinned: existing?.is_pinned ?? false,
    patient_profile:
      patientProfile !== undefined
        ? patientProfile || {}
        : existing?.patient_profile || {},
    summary:
      summaryOverride !== undefined && summaryOverride.trim()
        ? summaryOverride.trim()
        : existing?.summary || "",
    created_at: existing?.created_at || now,
    updated_at: now,
    messages,
  };

  if (existingIdx >= 0) {
    threads[existingIdx] = nextRecord;
  } else {
    threads.unshift(nextRecord);
  }

  writeAllThreads(sortThreads(threads));
  return toSummary(nextRecord);
}

export function updateGuestConversation(
  id: string,
  patch: {
    title?: string;
    is_pinned?: boolean;
    patient_profile?: Partial<PatientDetailsData>;
    summary?: string;
  }
): ConversationSummary | null {
  const threads = readAllThreads();
  const idx = threads.findIndex((t) => t.id === id);
  if (idx < 0) return null;

  const current = threads[idx];
  const updated: ConversationRecord = {
    ...current,
    ...(patch.title !== undefined && patch.title.trim()
      ? { title: patch.title.trim().slice(0, 120) }
      : {}),
    ...(patch.is_pinned !== undefined ? { is_pinned: patch.is_pinned } : {}),
    ...(patch.patient_profile !== undefined
      ? {
          patient_profile: {
            ...(current.patient_profile || {}),
            ...patch.patient_profile,
          },
        }
      : {}),
    ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
    updated_at: new Date().toISOString(),
  };

  threads[idx] = updated;
  writeAllThreads(sortThreads(threads));
  return toSummary(updated);
}

export function deleteGuestConversation(id: string): void {
  const threads = readAllThreads().filter((t) => t.id !== id);
  writeAllThreads(threads);
}
