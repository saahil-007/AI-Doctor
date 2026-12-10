import { useState, useRef, useCallback, useEffect } from "react";
import { Sidebar, SidebarBody, SidebarLink } from "@/components/ui/sidebar";
import { LayoutDashboard, MessageSquare, Settings, LogOut, Bot, Volume2, VolumeX, ArrowLeftRight, Sparkles, Camera, Users, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { AIInput } from "@/components/ui/ai-input";
import { useToast } from "@/hooks/use-toast";
import { PatientDetailsForm, PatientDetailsData } from "@/components/PatientDetailsForm";
import { HighlightedMedicalText } from "@/components/HighlightedMedicalText";
import { MedicineSafetyCard, MedicineSafetyItem } from "@/components/MedicineSafetyCard";
import { RedFlagEscalationCard } from "@/components/RedFlagEscalationCard";
import { FamilyLockerModal } from "@/components/FamilyLockerModal";
import { MedicineScannerModal } from "@/components/MedicineScannerModal";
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
  isMedicalConsultation?: boolean;
  consultationSymptom?: string;
  consultationDetails?: Partial<PatientDetailsData>;
}

const SESSION_ID_KEY = "ai_doctor_session_id_v1";
const CHAT_HISTORY_KEY = "ai_doctor_chat_history_v1";
const CONSULTATION_CTX_KEY = "ai_doctor_consultation_ctx_v1";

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

function loadSavedMessages(): Message[] {
  try {
    const raw = localStorage.getItem(CHAT_HISTORY_KEY);
    if (!raw) return [DEFAULT_WELCOME_MESSAGE];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((m: Message) => ({ ...m, isStreaming: false, statusLabel: undefined }));
    }
  } catch {
    // Ignore parse error
  }
  return [DEFAULT_WELCOME_MESSAGE];
}

function loadSavedConsultationCtx(): Partial<PatientDetailsData> | null {
  try {
    const raw = localStorage.getItem(CONSULTATION_CTX_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const THINKING_LABELS = [
  "Thinking...",
  "Analyzing your symptoms...",
  "Brainstorming safe remedies...",
  "Checking medicine compatibility...",
  "Preparing your care plan...",
];

export default function Chat() {
  const [sessionId, setSessionId] = useState<string>(() => getOrCreateSessionId());
  const [messages, setMessages] = useState<Message[]>(() => loadSavedMessages());
  const [consultationProfile, setConsultationProfile] = useState<Partial<PatientDetailsData> | null>(() => loadSavedConsultationCtx());
  const [familyProfiles, setFamilyProfiles] = useState<FamilyProfile[]>(() => loadFamilyProfiles());
  const [activeProfileId, setActiveProfileIdState] = useState<string | null>(() => getActiveProfileId());
  const [showLockerModal, setShowLockerModal] = useState(false);
  const [showScannerModal, setShowScannerModal] = useState(false);
  const [open, setOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isMedicalConsultationLoading, setIsMedicalConsultationLoading] = useState(false);
  const [thinkingLabelIndex, setThinkingLabelIndex] = useState(0);
  const [translatingMessageId, setTranslatingMessageId] = useState<string | null>(null);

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
  // Toast hook for error notifications
  const { toast } = useToast();
  // Cache for pre-fetched audio
  const audioCache = useRef(new Map<string, Blob>());
  // Ref to store available voices
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  // Ref for auto-scrolling chat messages
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  // Persist current chat messages & consultation profile in localStorage
  useEffect(() => {
    try {
      const toPersist = messages.filter((m) => !m.isStreaming);
      localStorage.setItem(CHAT_HISTORY_KEY, JSON.stringify(toPersist));
    } catch {
      // Ignore storage quota errors
    }
  }, [messages]);

  useEffect(() => {
    try {
      if (consultationProfile) {
        localStorage.setItem(CONSULTATION_CTX_KEY, JSON.stringify(consultationProfile));
      } else {
        localStorage.removeItem(CONSULTATION_CTX_KEY);
      }
    } catch {
      // Ignore
    }
  }, [consultationProfile]);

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
    try {
      localStorage.setItem(SESSION_ID_KEY, newId);
      localStorage.removeItem(CHAT_HISTORY_KEY);
      localStorage.removeItem(CONSULTATION_CTX_KEY);
    } catch {
      // Ignore
    }
    setSessionId(newId);
    setMessages([DEFAULT_WELCOME_MESSAGE]);
    setConsultationProfile(null);
  };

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
    
    const baseUrl = window.location.hostname === 'localhost' ? 'http://localhost:5000' : '';
    const ttsEndpoint = window.location.hostname === 'localhost' ? `${baseUrl}/text-to-speech` : '/api/text-to-speech';
    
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
    {
      label: "Logout",
      href: "/",
      icon: (
        <LogOut className="text-gray-600 dark:text-gray-300 h-5 w-5 flex-shrink-0" />
      ),
    },
  ];

  const getChatEndpoint = () => {
    const baseUrl = window.location.hostname === 'localhost' ? 'http://localhost:5000' : '';
    return window.location.hostname === 'localhost' ? `${baseUrl}/chat` : '/api/chat';
  };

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
            setMessages(prev =>
              prev.map(msg =>
                msg.id === streamingMsgId
                  ? {
                      ...msg,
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

    const newMessage: Message = {
      id: Date.now().toString(),
      role: "user",
      content: value,
    };

    const historyPayload = messages.slice(-20).map((m) => ({
      role: m.role,
      content: m.content,
    }));
    
    // Add user message to chat
    setMessages(prev => [...prev, newMessage]);
    setIsLoading(true);

    try {
      const endpoint = getChatEndpoint();
      
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json, application/x-ndjson',
        },
        body: JSON.stringify({
          message: value,
          user_id: sessionId,
          chat_history: historyPayload,
          patient_profile: getEffectivePatientProfile(),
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

        const aiResponse: Message = {
          id: (Date.now() + 1).toString(),
          role: "assistant",
          content: responseText,
          currentLanguage: detectedLanguage,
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

    const historyPayload = messages.slice(-20).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    try {
      const endpoint = getChatEndpoint();
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/x-ndjson, application/json',
        },
        body: JSON.stringify({
          message: originalSymptom,
          original_symptom: originalSymptom,
          user_id: sessionId,
          chat_history: historyPayload,
          patient_profile: formData,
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

        const aiResponse: Message = {
          id: (Date.now() + 1).toString(),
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
      const baseUrl = window.location.hostname === 'localhost' ? 'http://localhost:5000' : '';
      const endpoint = window.location.hostname === 'localhost' ? `${baseUrl}/translate` : '/api/translate';
      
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
      const updatedMessages = [...messages];
      updatedMessages[messageIndex] = {
        ...message,
        translatedContent: {
          ...message.translatedContent,
          [targetLanguage]: translatedText
        },
        currentLanguage: targetLanguage
      };
      setMessages(updatedMessages);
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
        const baseUrl = window.location.hostname === 'localhost' ? 'http://localhost:5000' : '';
        const stopEndpoint = window.location.hostname === 'localhost' ? `${baseUrl}/stop-speech` : '/api/stop-speech';
        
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
        
        const baseUrl = window.location.hostname === 'localhost' ? 'http://localhost:5000' : '';
        const stopEndpoint = window.location.hostname === 'localhost' ? `${baseUrl}/stop-speech` : '/api/stop-speech';
        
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
      const baseUrl = window.location.hostname === 'localhost' ? 'http://localhost:5000' : '';
      const ttsEndpoint = window.location.hostname === 'localhost' ? `${baseUrl}/text-to-speech` : '/api/text-to-speech';
      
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

  return (
    <div className="flex flex-col md:flex-row bg-white dark:bg-gray-900 w-full h-[100dvh] overflow-hidden">
      <Sidebar open={open} setOpen={setOpen}>
        <SidebarBody className="justify-between gap-10">
          <div className="flex flex-col flex-1 overflow-y-auto overflow-x-hidden">
            <Logo open={open} />
            <div className="mt-8 flex flex-col gap-2">
              {links.map((link, idx) => (
                <SidebarLink key={idx} link={link} />
              ))}
            </div>
          </div>
          <div>
            <SidebarLink
              link={{
                label: "AI Doctor",
                href: "/chat",
                icon: (
                  <div className="h-8 w-8 flex-shrink-0 rounded-full bg-blue-600 flex items-center justify-center">
                    <Bot className="h-5 w-5 text-white" />
                  </div>
                ),
              }}
            />
          </div>
        </SidebarBody>
      </Sidebar>
      
      <div className="flex flex-1 flex-col min-h-0 min-w-0 h-full bg-gray-50 dark:bg-gray-800">
        {/* Mobile-first utility action bar */}
        <div className="flex-shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-6 border-b border-gray-200 dark:border-gray-700 bg-white/90 dark:bg-gray-900/90 backdrop-blur-sm">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowLockerModal(true)}
              className={cn(
                "min-h-[36px] inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold border transition-colors",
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
              onClick={() => setShowScannerModal(true)}
              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Scan Strip</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleNewChat}
            className="min-h-[36px] inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>New Chat</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-4 sm:p-6 md:p-8">
          <div className="max-w-4xl mx-auto space-y-4 sm:space-y-6">
            {messages.map((message) => (
              <motion.div
                key={message.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className={cn(
                  "flex gap-2.5 sm:gap-3 min-w-0",
                  message.role === "user" ? "justify-end" : "justify-start"
                )}
              >
                {message.role === "assistant" && (
                  <div className="h-8 w-8 sm:h-10 sm:w-10 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center flex-shrink-0 mt-0.5">
                    <Bot className="h-4 w-4 sm:h-5 sm:w-5 text-blue-600 dark:text-blue-300" />
                  </div>
                )}
                <div
                  className={cn(
                    "rounded-2xl px-3.5 py-3 sm:px-5 sm:py-4 min-w-0 break-words shadow-sm",
                    message.formRequest && !message.formRequest.isSubmitted
                      ? "w-full max-w-[calc(100%-2.75rem)] sm:max-w-[85%]"
                      : "max-w-[calc(100%-2.75rem)] sm:max-w-[80%]",
                    message.role === "user"
                      ? "bg-blue-600 text-white rounded-tr-none"
                      : "bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-tl-none"
                  )}
                >
                  {message.role === "assistant" ? (
                    <div className="text-sm break-words">
                      {message.statusLabel && (
                        <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-blue-50 dark:bg-blue-900/40 border border-blue-200 dark:border-blue-800 px-3 py-1 text-xs font-medium text-blue-700 dark:text-blue-200">
                          <Sparkles className="h-3.5 w-3.5 animate-pulse" />
                          <span>{message.statusLabel}</span>
                        </div>
                      )}
                      {getDisplayContent(message) && (
                        <HighlightedMedicalText
                          text={cleanResponseContent(getDisplayContent(message))}
                          medicines={message.medicines}
                          isStreaming={message.isStreaming}
                        />
                      )}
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
                        />
                      )}
                      {/* Speaker and translation buttons for AI responses */}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          onClick={() => handleTextToSpeech(message.id, getDisplayContent(message))}
                          aria-label={speakingMessageId === message.id ? "Stop speaking" : "Listen to response"}
                          className={cn(
                            "p-2 rounded-full flex-shrink-0",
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
                            onClick={() => translateMessage(message.id, 'en')}
                            className={cn(
                              "text-xs px-2.5 py-1 rounded-full border",
                              message.currentLanguage === 'en' 
                                ? "bg-blue-100 border-blue-500 text-blue-700 dark:bg-blue-900 dark:border-blue-700 dark:text-blue-300" 
                                : "bg-gray-100 border-gray-300 text-gray-700 dark:bg-gray-600 dark:border-gray-500 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-500"
                            )}
                          >
                            English
                          </button>
                          <button
                            onClick={() => translateMessage(message.id, 'hi')}
                            disabled={translatingMessageId === message.id}
                            className={cn(
                              "text-xs px-2.5 py-1 rounded-full border disabled:opacity-60",
                              message.currentLanguage === 'hi' 
                                ? "bg-blue-100 border-blue-500 text-blue-700 dark:bg-blue-900 dark:border-blue-700 dark:text-blue-300" 
                                : "bg-gray-100 border-gray-300 text-gray-700 dark:bg-gray-600 dark:border-gray-500 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-500"
                            )}
                          >
                            {translatingMessageId === message.id ? "..." : "हिंदी"}
                          </button>
                          <button
                            onClick={() => translateMessage(message.id, 'mr')}
                            disabled={translatingMessageId === message.id}
                            className={cn(
                              "text-xs px-2.5 py-1 rounded-full border disabled:opacity-60",
                              message.currentLanguage === 'mr' 
                                ? "bg-blue-100 border-blue-500 text-blue-700 dark:bg-blue-900 dark:border-blue-700 dark:text-blue-300" 
                                : "bg-gray-100 border-gray-300 text-gray-700 dark:bg-gray-600 dark:border-gray-500 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-500"
                            )}
                          >
                            {translatingMessageId === message.id ? "..." : "मराठी"}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2 min-w-0">
                      <p className="text-sm break-words min-w-0">{message.content}</p>
                      {/* Speaker button for user messages */}
                      <button
                        onClick={() => handleTextToSpeech(message.id, message.content)}
                        aria-label={speakingMessageId === message.id ? "Stop speaking" : "Listen to message"}
                        className={cn(
                          "p-1.5 rounded-full flex-shrink-0 transition-colors",
                          speakingMessageId === message.id
                            ? "bg-red-500/80 text-white hover:bg-red-500"
                            : "bg-blue-500/40 text-white hover:bg-blue-500/60"
                        )}
                      >
                        {speakingMessageId === message.id ? (
                          <VolumeX className="h-3.5 w-3.5" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </motion.div>
            ))}
            {isLoading && !messages.some(m => m.isStreaming) && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex gap-2.5 sm:gap-3 justify-start"
              >
                <div className="h-8 w-8 sm:h-10 sm:w-10 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center flex-shrink-0">
                  <Bot className="h-4 w-4 sm:h-5 sm:w-5 text-blue-600 dark:text-blue-300" />
                </div>
                <div className="rounded-2xl px-4 py-3 sm:px-5 sm:py-4 max-w-[calc(100%-2.75rem)] sm:max-w-[80%] bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-tl-none shadow-sm">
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
          <AIInput onSubmit={(val) => handleSubmit(val)} placeholder="Describe your symptoms..." />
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

      <MedicineScannerModal
        open={showScannerModal}
        allergies={getEffectivePatientProfile()?.allergies || ""}
        chronicDiseases={getEffectivePatientProfile()?.chronic_diseases || ""}
        onClose={() => setShowScannerModal(false)}
        onInsertIntoChat={(summaryText, medNames) => {
          handleSubmit(summaryText, medNames);
        }}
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