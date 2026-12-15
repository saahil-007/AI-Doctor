import { useState, useRef, useCallback, useEffect } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Sidebar, SidebarBody, SidebarLink } from "@/components/ui/sidebar";
import { LayoutDashboard, MessageSquare, Settings, Bot, Volume2, VolumeX, ArrowLeftRight, Sparkles, ScanLine, Users, RotateCcw, Loader2, Stethoscope, Split, Link2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { AIInput } from "@/components/ui/ai-input";
import { useToast } from "@/hooks/use-toast";
import { PatientDetailsForm, PatientDetailsData } from "@/components/PatientDetailsForm";
import { HighlightedMedicalText } from "@/components/HighlightedMedicalText";
import { MedicineSafetyCard, MedicineSafetyItem } from "@/components/MedicineSafetyCard";
import { MedicineScanCard, MedicineScanResult } from "@/components/MedicineScanCard";
import { VisualAssessmentCard, VisualAssessmentResult } from "@/components/VisualAssessmentCard";
import { RedFlagEscalationCard } from "@/components/RedFlagEscalationCard";
import { FamilyLockerModal } from "@/components/FamilyLockerModal";
import { ChatHistorySidebar } from "@/components/ChatHistorySidebar";
import { OptionalSignInPill, SidebarAccountControl, useAppAuth } from "@/lib/clerkAuth";
import {
  DEFAULT_HELPLINES_FALLBACK,
  RegionHelplinesData,
  buildNearbyDoctorUrl,
  fetchRegionHelplines,
  requestPreciseRegionHelplines,
} from "@/lib/regionHelplines";
import {
  ConversationSummary,
  PersistedMessage,
  TopicShiftInfo,
  createConversation,
  deleteConversation,
  getConversation,
  isUuid,
  listConversations,
  patchMessageMetadata,
  updateConversation,
} from "@/lib/chatApi";
import {
  deleteGuestConversation,
  generateLocalId,
  getGuestConversation,
  listGuestConversations,
  updateGuestConversation,
  upsertGuestConversation,
} from "@/lib/guestChatStore";
import {
  FamilyProfile,
  loadFamilyProfiles,
  upsertFamilyProfile,
  deleteFamilyProfile,
  getActiveProfileId,
  setActiveProfileId,
} from "@/lib/familyLocker";

interface FormRequestState {
  originalSymptom: string;
  extractedVariables?: Partial<PatientDetailsData>;
  isSubmitted?: boolean;
  submittedValues?: PatientDetailsData;
}

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  translatedContent?: {
    en?: string;
    hi?: string;
    mr?: string;
  };
  currentLanguage?: 'en' | 'hi' | 'mr';
  formRequest?: FormRequestState;
  isStreaming?: boolean;
  statusLabel?: string;
  medicines?: string[];
  medicineSafety?: MedicineSafetyItem[];
  scanResult?: MedicineScanResult;
  visualAssessment?: VisualAssessmentResult;
  topicShift?: TopicShiftInfo;
  attachedImageUrl?: string;
  isMedicalConsultation?: boolean;
  consultationSymptom?: string;
  consultationDetails?: Partial<PatientDetailsData>;
}

const SESSION_ID_KEY = "ai_doctor_session_id_v1";

const DEFAULT_WELCOME_MESSAGE: Message = {
  id: "1",
  role: "assistant",
  content: "Hello, I am Dr. Vaani, your Personal AI Doctor. I'm here to provide you with caring medical assistance. How can I help you today?",
  currentLanguage: 'en',
};

function getOrCreateSessionId(): string {
  try {
    const existing = localStorage.getItem(SESSION_ID_KEY);
    if (existing) return existing;
    const created = `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(SESSION_ID_KEY, created);
    return created;
  } catch {
    return "default_user";
  }
}

const THINKING_LABELS = [
  "Thinking...",
  "Analyzing your symptoms...",
  "Brainstorming safe remedies...",
  "Checking medicine compatibility...",
  "Preparing your care plan...",
];

const SKIP_SIGNIN_KEY = "ai_doctor_skipped_signin_v1";

function toPersistedMessages(convId: string, items: Message[]): PersistedMessage[] {
  const now = new Date().toISOString();
  return items
    .filter((m) => !m.isStreaming)
    .map((m) => ({
      id: m.id,
      conversation_id: convId,
      role: m.role,
      content: m.content,
      created_at: now,
      metadata: {
        currentLanguage: m.currentLanguage || "en",
        translatedContent: m.translatedContent,
        formRequest: m.formRequest,
        medicines: m.medicines,
        medicineSafety: m.medicineSafety,
        scanResult: m.scanResult,
        visualAssessment: m.visualAssessment,
        topicShift: m.topicShift,
        isMedicalConsultation: m.isMedicalConsultation,
        consultationSymptom: m.consultationSymptom,
        consultationDetails: m.consultationDetails,
      },
    }));
}

function mapPersistedMessage(item: PersistedMessage): Message {
  const meta = item.metadata || {};
  return {
    id: item.id,
    role: item.role,
    content: item.content,
    currentLanguage: meta.currentLanguage || "en",
    translatedContent: meta.translatedContent,
    formRequest: meta.formRequest,
    medicines: meta.medicines,
    medicineSafety: meta.medicineSafety,
    scanResult: meta.scanResult,
    visualAssessment: meta.visualAssessment,
    topicShift: meta.topicShift,
    isMedicalConsultation: meta.isMedicalConsultation,
    consultationSymptom: meta.consultationSymptom,
    consultationDetails: meta.consultationDetails,
  };
}

export default function Chat() {
  const { conversationId: routeConversationId } = useParams<{ conversationId?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { clerkEnabled, isLoaded: isAuthLoaded, isSignedIn, getToken } = useAppAuth();

  const [sessionId, setSessionId] = useState<string>(() => getOrCreateSessionId());
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    routeConversationId || null
  );
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [isLoadingConversations, setIsLoadingConversations] = useState(false);
  const [isLoadingThread, setIsLoadingThread] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [skippedSignIn, setSkippedSignIn] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SKIP_SIGNIN_KEY) === "true";
    } catch {
      return false;
    }
  });
  const justCreatedConvIdRef = useRef<string | null>(null);
  const handledScannerHandoffRef = useRef<boolean>(false);

  const [messages, setMessages] = useState<Message[]>([DEFAULT_WELCOME_MESSAGE]);
  const [consultationProfile, setConsultationProfile] = useState<Partial<PatientDetailsData> | null>(null);
  const [memorySummary, setMemorySummary] = useState<string>("");
  const [regionData, setRegionData] = useState<RegionHelplinesData>(DEFAULT_HELPLINES_FALLBACK);
  const [isUpdatingLocation, setIsUpdatingLocation] = useState(false);
  const [familyProfiles, setFamilyProfiles] = useState<FamilyProfile[]>(() => loadFamilyProfiles());
  const [activeProfileId, setActiveProfileIdState] = useState<string | null>(() => getActiveProfileId());
  const [showLockerModal, setShowLockerModal] = useState(false);
  const [open, setOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isMedicalConsultationLoading, setIsMedicalConsultationLoading] = useState(false);
  const [thinkingLabelIndex, setThinkingLabelIndex] = useState(0);
  const [translatingMessageId, setTranslatingMessageId] = useState<string | null>(null);
  const [movingTopicMsgId, setMovingTopicMsgId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchRegionHelplines().then((data) => {
      if (active && data) setRegionData(data);
    });
    return () => {
      active = false;
    };
  }, []);

  // Toast hook for notifications
  const { toast } = useToast();

  const handleRequestPreciseLocation = useCallback(async () => {
    setIsUpdatingLocation(true);
    try {
      const updated = await requestPreciseRegionHelplines();
      setRegionData(updated);
      toast({
        title: "Region helplines updated",
        description: `Showing live helplines & nearby doctors for ${updated.region_label}.`,
      });
    } finally {
      setIsUpdatingLocation(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!isMedicalConsultationLoading) {
      setThinkingLabelIndex(0);
      return;
    }
    const interval = setInterval(() => {
      setThinkingLabelIndex((prev) => (prev + 1) % THINKING_LABELS.length);
    }, 1600);
    return () => clearInterval(interval);
  }, [isMedicalConsultationLoading]);
  // State to track which message is currently being spoken
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  // Ref to keep track of the audio element
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // Cache for pre-fetched audio
  const audioCache = useRef(new Map<string, Blob>());
  // Ref to store available voices
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  // Ref for auto-scrolling chat messages
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  const handleSkipSignIn = () => {
    setSkippedSignIn(true);
    try {
      localStorage.setItem(SKIP_SIGNIN_KEY, "true");
    } catch {
      // Ignore
    }
  };

  // Persist multi-chat guest threads locally (including rolling memory summary) when signed out / skipped sign-up
  useEffect(() => {
    if (!isAuthLoaded || isSignedIn || !activeConversationId) return;
    if (messages.some((m) => m.isStreaming)) return;
    const hasUserMessage = messages.some((m) => m.role === "user");
    if (!hasUserMessage) return;

    upsertGuestConversation(
      activeConversationId,
      toPersistedMessages(activeConversationId, messages),
      consultationProfile,
      undefined,
      memorySummary
    );
    setConversations(listGuestConversations(searchQuery));
  }, [isAuthLoaded, isSignedIn, activeConversationId, messages, consultationProfile, memorySummary, searchQuery]);

  const refreshConversations = useCallback(
    async (query?: string) => {
      if (!isSignedIn) {
        setConversations(listGuestConversations(query));
        return;
      }
      setIsLoadingConversations(true);
      try {
        const items = await listConversations(getToken, query);
        setConversations(items);
      } catch (err) {
        console.warn("Could not fetch conversations:", err);
      } finally {
        setIsLoadingConversations(false);
      }
    },
    [isSignedIn, getToken]
  );

  // Load & search conversations (Neon when signed in, local guest store when signed out)
  useEffect(() => {
    if (!isAuthLoaded) return;
    const timer = setTimeout(() => {
      refreshConversations(searchQuery);
    }, isSignedIn && searchQuery ? 250 : 0);
    return () => clearTimeout(timer);
  }, [isAuthLoaded, isSignedIn, searchQuery, refreshConversations]);

  // Sync URL :conversationId with Neon (signed in) or local guest store (guest mode)
  useEffect(() => {
    if (!isAuthLoaded) return;

    if (!routeConversationId) {
      setActiveConversationId(null);
      setMessages([DEFAULT_WELCOME_MESSAGE]);
      setConsultationProfile(null);
      setMemorySummary("");
      return;
    }

    setActiveConversationId(routeConversationId);

    if (justCreatedConvIdRef.current === routeConversationId) {
      justCreatedConvIdRef.current = null;
      return;
    }

    if (!isSignedIn) {
      const localRecord = getGuestConversation(routeConversationId);
      if (localRecord) {
        const mapped = localRecord.messages.map(mapPersistedMessage);
        setMessages(mapped.length > 0 ? mapped : [DEFAULT_WELCOME_MESSAGE]);
        setMemorySummary(localRecord.summary || "");
        if (localRecord.patient_profile && Object.keys(localRecord.patient_profile).length > 0) {
          setConsultationProfile(localRecord.patient_profile);
        } else {
          setConsultationProfile(null);
        }
      } else {
        navigate("/chat", { replace: true });
      }
      return;
    }

    let cancelled = false;
    setIsLoadingThread(true);
    getConversation(getToken, routeConversationId)
      .then((record) => {
        if (cancelled) return;
        const mapped = record.messages.map(mapPersistedMessage);
        setMessages(mapped.length > 0 ? mapped : [DEFAULT_WELCOME_MESSAGE]);
        setMemorySummary(record.summary || "");
        if (record.patient_profile && Object.keys(record.patient_profile).length > 0) {
          setConsultationProfile(record.patient_profile);
        } else {
          setConsultationProfile(null);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Failed to load conversation:", err);
        toast({
          title: "Conversation unavailable",
          description: "Starting a fresh consultation instead.",
          variant: "destructive",
        });
        navigate("/chat", { replace: true });
      })
      .finally(() => {
        if (!cancelled) setIsLoadingThread(false);
      });

    return () => {
      cancelled = true;
    };
  }, [routeConversationId, isAuthLoaded, isSignedIn, getToken, navigate, toast]);

  const activeFamilyProfile = familyProfiles.find((p) => p.id === activeProfileId) || null;

  const handleSelectFamilyProfile = (profile: FamilyProfile | null) => {
    const nextId = profile?.id ?? null;
    setActiveProfileId(nextId);
    setActiveProfileIdState(nextId);
  };

  const handleSaveFamilyProfile = (profile: FamilyProfile) => {
    const updated = upsertFamilyProfile(profile);
    setFamilyProfiles(updated);
  };

  const handleDeleteFamilyProfile = (id: string) => {
    const updated = deleteFamilyProfile(id);
    setFamilyProfiles(updated);
    if (activeProfileId === id) {
      setActiveProfileIdState(null);
    }
  };

  const handleNewChat = () => {
    const newId = `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setSessionId(newId);
    setActiveConversationId(null);
    setMessages([DEFAULT_WELCOME_MESSAGE]);
    setConsultationProfile(null);
    setMemorySummary("");
    if (routeConversationId) {
      navigate("/chat");
    }
    if (window.innerWidth < 768) {
      setOpen(false);
    }
  };

  const handleSelectConversation = (id: string) => {
    if (id === activeConversationId) {
      if (window.innerWidth < 768) setOpen(false);
      return;
    }
    navigate(`/chat/${id}`);
    if (window.innerWidth < 768) {
      setOpen(false);
    }
  };

  const handleRenameConversation = async (id: string, newTitle: string) => {
    if (!isSignedIn) {
      updateGuestConversation(id, { title: newTitle });
      setConversations(listGuestConversations(searchQuery));
      return;
    }
    try {
      const updated = await updateConversation(getToken, id, { title: newTitle });
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? { ...c, title: updated.title } : c))
      );
    } catch {
      toast({
        title: "Rename failed",
        description: "Could not rename this conversation.",
        variant: "destructive",
      });
    }
  };

  const handleTogglePinConversation = async (id: string, isPinned: boolean) => {
    if (!isSignedIn) {
      updateGuestConversation(id, { is_pinned: isPinned });
      setConversations(listGuestConversations(searchQuery));
      return;
    }
    try {
      await updateConversation(getToken, id, { is_pinned: isPinned });
      await refreshConversations(searchQuery);
    } catch {
      toast({
        title: "Update failed",
        description: "Could not update pin status.",
        variant: "destructive",
      });
    }
  };

  const handleDeleteConversation = async (id: string) => {
    if (!isSignedIn) {
      deleteGuestConversation(id);
      setConversations(listGuestConversations(searchQuery));
      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMessages([DEFAULT_WELCOME_MESSAGE]);
        setConsultationProfile(null);
        setMemorySummary("");
        navigate("/chat", { replace: true });
      }
      return;
    }
    try {
      await deleteConversation(getToken, id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMessages([DEFAULT_WELCOME_MESSAGE]);
        setConsultationProfile(null);
        setMemorySummary("");
        navigate("/chat", { replace: true });
      }
    } catch {
      toast({
        title: "Delete failed",
        description: "Could not delete this conversation.",
        variant: "destructive",
      });
    }
  };

  const syncConversationFromResponse = useCallback(
    (newConvId?: string, newTitle?: string) => {
      if (!isSignedIn || !newConvId) return;
      if (newConvId !== activeConversationId) {
        justCreatedConvIdRef.current = newConvId;
        setActiveConversationId(newConvId);
        navigate(`/chat/${newConvId}`, { replace: true });
      }
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === newConvId);
        const nowIso = new Date().toISOString();
        if (exists) {
          return prev
            .map((c) =>
              c.id === newConvId
                ? { ...c, title: newTitle || c.title, updated_at: nowIso }
                : c
            )
            .sort((a, b) => {
              if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
              return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
            });
        }
        return [
          {
            id: newConvId,
            title: newTitle || "New Consultation",
            is_pinned: false,
            created_at: nowIso,
            updated_at: nowIso,
          },
          ...prev,
        ];
      });
    },
    [isSignedIn, activeConversationId, navigate]
  );

  const getEffectivePatientProfile = (): Partial<PatientDetailsData> | undefined => {
    if (consultationProfile) return consultationProfile;
    if (activeFamilyProfile) {
      return {
        age: activeFamilyProfile.age,
        gender: activeFamilyProfile.gender,
        allergies: activeFamilyProfile.allergies,
        chronic_diseases: activeFamilyProfile.chronic_diseases,
        recent_medical_history: activeFamilyProfile.recent_medical_history,
      };
    }
    return undefined;
  };

  // Function to detect language based on text content
  const detectLanguage = (text: string): 'en' | 'hi' | 'mr' => {
    // Check for Hindi characters (Devanagari script)
    const hindiRegex = /[\u0900-\u097F]/;
    // Check for Marathi characters (Devanagari script + specific Marathi characters)
    const marathiRegex = /[\u0900-\u097F\uA8E0-\uA8FF]/;
    
    // Count Hindi and Marathi characters
    const hindiChars = (text.match(hindiRegex) || []).length;
    const marathiChars = (text.match(marathiRegex) || []).length;
    
    // If we have significant Hindi characters
    if (hindiChars > 5) {
      // If we have more Marathi specific characters, it's likely Marathi
      if (marathiChars > hindiChars * 0.1) {
        return 'mr';
      }
      return 'hi';
    }
    
    // Default to English
    return 'en';
  };

  // Function to load available voices
  const loadVoices = useCallback(() => {
    if ('speechSynthesis' in window) {
      // Get the available voices
      const voices = window.speechSynthesis.getVoices();
      voicesRef.current = voices;
      
      // If voices are not yet loaded, wait for the voiceschanged event
      if (voices.length === 0) {
        window.speechSynthesis.onvoiceschanged = () => {
          voicesRef.current = window.speechSynthesis.getVoices();
        };
      }
    }
  }, []);

  // Load voices when component mounts
  useEffect(() => {
    loadVoices();
  }, [loadVoices]);

  // Function to pre-fetch audio for common medical phrases
  const prefetchCommonPhrases = useCallback(async () => {
    const commonPhrases = [
      "Hello! I'm Dr. Vaani, your caring AI health assistant."
    ];
    
    const ttsEndpoint = '/api/text-to-speech';
    
    for (const phrase of commonPhrases) {
      try {
        // Skip if already cached
        if (audioCache.current.has(phrase)) continue;
        
        // Pre-fetch the audio
        const response = await fetch(ttsEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ 
            text: phrase,
            messageId: `prefetch-${Date.now()}`
          }),
        });
        
        if (response.ok) {
          const audioBlob = await response.blob();
          audioCache.current.set(phrase, audioBlob);
          console.log(`Prefetched audio for: ${phrase.substring(0, 30)}...`);
        }
      } catch (error) {
        console.error("Error prefetching audio:", error);
      }
    }
  }, []);

  // Pre-fetch common phrases on component mount
  useEffect(() => {
    prefetchCommonPhrases();
  }, [prefetchCommonPhrases]);

  const links = [
    {
      label: "Dashboard",
      href: "/",
      icon: (
        <LayoutDashboard className="text-gray-600 dark:text-gray-300 h-5 w-5 flex-shrink-0" />
      ),
    },
    {
      label: "Chat",
      href: "/chat",
      icon: (
        <MessageSquare className="text-gray-600 dark:text-gray-300 h-5 w-5 flex-shrink-0" />
      ),
    },
    {
      label: "Strip Scanner",
      href: "/scanner",
      icon: (
        <ScanLine className="text-emerald-600 dark:text-emerald-400 h-5 w-5 flex-shrink-0" />
      ),
    },
    {
      label: "Arena",
      href: "/arena",
      icon: (
        <ArrowLeftRight className="text-gray-600 dark:text-gray-300 h-5 w-5 flex-shrink-0" />
      ),
    },
    {
      label: "Settings",
      href: "/settings",
      icon: (
        <Settings className="text-gray-600 dark:text-gray-300 h-5 w-5 flex-shrink-0" />
      ),
    },
  ];

  const getChatEndpoint = () => '/api/chat';

  const consumeNdjsonStream = async (
    response: Response,
    streamingMsgId: string,
    consultationMeta?: { symptom?: string; details?: Partial<PatientDetailsData> }
  ) => {
    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error("Streaming response body is not readable");
    }

    const decoder = new TextDecoder();
    let buffer = "";
    let accumulatedText = "";

    setMessages(prev => [
      ...prev,
      {
        id: streamingMsgId,
        role: "assistant",
        content: "",
        currentLanguage: 'en',
        isStreaming: true,
        statusLabel: "Thinking...",
        isMedicalConsultation: Boolean(consultationMeta),
        consultationSymptom: consultationMeta?.symptom,
        consultationDetails: consultationMeta?.details,
      },
    ]);

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const evt = JSON.parse(line);
          if (evt.event === "medicines" && Array.isArray(evt.medicines)) {
            setMessages(prev =>
              prev.map(msg =>
                msg.id === streamingMsgId
                  ? {
                      ...msg,
                      medicines: evt.medicines,
                      ...(Array.isArray(evt.medicine_safety) ? { medicineSafety: evt.medicine_safety } : {}),
                    }
                  : msg
              )
            );
          } else if (evt.event === "status" && evt.label) {
            setMessages(prev =>
              prev.map(msg =>
                msg.id === streamingMsgId
                  ? { ...msg, statusLabel: evt.label }
                  : msg
              )
            );
          } else if (evt.event === "chunk" && evt.text) {
            accumulatedText += evt.text;
            setMessages(prev =>
              prev.map(msg =>
                msg.id === streamingMsgId
                  ? {
                      ...msg,
                      content: accumulatedText,
                      statusLabel: undefined,
                    }
                  : msg
              )
            );
          } else if (evt.event === "done") {
            const finalContent = evt.content || accumulatedText;
            const detectedLanguage = detectLanguage(finalContent);
            const persistedMsgId = evt.message_id || streamingMsgId;
            if (evt.conversation_id) {
              syncConversationFromResponse(evt.conversation_id, evt.title);
            }
            if (typeof evt.memory_summary === "string" && evt.memory_summary.trim()) {
              setMemorySummary(evt.memory_summary);
            }
            if (evt.patient_profile && typeof evt.patient_profile === "object") {
              setConsultationProfile((prev) => ({ ...(prev || {}), ...evt.patient_profile }));
            }
            setMessages(prev =>
              prev.map(msg =>
                msg.id === streamingMsgId
                  ? {
                      ...msg,
                      id: persistedMsgId,
                      content: finalContent,
                      currentLanguage: detectedLanguage,
                      isStreaming: false,
                      statusLabel: undefined,
                      ...(Array.isArray(evt.medicines) ? { medicines: evt.medicines } : {}),
                      ...(Array.isArray(evt.medicine_safety) ? { medicineSafety: evt.medicine_safety } : {}),
                    }
                  : msg
              )
            );
          } else if (evt.event === "error") {
            setMessages(prev =>
              prev.map(msg =>
                msg.id === streamingMsgId
                  ? {
                      ...msg,
                      content: evt.content || "Sorry, something went wrong.",
                      isStreaming: false,
                      statusLabel: undefined,
                    }
                  : msg
              )
            );
          }
        } catch {
          // Ignore malformed partial lines
        }
      }
    }
  };

  const handleSubmit = async (value: string, extraMedicines?: string[]) => {
    if (!value.trim() || isLoading) return;

    // In guest mode, ensure a local conversation thread exists immediately for full multi-chat history
    let effectiveConvId = activeConversationId;
    if (!isSignedIn && !effectiveConvId) {
      effectiveConvId = generateLocalId();
      justCreatedConvIdRef.current = effectiveConvId;
      setActiveConversationId(effectiveConvId);
      navigate(`/chat/${effectiveConvId}`, { replace: true });
    }

    const newMessage: Message = {
      id: Date.now().toString(),
      role: "user",
      content: value,
    };

    const historyPayload = messages.slice(-28).map((m) => ({
      role: m.role,
      content: m.content,
    }));
    
    // Add user message to chat
    setMessages(prev => [...prev, newMessage]);
    setIsLoading(true);

    try {
      const endpoint = getChatEndpoint();
      const token = isSignedIn ? await getToken() : null;

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json, application/x-ndjson',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          message: value,
          user_id: effectiveConvId || sessionId,
          ...(isSignedIn && effectiveConvId ? { conversation_id: effectiveConvId } : {}),
          chat_history: historyPayload,
          patient_profile: getEffectivePatientProfile(),
          memory_summary: memorySummary || undefined,
          region_context: regionData,
          language: 'en',
          translate_to: 'en',
          source_language: 'en',
          structured: true,
          stream: true,
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/x-ndjson')) {
        await consumeNdjsonStream(response, (Date.now() + 1).toString(), {
          symptom: value,
          details: getEffectivePatientProfile(),
        });
      } else if (contentType.includes('application/json')) {
        const data = await response.json();
        const responseText = data.content || '';
        const detectedLanguage = detectLanguage(responseText);

        if (data.conversation_id) {
          syncConversationFromResponse(data.conversation_id, data.title);
        }
        if (typeof data.memory_summary === "string" && data.memory_summary.trim()) {
          setMemorySummary(data.memory_summary);
        }
        if (data.patient_profile && typeof data.patient_profile === "object") {
          setConsultationProfile((prev) => ({ ...(prev || {}), ...data.patient_profile }));
        }

        const aiResponse: Message = {
          id: data.message_id || (Date.now() + 1).toString(),
          role: "assistant",
          content: responseText,
          currentLanguage: detectedLanguage,
          ...(data.topic_shift ? { topicShift: data.topic_shift as TopicShiftInfo } : {}),
          ...(Array.isArray(data.medicines)
            ? { medicines: data.medicines }
            : extraMedicines?.length
            ? { medicines: extraMedicines }
            : {}),
          ...(Array.isArray(data.medicine_safety) ? { medicineSafety: data.medicine_safety } : {}),
          ...(data.type === 'medical_response'
            ? {
                isMedicalConsultation: true,
                consultationSymptom: value,
                consultationDetails: getEffectivePatientProfile(),
              }
            : {}),
          ...(data.type === 'form_request'
            ? {
                formRequest: {
                  originalSymptom: data.original_symptom || value,
                  extractedVariables: data.extracted_variables || {},
                  isSubmitted: false,
                },
              }
            : {}),
        };
        setMessages(prev => [...prev, aiResponse]);
      } else {
        const aiResponseText = await response.text();
        const detectedLanguage = detectLanguage(aiResponseText);
        const aiResponse: Message = {
          id: (Date.now() + 1).toString(),
          role: "assistant",
          content: aiResponseText,
          currentLanguage: detectedLanguage
        };
        setMessages(prev => [...prev, aiResponse]);
      }
    } catch (error) {
      console.error("Error sending message:", error);
      const errorMessage: Message = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: "Sorry, I'm having trouble responding right now. Please try again later.",
        currentLanguage: 'en'
      };
      setMessages(prev => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
    }
  };

  // Receive scanned medicine handoff when navigating from the dedicated /scanner page
  useEffect(() => {
    const state = location.state as {
      scannedPrompt?: string;
      scannedResult?: MedicineScanResult;
    } | null;
    if (!state?.scannedPrompt || handledScannerHandoffRef.current || !isAuthLoaded) return;
    handledScannerHandoffRef.current = true;

    const scannedResult = state.scannedResult;
    const medNames = scannedResult
      ? [
          scannedResult.scanned.brand_name,
          ...scannedResult.equivalents.map((e) => e.name),
        ].filter(Boolean)
      : [];

    if (scannedResult) {
      const brand = scannedResult.scanned.brand_name || "Scanned Medicine";
      const salts = scannedResult.scanned.compositions.join(" + ");
      setMemorySummary((prev) => {
        const note = `Scanned strip: ${brand} (${salts || "unknown salt"})${
          scannedResult.scanned.therapeutic_use
            ? ` — ${scannedResult.scanned.therapeutic_use}`
            : ""
        }.`;
        return prev ? `${prev}\n${note}`.slice(-1500) : note;
      });
    }

    navigate(location.pathname, { replace: true, state: null });
    handleSubmit(state.scannedPrompt, medNames);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state, isAuthLoaded]);

  // Spin off an unrelated topic Q&A pair into its own clean chat thread (works in both Neon & Guest Mode)
  const handleMoveUnrelatedToNewChat = async (assistantMessageId: string) => {
    const assistantIdx = messages.findIndex((m) => m.id === assistantMessageId);
    if (assistantIdx === -1) return;
    const assistantMsg = messages[assistantIdx];
    const precedingUserMsg =
      assistantIdx > 0 && messages[assistantIdx - 1].role === "user"
        ? messages[assistantIdx - 1]
        : null;

    const newTitle =
      assistantMsg.topicShift?.suggested_title ||
      assistantMsg.topicShift?.new_topic ||
      "New Consultation";

    const cleanAssistantMsg: Message = {
      ...assistantMsg,
      topicShift: undefined,
    };
    const movedMessages: Message[] = [
      DEFAULT_WELCOME_MESSAGE,
      ...(precedingUserMsg ? [precedingUserMsg] : []),
      cleanAssistantMsg,
    ];

    setMovingTopicMsgId(assistantMessageId);
    try {
      const coreProfile = getEffectivePatientProfile();
      const safeCoreProfile = coreProfile
        ? {
            age: coreProfile.age,
            gender: coreProfile.gender,
            allergies: coreProfile.allergies,
            chronic_diseases: coreProfile.chronic_diseases,
          }
        : undefined;

      if (isSignedIn) {
        const seedMsgs = [
          ...(precedingUserMsg
            ? [{ role: "user" as const, content: precedingUserMsg.content }]
            : []),
          {
            role: "assistant" as const,
            content: cleanAssistantMsg.content,
            metadata: {
              currentLanguage: cleanAssistantMsg.currentLanguage || "en",
              medicines: cleanAssistantMsg.medicines,
              medicineSafety: cleanAssistantMsg.medicineSafety,
            },
          },
        ];
        const created = await createConversation(
          getToken,
          newTitle,
          safeCoreProfile,
          seedMsgs
        );
        justCreatedConvIdRef.current = created.id;
        setActiveConversationId(created.id);
        setMessages(movedMessages);
        setMemorySummary("");
        setConsultationProfile(safeCoreProfile || null);
        await refreshConversations(searchQuery);
        navigate(`/chat/${created.id}`);
      } else {
        // Remove the unrelated pair from the old guest thread first so it stays spotless
        const remainingInOld = messages.filter(
          (m) => m.id !== assistantMsg.id && m.id !== precedingUserMsg?.id
        );
        if (activeConversationId) {
          upsertGuestConversation(
            activeConversationId,
            toPersistedMessages(activeConversationId, remainingInOld),
            consultationProfile,
            undefined,
            memorySummary
          );
        }

        const newLocalId = generateLocalId();
        upsertGuestConversation(
          newLocalId,
          toPersistedMessages(newLocalId, movedMessages),
          safeCoreProfile || null,
          newTitle,
          ""
        );
        justCreatedConvIdRef.current = newLocalId;
        setActiveConversationId(newLocalId);
        setMessages(movedMessages);
        setMemorySummary("");
        setConsultationProfile(safeCoreProfile || null);
        setConversations(listGuestConversations(searchQuery));
        navigate(`/chat/${newLocalId}`);
      }

      toast({
        title: "Moved to a clean new chat",
        description: `Opened "${newTitle}" so your previous consultation stays uncluttered.`,
      });
    } catch {
      toast({
        title: "Could not move topic",
        description: "Please try starting a new chat manually.",
        variant: "destructive",
      });
    } finally {
      setMovingTopicMsgId(null);
    }
  };

  // Visual symptom / wound / burn evaluation directly inside Chat via /api/analyze-visual
  const handleVisualSymptomUpload = async (
    imageDataUrl: string,
    mimeType: string,
    caption: string
  ) => {
    if (isLoading) return;

    let effectiveConvId = activeConversationId;
    if (!isSignedIn && !effectiveConvId) {
      effectiveConvId = generateLocalId();
      justCreatedConvIdRef.current = effectiveConvId;
      setActiveConversationId(effectiveConvId);
      navigate(`/chat/${effectiveConvId}`, { replace: true });
    }

    const userMsg: Message = {
      id: Date.now().toString(),
      role: "user",
      content: caption || "Shared a photo for visual health evaluation",
      attachedImageUrl: imageDataUrl,
    };

    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);

    try {
      const profile = getEffectivePatientProfile();
      const token = isSignedIn ? await getToken() : null;
      const response = await fetch("/api/analyze-visual", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          image_base64: imageDataUrl,
          mime_type: mimeType,
          user_note: caption || "",
          age: profile?.age || "",
          gender: profile?.gender || "",
          allergies: profile?.allergies || "",
          chronic_diseases: profile?.chronic_diseases || "",
          user_id: effectiveConvId || sessionId,
          ...(isSignedIn && effectiveConvId ? { conversation_id: effectiveConvId } : {}),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not evaluate this photo clearly.");
      }

      const assessment = data.assessment as VisualAssessmentResult;
      if (data.conversation_id) {
        syncConversationFromResponse(data.conversation_id, data.title || assessment.title);
      }
      if (typeof data.memory_summary === "string" && data.memory_summary.trim()) {
        setMemorySummary(data.memory_summary);
      } else {
        setMemorySummary((prev) => {
          const note = `Visual evaluation (${assessment.urgency_label}): ${assessment.title} — ${assessment.concise_summary}`;
          return prev ? `${prev}\n${note}`.slice(-1500) : note;
        });
      }

      const visualAssistantMsg: Message = {
        id: data.message_id || (Date.now() + 1).toString(),
        role: "assistant",
        content: assessment.concise_summary || assessment.title,
        currentLanguage: "en",
        visualAssessment: assessment,
      };

      setMessages((prev) => [...prev, visualAssistantMsg]);
    } catch (err: unknown) {
      const errText =
        err instanceof Error
          ? err.message
          : "Could not evaluate this photo clearly. Try retaking in bright, steady lighting.";
      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          role: "assistant",
          content: errText,
          currentLanguage: "en",
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleFormSubmit = async (messageId: string, originalSymptom: string, formData: PatientDetailsData) => {
    if (isLoading) return;

    // Mark the form as submitted in place
    setMessages(prev =>
      prev.map(msg =>
        msg.id === messageId && msg.formRequest
          ? {
              ...msg,
              formRequest: {
                ...msg.formRequest,
                isSubmitted: true,
                submittedValues: formData,
              },
            }
          : msg
      )
    );

    setConsultationProfile(formData);
    setIsLoading(true);
    setIsMedicalConsultationLoading(true);

    const historyPayload = messages.slice(-28).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    try {
      const endpoint = getChatEndpoint();
      const token = isSignedIn ? await getToken() : null;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/x-ndjson, application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          message: originalSymptom,
          original_symptom: originalSymptom,
          user_id: activeConversationId || sessionId,
          ...(isSignedIn && activeConversationId ? { conversation_id: activeConversationId } : {}),
          ...(isSignedIn && isUuid(messageId) ? { form_message_id: messageId } : {}),
          chat_history: historyPayload,
          patient_profile: formData,
          memory_summary: memorySummary || undefined,
          region_context: regionData,
          structured: true,
          stream: true,
          form_data: formData,
          language: 'en',
          translate_to: 'en',
          source_language: 'en',
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/x-ndjson')) {
        await consumeNdjsonStream(response, (Date.now() + 1).toString(), {
          symptom: originalSymptom,
          details: formData,
        });
      } else {
        const data = await response.json();
        const responseText = data.content || '';
        const detectedLanguage = detectLanguage(responseText);

        if (data.conversation_id) {
          syncConversationFromResponse(data.conversation_id, data.title);
        }
        if (typeof data.memory_summary === "string" && data.memory_summary.trim()) {
          setMemorySummary(data.memory_summary);
        }

        const aiResponse: Message = {
          id: data.message_id || (Date.now() + 1).toString(),
          role: "assistant",
          content: responseText,
          currentLanguage: detectedLanguage,
          isMedicalConsultation: true,
          consultationSymptom: originalSymptom,
          consultationDetails: formData,
          ...(Array.isArray(data.medicines) ? { medicines: data.medicines } : {}),
          ...(Array.isArray(data.medicine_safety) ? { medicineSafety: data.medicine_safety } : {}),
        };
        setMessages(prev => [...prev, aiResponse]);
      }
    } catch (error) {
      console.error("Error submitting patient details:", error);
      toast({
        title: "Submission Error",
        description: "Could not submit your details. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
      setIsMedicalConsultationLoading(false);
    }
  };

  // Function to translate a message
  const translateMessage = async (messageId: string, targetLanguage: 'en' | 'hi' | 'mr') => {
    const messageIndex = messages.findIndex(msg => msg.id === messageId);
    if (messageIndex === -1) return;

    const message = messages[messageIndex];
    if (!message || message.role !== "assistant") return;

    // Check if already translated
    if (message.translatedContent?.[targetLanguage]) {
      // Update current language
      const updatedMessages = [...messages];
      updatedMessages[messageIndex] = {
        ...message,
        currentLanguage: targetLanguage
      };
      setMessages(updatedMessages);
      return;
    }

    setTranslatingMessageId(messageId);
    try {
      const endpoint = '/api/translate';
      
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: message.content,
          target_language: targetLanguage,
          source_language: 'en'
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const data = await response.json();
      const translatedText = data.translated_text;

      // Update message with translated content
      const updatedTranslations = {
        ...message.translatedContent,
        [targetLanguage]: translatedText
      };
      const updatedMessages = [...messages];
      updatedMessages[messageIndex] = {
        ...message,
        translatedContent: updatedTranslations,
        currentLanguage: targetLanguage
      };
      setMessages(updatedMessages);

      // Persist cached translation to Neon in background when signed in
      if (isSignedIn && activeConversationId && isUuid(messageId)) {
        patchMessageMetadata(getToken, activeConversationId, messageId, {
          translatedContent: updatedTranslations,
          currentLanguage: targetLanguage,
        }).catch(() => {
          // Non-blocking background persistence
        });
      }
    } catch (error) {
      console.error("Error translating message:", error);
      toast({
        title: "Translation Error",
        description: "Failed to translate the message. Please try again.",
        variant: "destructive",
      });
    } finally {
      setTranslatingMessageId(null);
    }
  };

  // Function to get display content for a message
  const getDisplayContent = (message: Message) => {
    if (message.role !== "assistant") return message.content;
    
    const currentLang = message.currentLanguage || 'en';
    if (currentLang === 'en') return message.content;
    
    return message.translatedContent?.[currentLang] || message.content;
  };

  // Function to clean response content by removing asterisks and bracketed point counts
  const cleanResponseContent = (content: string) => {
    return content
      .replace(/\*/g, '')
      .replace(/\(\s*\d+\s*(?:points?|अंक|गुण)\s*\)/gi, '');
  };

  // Function to select appropriate voice - modified to always use Heera
  const selectVoice = (text: string) => {
    const voices = voicesRef.current;
    
    if (voices.length > 0) {
      // Always look for Microsoft Heera voice regardless of text content
      const heeraVoice = voices.find(voice => 
        voice.name.includes('Heera') && voice.lang.includes('hi')
      );
      
      return heeraVoice || null;
    }
    
    return null;
  };

  // Function to handle text-to-speech for a message using Web Speech API directly
  const handleTextToSpeech = async (messageId: string, text: string) => {
    // If this message is already being spoken, stop it
    if (speakingMessageId === messageId) {
      try {
        // Stop the speech synthesis
        if (window.speechSynthesis) {
          window.speechSynthesis.cancel();
        }
        
        // Call backend to stop speech (optional)
        const stopEndpoint = '/api/stop-speech';
        
        await fetch(stopEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ messageId }),
        });
      } catch (error) {
        console.error("Error stopping speech:", error);
      }
      setSpeakingMessageId(null);
      return;
    }

    // If another message is being spoken, stop it first
    if (speakingMessageId) {
      try {
        if (window.speechSynthesis) {
          window.speechSynthesis.cancel();
        }
        
        const stopEndpoint = '/api/stop-speech';
        
        await fetch(stopEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ messageId: speakingMessageId }),
        });
      } catch (error) {
        console.error("Error stopping previous speech:", error);
      }
    }

    // Set this message as the one currently being spoken
    setSpeakingMessageId(messageId);

    try {
      // First, get the speech data from the backend
      const ttsEndpoint = '/api/text-to-speech';
      
      const response = await fetch(ttsEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: text,
          messageId: messageId
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      // Use Web Speech API directly
      if ('speechSynthesis' in window) {
        const utterance = new SpeechSynthesisUtterance(text);
        
        // Always use Hindi language and Heera voice for all text
        utterance.lang = 'hi-IN';
        
        // Select Heera voice (this will always be used now)
        const preferredVoice = selectVoice(text);
        if (preferredVoice) {
          utterance.voice = preferredVoice;
        }
        
        // Set speech properties for better quality
        utterance.rate = 1.0;
        utterance.pitch = 1.0;
        utterance.volume = 1.0;
        
        // Event handlers
        utterance.onend = () => {
          setSpeakingMessageId(null);
        };
        
        utterance.onerror = (event) => {
          console.error("Speech synthesis error:", event);
          setSpeakingMessageId(null);
        };
        
        // Speak the text
        window.speechSynthesis.speak(utterance);
      } else {
        // Fallback if Web Speech API is not supported
        console.error("Web Speech API is not supported in this browser");
        setSpeakingMessageId(null);
      }
    } catch (error) {
      console.error("Error starting speech:", error);
      setSpeakingMessageId(null);
    }
  };

  const activeConvTitle =
    conversations.find((c) => c.id === activeConversationId)?.title || "AI Doctor";

  return (
    <div className="flex flex-col md:flex-row bg-white dark:bg-gray-900 w-full h-[100dvh] overflow-hidden">
      <Sidebar open={open} setOpen={setOpen}>
        <SidebarBody
          className="justify-between gap-4"
          mobileTitle={activeConvTitle}
          mobileHeaderRight={
            <>
              <button
                type="button"
                onClick={() => setShowLockerModal(true)}
                aria-label={
                  activeFamilyProfile
                    ? `Family profile: ${activeFamilyProfile.name}`
                    : "Open Family Health Locker"
                }
                className={cn(
                  "min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl transition-colors active:scale-95",
                  activeFamilyProfile
                    ? "bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-300"
                    : "text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
                )}
              >
                <Users className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => navigate("/scanner")}
                aria-label="Open Strip Scanner"
                className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors active:scale-95"
              >
                <ScanLine className="h-5 w-5" />
              </button>
              <a
                href={buildNearbyDoctorUrl(regionData)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Consult a real doctor nearby"
                className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors active:scale-95"
              >
                <Stethoscope className="h-5 w-5" />
              </a>
              <button
                type="button"
                onClick={handleNewChat}
                aria-label="Start new chat"
                className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors active:scale-95"
              >
                <RotateCcw className="h-5 w-5" />
              </button>
            </>
          }
        >
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <Logo open={open} />
            <div className="mt-5 flex flex-col gap-1 flex-shrink-0">
              {links.map((link, idx) => (
                <SidebarLink key={idx} link={link} />
              ))}
            </div>
            <ChatHistorySidebar
              open={open}
              isSignedIn={isSignedIn}
              clerkEnabled={clerkEnabled}
              isLoading={isLoadingConversations}
              conversations={conversations}
              activeConversationId={activeConversationId}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onNewChat={handleNewChat}
              onSelectConversation={handleSelectConversation}
              onRenameConversation={handleRenameConversation}
              onTogglePinConversation={handleTogglePinConversation}
              onDeleteConversation={handleDeleteConversation}
            />
          </div>
          <div className="pt-2 border-t border-gray-200 dark:border-gray-700 flex-shrink-0">
            <SidebarAccountControl open={open} />
          </div>
        </SidebarBody>
      </Sidebar>
      
      <div className="flex flex-1 flex-col min-h-0 min-w-0 h-full bg-gray-50 dark:bg-gray-800">
        {/* Desktop utility action bar (on mobile these actions live inside the compact 52px top bar) */}
        <div className="hidden md:flex flex-shrink-0 items-center justify-between gap-2 px-6 py-2.5 border-b border-gray-200 dark:border-gray-700 bg-white/90 dark:bg-gray-900/90 backdrop-blur-sm">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowLockerModal(true)}
              className={cn(
                "min-h-[38px] inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-semibold border transition-colors whitespace-nowrap shrink-0",
                activeFamilyProfile
                  ? "bg-blue-50 border-blue-300 text-blue-700 dark:bg-blue-950/50 dark:border-blue-700 dark:text-blue-200"
                  : "bg-gray-100 border-gray-200 text-gray-700 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700"
              )}
            >
              <Users className="h-3.5 w-3.5" />
              <span>
                {activeFamilyProfile
                  ? `${activeFamilyProfile.name} (${activeFamilyProfile.age}y)`
                  : "Family Locker"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => navigate("/scanner")}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-semibold border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors whitespace-nowrap shrink-0"
            >
              <ScanLine className="h-3.5 w-3.5" />
              <span>Scan Strip</span>
            </button>

            <a
              href={buildNearbyDoctorUrl(regionData)}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-semibold border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-200 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors whitespace-nowrap shrink-0"
            >
              <Stethoscope className="h-3.5 w-3.5" />
              <span>Consult a Real Doctor Nearby</span>
            </a>
          </div>

          <div className="flex items-center gap-2">
            {!skippedSignIn && <OptionalSignInPill onSkip={handleSkipSignIn} />}
            <button
              type="button"
              onClick={handleNewChat}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-medium border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>New Chat</span>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-3.5 sm:p-6 md:p-8">
          <div className="max-w-4xl mx-auto space-y-3.5 sm:space-y-6">
            {/* Mobile non-sticky contextual bar (active family profile & optional sign-in) */}
            {(activeFamilyProfile || (!skippedSignIn && clerkEnabled && !isSignedIn)) && (
              <div className="flex md:hidden items-center justify-between gap-2 overflow-x-auto no-scrollbar pb-1">
                {activeFamilyProfile ? (
                  <button
                    type="button"
                    onClick={() => setShowLockerModal(true)}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold border bg-blue-50 border-blue-200 text-blue-700 dark:bg-blue-950/50 dark:border-blue-800 dark:text-blue-200 whitespace-nowrap shrink-0"
                  >
                    <Users className="h-3.5 w-3.5" />
                    <span>
                      Profile: {activeFamilyProfile.name} ({activeFamilyProfile.age}y)
                    </span>
                  </button>
                ) : (
                  <span />
                )}
                {!skippedSignIn && <OptionalSignInPill onSkip={handleSkipSignIn} />}
              </div>
            )}

            {isLoadingThread ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-gray-500 dark:text-gray-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Loading consultation...</span>
              </div>
            ) : (
            messages.map((message) => {
              const hasActiveForm = Boolean(
                message.formRequest && !message.formRequest.isSubmitted
              );
              return (
              <motion.div
                key={message.id}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                className={cn(
                  "flex gap-2 sm:gap-3 min-w-0",
                  message.role === "user" ? "justify-end" : "justify-start"
                )}
              >
                {message.role === "assistant" && (
                  <div
                    className={cn(
                      "h-8 w-8 sm:h-10 sm:w-10 rounded-full bg-blue-100 dark:bg-blue-900 items-center justify-center flex-shrink-0 mt-0.5",
                      hasActiveForm ? "hidden sm:flex" : "flex"
                    )}
                  >
                    <Bot className="h-4 w-4 sm:h-5 sm:w-5 text-blue-600 dark:text-blue-300" />
                  </div>
                )}
                <div
                  className={cn(
                    "rounded-2xl px-3.5 py-3 sm:px-5 sm:py-4 min-w-0 break-words shadow-sm",
                    hasActiveForm
                      ? "w-full sm:max-w-[85%]"
                      : message.role === "user"
                      ? "max-w-[88%] sm:max-w-[80%]"
                      : "max-w-[calc(100%-2.5rem)] sm:max-w-[80%]",
                    message.role === "user"
                      ? "bg-blue-600 text-white rounded-tr-none"
                      : "bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-tl-none"
                  )}
                >
                  {message.role === "assistant" ? (
                    <div className="text-sm sm:text-[15px] leading-relaxed break-words">
                      {message.statusLabel && (
                        <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-blue-50 dark:bg-blue-900/40 border border-blue-200 dark:border-blue-800 px-3 py-1 text-xs font-medium text-blue-700 dark:text-blue-200">
                          <Sparkles className="h-3.5 w-3.5 animate-pulse" />
                          <span>{message.statusLabel}</span>
                        </div>
                      )}
                      {message.topicShift?.is_unrelated && (
                        <div className="mb-3 rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-start gap-2 min-w-0">
                            <Split className="h-4 w-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                            <div className="min-w-0 text-xs">
                              <div className="font-semibold text-amber-950 dark:text-amber-100">
                                Separate topic: {message.topicShift.new_topic || "New Question"}
                              </div>
                              <p className="text-[11px] text-amber-800/90 dark:text-amber-200/80">
                                Answered cleanly without mixing into your{" "}
                                {message.topicShift.previous_topic || "current"} consultation.
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={movingTopicMsgId === message.id}
                            onClick={() => handleMoveUnrelatedToNewChat(message.id)}
                            className="min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold px-3 py-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                          >
                            {movingTopicMsgId === message.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Split className="h-3.5 w-3.5" />
                            )}
                            <span>Move to New Chat</span>
                          </button>
                        </div>
                      )}
                      {message.topicShift && !message.topicShift.is_unrelated && message.topicShift.relation === "related_new_symptom" && (
                        <div className="mb-2.5 flex items-center gap-1.5 text-[11px] font-medium text-blue-700 dark:text-blue-300">
                          <Link2 className="h-3.5 w-3.5 flex-shrink-0" />
                          <span>
                            Clinically linked to your {message.topicShift.previous_topic || "ongoing"} case
                          </span>
                        </div>
                      )}
                      {message.visualAssessment ? (
                        <VisualAssessmentCard
                          assessment={message.visualAssessment}
                          regionData={regionData}
                          isUpdatingLocation={isUpdatingLocation}
                          onRequestPreciseLocation={handleRequestPreciseLocation}
                        />
                      ) : message.scanResult ? (
                        <MedicineScanCard
                          result={message.scanResult}
                          regionData={regionData}
                          compact
                        />
                      ) : getDisplayContent(message) ? (
                        <HighlightedMedicalText
                          text={cleanResponseContent(getDisplayContent(message))}
                          medicines={message.medicines}
                          isStreaming={message.isStreaming}
                          regionData={regionData}
                          symptomContext={message.consultationSymptom}
                        />
                      ) : null}
                      {message.formRequest && (
                        <PatientDetailsForm
                          initialValues={message.formRequest.extractedVariables}
                          originalSymptom={message.formRequest.originalSymptom}
                          isSubmitted={message.formRequest.isSubmitted}
                          submittedValues={message.formRequest.submittedValues}
                          isLoading={isLoading}
                          familyProfiles={familyProfiles}
                          activeProfileId={activeProfileId}
                          onSaveFamilyProfile={handleSaveFamilyProfile}
                          onSubmit={(formData) =>
                            handleFormSubmit(
                              message.id,
                              message.formRequest!.originalSymptom,
                              formData
                            )
                          }
                        />
                      )}
                      {!message.isStreaming && message.medicineSafety && message.medicineSafety.length > 0 && (
                        <MedicineSafetyCard items={message.medicineSafety} />
                      )}
                      {!message.isStreaming && message.isMedicalConsultation && (
                        <RedFlagEscalationCard
                          messageId={message.id}
                          originalSymptom={message.consultationSymptom}
                          patientDetails={message.consultationDetails}
                          medicines={message.medicines}
                          regionData={regionData}
                          isUpdatingLocation={isUpdatingLocation}
                          onRequestPreciseLocation={handleRequestPreciseLocation}
                        />
                      )}
                      {/* Speaker and translation buttons for AI responses */}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleTextToSpeech(message.id, getDisplayContent(message))}
                          aria-label={speakingMessageId === message.id ? "Stop speaking" : "Listen to response"}
                          className={cn(
                            "min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-full flex-shrink-0 transition-colors active:scale-95",
                            speakingMessageId === message.id
                              ? "bg-red-100 text-red-600 hover:bg-red-200 dark:bg-red-900 dark:text-red-300 dark:hover:bg-red-800"
                              : "bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-600 dark:text-gray-300 dark:hover:bg-gray-500"
                          )}
                        >
                          {speakingMessageId === message.id ? (
                            <VolumeX className="h-4 w-4" />
                          ) : (
                            <Volume2 className="h-4 w-4" />
                          )}
                        </button>
                        {/* Translation buttons for AI responses */}
                        <div className="flex flex-wrap gap-1.5 sm:gap-2">
                          <button
                            type="button"
                            onClick={() => translateMessage(message.id, 'en')}
                            className={cn(
                              "min-h-[38px] sm:min-h-[32px] text-xs px-3 py-1.5 sm:py-1 rounded-full border whitespace-nowrap transition-colors",
                              message.currentLanguage === 'en' 
                                ? "bg-blue-100 border-blue-500 text-blue-700 dark:bg-blue-900 dark:border-blue-700 dark:text-blue-300 font-medium" 
                                : "bg-gray-100 border-gray-300 text-gray-700 dark:bg-gray-600 dark:border-gray-500 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-500"
                            )}
                          >
                            English
                          </button>
                          <button
                            type="button"
                            onClick={() => translateMessage(message.id, 'hi')}
                            disabled={translatingMessageId === message.id}
                            className={cn(
                              "min-h-[38px] sm:min-h-[32px] text-xs px-3 py-1.5 sm:py-1 rounded-full border whitespace-nowrap disabled:opacity-60 transition-colors",
                              message.currentLanguage === 'hi' 
                                ? "bg-blue-100 border-blue-500 text-blue-700 dark:bg-blue-900 dark:border-blue-700 dark:text-blue-300 font-medium" 
                                : "bg-gray-100 border-gray-300 text-gray-700 dark:bg-gray-600 dark:border-gray-500 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-500"
                            )}
                          >
                            {translatingMessageId === message.id ? "..." : "हिंदी"}
                          </button>
                          <button
                            type="button"
                            onClick={() => translateMessage(message.id, 'mr')}
                            disabled={translatingMessageId === message.id}
                            className={cn(
                              "min-h-[38px] sm:min-h-[32px] text-xs px-3 py-1.5 sm:py-1 rounded-full border whitespace-nowrap disabled:opacity-60 transition-colors",
                              message.currentLanguage === 'mr' 
                                ? "bg-blue-100 border-blue-500 text-blue-700 dark:bg-blue-900 dark:border-blue-700 dark:text-blue-300 font-medium" 
                                : "bg-gray-100 border-gray-300 text-gray-700 dark:bg-gray-600 dark:border-gray-500 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-500"
                            )}
                          >
                            {translatingMessageId === message.id ? "..." : "मराठी"}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2 min-w-0">
                      {message.attachedImageUrl && (
                        <img
                          src={message.attachedImageUrl}
                          alt="Uploaded health photo"
                          className="max-h-48 w-auto rounded-xl border border-blue-400/50 object-contain bg-black/10"
                        />
                      )}
                      <div className="flex items-center gap-2 min-w-0">
                        <p className="text-sm sm:text-[15px] leading-relaxed break-words min-w-0">{message.content}</p>
                        {/* Speaker button for user messages */}
                        <button
                          type="button"
                          onClick={() => handleTextToSpeech(message.id, message.content)}
                          aria-label={speakingMessageId === message.id ? "Stop speaking" : "Listen to message"}
                          className={cn(
                            "min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full flex-shrink-0 transition-colors active:scale-95",
                            speakingMessageId === message.id
                              ? "bg-red-500/80 text-white hover:bg-red-500"
                              : "bg-blue-500/40 text-white hover:bg-blue-500/60"
                          )}
                        >
                          {speakingMessageId === message.id ? (
                            <VolumeX className="h-4 w-4" />
                          ) : (
                            <Volume2 className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
              );
            })
            )}
            {isLoading && !messages.some(m => m.isStreaming) && (
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex gap-2 sm:gap-3 justify-start"
              >
                <div className="h-8 w-8 sm:h-10 sm:w-10 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center flex-shrink-0">
                  <Bot className="h-4 w-4 sm:h-5 sm:w-5 text-blue-600 dark:text-blue-300" />
                </div>
                <div className="rounded-2xl px-4 py-3 sm:px-5 sm:py-4 max-w-[calc(100%-2.5rem)] sm:max-w-[80%] bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-tl-none shadow-sm">
                  {isMedicalConsultationLoading ? (
                    <div className="inline-flex items-center gap-2 text-sm text-blue-600 dark:text-blue-300 font-medium">
                      <Sparkles className="h-4 w-4 animate-pulse" />
                      <span>{THINKING_LABELS[thinkingLabelIndex]}</span>
                    </div>
                  ) : (
                    <p className="text-sm text-gray-500 dark:text-gray-300">Replying...</p>
                  )}
                </div>
              </motion.div>
            )}
            <div ref={messagesEndRef} />
          </div>
        </div>
        
        <div className="flex-shrink-0 border-t border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
          <AIInput
            enableImageAttach
            onSubmit={(val) => handleSubmit(val)}
            onSubmitImage={handleVisualSymptomUpload}
            placeholder="Describe symptoms or attach a photo of a wound, burn, or rash..."
          />
        </div>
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

const Logo = ({ open }: { open: boolean }) => {
  return (
    <div className="font-normal flex space-x-2 items-center text-lg text-gray-800 dark:text-white py-2 relative z-20">
      <div className="h-8 w-8 bg-gradient-to-b from-blue-500 to-blue-700 rounded-lg flex-shrink-0" />
      <motion.span
        initial={{ opacity: 0 }}
        animate={{ opacity: open ? 1 : 0 }}
        className="font-semibold text-gray-800 dark:text-white whitespace-pre"
      >
        AI Doctor
      </motion.span>
    </div>
  );
};