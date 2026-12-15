import { PatientDetailsData } from "@/components/PatientDetailsForm";
import { MedicineSafetyItem } from "@/components/MedicineSafetyCard";
import { MedicineScanResult } from "@/components/MedicineScanCard";
import { VisualAssessmentResult } from "@/components/VisualAssessmentCard";

export interface TopicShiftInfo {
  relation: "related_followup" | "related_new_symptom" | "unrelated_topic";
  is_unrelated: boolean;
  previous_topic?: string;
  new_topic?: string;
  suggested_title?: string;
  reason?: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  is_pinned: boolean;
  patient_profile?: Partial<PatientDetailsData>;
  summary?: string;
  created_at: string;
  updated_at: string;
  last_message_preview?: string | null;
}

export interface PersistedMessageMetadata {
  medicines?: string[];
  medicineSafety?: MedicineSafetyItem[];
  scanResult?: MedicineScanResult;
  visualAssessment?: VisualAssessmentResult;
  topicShift?: TopicShiftInfo;
  isMedicalConsultation?: boolean;
  consultationSymptom?: string;
  consultationDetails?: Partial<PatientDetailsData>;
  currentLanguage?: "en" | "hi" | "mr";
  translatedContent?: {
    en?: string;
    hi?: string;
    mr?: string;
  };
  formRequest?: {
    originalSymptom: string;
    extractedVariables?: Partial<PatientDetailsData>;
    isSubmitted?: boolean;
    submittedValues?: PatientDetailsData;
  };
}

export interface PersistedMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  metadata?: PersistedMessageMetadata;
  created_at: string;
}

export interface ConversationRecord extends ConversationSummary {
  messages: PersistedMessage[];
}

type TokenGetter = () => Promise<string | null>;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | undefined | null): boolean {
  return Boolean(value && UUID_REGEX.test(value));
}

async function authHeaders(
  getToken: TokenGetter,
  extra: Record<string, string> = {}
): Promise<Record<string, string>> {
  const token = await getToken();
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

export async function listConversations(
  getToken: TokenGetter,
  search?: string
): Promise<ConversationSummary[]> {
  const params = new URLSearchParams();
  if (search && search.trim()) {
    params.set("q", search.trim());
  }
  const qs = params.toString();
  const res = await fetch(`/api/conversations${qs ? `?${qs}` : ""}`, {
    method: "GET",
    headers: await authHeaders(getToken),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch conversations (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data.conversations) ? data.conversations : [];
}

export async function createConversation(
  getToken: TokenGetter,
  title = "New Consultation",
  patientProfile?: Partial<PatientDetailsData>,
  initialMessages?: Array<{
    role: "user" | "assistant";
    content: string;
    metadata?: PersistedMessageMetadata;
  }>
): Promise<ConversationSummary> {
  const res = await fetch("/api/conversations", {
    method: "POST",
    headers: await authHeaders(getToken),
    body: JSON.stringify({
      title,
      patient_profile: patientProfile || {},
      ...(initialMessages?.length ? { initial_messages: initialMessages } : {}),
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed to create conversation (${res.status})`);
  }
  const data = await res.json();
  return data.conversation;
}

export async function getConversation(
  getToken: TokenGetter,
  conversationId: string
): Promise<ConversationRecord> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
    method: "GET",
    headers: await authHeaders(getToken),
  });
  if (!res.ok) {
    throw new Error(`Failed to load conversation (${res.status})`);
  }
  const data = await res.json();
  return data.conversation;
}

export async function updateConversation(
  getToken: TokenGetter,
  conversationId: string,
  patch: {
    title?: string;
    is_pinned?: boolean;
    patient_profile?: Partial<PatientDetailsData>;
  }
): Promise<ConversationSummary> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
    method: "PATCH",
    headers: await authHeaders(getToken),
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    throw new Error(`Failed to update conversation (${res.status})`);
  }
  const data = await res.json();
  return data.conversation;
}

export async function deleteConversation(
  getToken: TokenGetter,
  conversationId: string
): Promise<void> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
    method: "DELETE",
    headers: await authHeaders(getToken),
  });
  if (!res.ok) {
    throw new Error(`Failed to delete conversation (${res.status})`);
  }
}

export async function patchMessageMetadata(
  getToken: TokenGetter,
  conversationId: string,
  messageId: string,
  metadata: Partial<PersistedMessageMetadata>
): Promise<void> {
  if (!isUuid(conversationId) || !isUuid(messageId)) return;
  await fetch(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
    {
      method: "PATCH",
      headers: await authHeaders(getToken),
      body: JSON.stringify({ metadata }),
    }
  );
}
