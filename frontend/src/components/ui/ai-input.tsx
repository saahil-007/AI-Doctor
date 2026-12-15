"use client";

import { Camera, CornerRightUp, Loader2, Mic, MicOff, X } from "lucide-react";
import { useState, useRef } from "react";
import { cn } from "@/lib/utils";
import { Textarea } from "@/components/ui/textarea";
import { useAutoResizeTextarea } from "@/hooks/use-auto-resize-textarea";
import { useToast } from "@/hooks/use-toast";
import { SpeechRecognition } from "@/lib/types";
import { compressMedicineImage } from "@/lib/imageUtils";

interface AIInputProps {
  id?: string;
  placeholder?: string;
  minHeight?: number;
  maxHeight?: number;
  onSubmit?: (value: string) => void;
  onSubmitImage?: (imageDataUrl: string, mimeType: string, caption: string) => void;
  enableImageAttach?: boolean;
  className?: string;
}

export function AIInput({
  id = "ai-input",
  placeholder = "Type your message...",
  minHeight = 52,
  maxHeight = 200,
  onSubmit,
  onSubmitImage,
  enableImageAttach = false,
  className,
}: AIInputProps) {
  const { textareaRef, adjustHeight } = useAutoResizeTextarea({
    minHeight,
    maxHeight,
  });
  const { toast } = useToast();
  const [inputValue, setInputValue] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [attachedImage, setAttachedImage] = useState<{
    dataUrl: string;
    mimeType: string;
    name: string;
  } | null>(null);
  const [isPreparingImage, setIsPreparingImage] = useState(false);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const canSend = Boolean(inputValue.trim() || attachedImage);

  const handleReset = () => {
    if (!canSend || isPreparingImage) return;
    if (attachedImage && onSubmitImage) {
      onSubmitImage(attachedImage.dataUrl, attachedImage.mimeType, inputValue.trim());
      setAttachedImage(null);
      setInputValue("");
      adjustHeight(true);
      return;
    }
    if (!inputValue.trim()) return;
    onSubmit?.(inputValue);
    setInputValue("");
    adjustHeight(true);
  };

  const handleAttachFile = async (file: File | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    setIsPreparingImage(true);
    try {
      const { dataUrl, mimeType } = await compressMedicineImage(file);
      setAttachedImage({
        dataUrl,
        mimeType,
        name: file.name || "Medicine strip",
      });
    } catch {
      toast({
        title: "Could not load photo",
        description: "Please try another clear photo of the medicine strip.",
        variant: "destructive",
      });
    } finally {
      setIsPreparingImage(false);
    }
  };

  const startListening = () => {
    if (isListening) return;

    const SpeechRecognitionConstructor =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognition; webkitSpeechRecognition?: new () => SpeechRecognition }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognition }).webkitSpeechRecognition;

    if (!SpeechRecognitionConstructor) {
      toast({
        title: "Voice input unavailable",
        description:
          "Voice typing isn't supported in this mobile browser. You can use your keyboard's built-in mic instead.",
      });
      return;
    }

    recognitionRef.current = new SpeechRecognitionConstructor();
    recognitionRef.current.continuous = false;
    recognitionRef.current.interimResults = true;
    recognitionRef.current.lang = "en-US";

    recognitionRef.current.onstart = () => {
      setIsListening(true);
    };

    recognitionRef.current.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((result) => result[0])
        .map((result) => result.transcript)
        .join("");

      setInputValue(transcript);
      adjustHeight();
    };

    recognitionRef.current.onerror = (event) => {
      console.error("Speech recognition error", event.error);
      setIsListening(false);
    };

    recognitionRef.current.onend = () => {
      setIsListening(false);
    };

    recognitionRef.current.start();
  };

  const stopListening = () => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
    }
  };

  const toggleListening = () => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  };

  return (
    <div className={cn("w-full px-3 sm:px-4 pt-2.5 sm:py-4 pb-safe", className)}>
      <div className="max-w-4xl w-full mx-auto space-y-2">
        {/* Inline Visual Symptom Photo Preview */}
        {(attachedImage || isPreparingImage) && (
          <div className="flex items-center gap-2.5 px-3 py-2 rounded-2xl bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800">
            {isPreparingImage ? (
              <div className="flex items-center gap-2 text-xs text-blue-700 dark:text-blue-300">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Preparing photo for visual clinical evaluation...</span>
              </div>
            ) : attachedImage ? (
              <>
                <img
                  src={attachedImage.dataUrl}
                  alt="Attached symptom photo"
                  className="h-11 w-11 rounded-lg object-cover border border-blue-300 dark:border-blue-700 flex-shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-blue-950 dark:text-blue-100 truncate">
                    Photo ready for Dr. Vaani&apos;s visual check
                  </div>
                  <div className="text-[11px] text-blue-700 dark:text-blue-300/90 truncate">
                    Add details (e.g. deep foot burn 2 days ago, diabetic) or tap send
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAttachedImage(null)}
                  aria-label="Remove attached photo"
                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-full text-blue-800 dark:text-blue-200 hover:bg-blue-200/70 dark:hover:bg-blue-900/60"
                >
                  <X className="h-4 w-4" />
                </button>
              </>
            ) : null}
          </div>
        )}

        <div className="relative w-full">
          {enableImageAttach && onSubmitImage && (
            <>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  handleAttachFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                aria-label="Attach wound, burn, or symptom photo"
                title="Attach photo of a wound, burn, rash, or visible symptom"
                onClick={() => imageInputRef.current?.click()}
                className="absolute top-1/2 -translate-y-1/2 left-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 active:scale-95 transition-all cursor-pointer z-10"
              >
                <Camera className="w-5 h-5" />
              </button>
            </>
          )}

          <Textarea
            id={id}
            placeholder={
              attachedImage
                ? "Add a note (e.g. how it happened, pain, diabetes) or tap send..."
                : placeholder
            }
            enterKeyHint="send"
            className={cn(
              "w-full bg-white dark:bg-gray-800 rounded-3xl",
              enableImageAttach && onSubmitImage ? "pl-12 sm:pl-14" : "pl-4 sm:pl-6",
              canSend ? "pr-28" : "pr-16",
              "placeholder:text-gray-400 dark:placeholder:text-gray-400",
              "border border-gray-300 dark:border-gray-600",
              "text-gray-900 dark:text-white text-wrap text-base",
              "overflow-y-auto resize-none",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:border-blue-500",
              "transition-[height] duration-100 ease-out",
              "leading-[1.35] py-[13px] shadow-sm",
              "min-h-[52px]",
              "[&::-webkit-resizer]:hidden"
            )}
            style={{ maxHeight: `${maxHeight}px` }}
            ref={textareaRef}
            value={inputValue}
            onChange={(e) => {
              setInputValue(e.target.value);
              adjustHeight();
            }}
            onPaste={(e) => {
              if (!enableImageAttach || !onSubmitImage) return;
              const items = e.clipboardData?.items;
              if (!items) return;
              for (const item of Array.from(items)) {
                if (item.type.startsWith("image/")) {
                  const file = item.getAsFile();
                  if (file) {
                    e.preventDefault();
                    handleAttachFile(file);
                    break;
                  }
                }
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleReset();
              }
            }}
          />

          <button
            type="button"
            aria-label={isListening ? "Stop voice input" : "Start voice input"}
            className={cn(
              "absolute top-1/2 -translate-y-1/2 min-h-[42px] min-w-[42px] flex items-center justify-center rounded-full transition-all duration-200 cursor-pointer",
              "hover:bg-gray-200 dark:hover:bg-gray-600 active:scale-95",
              isListening && "bg-red-50 dark:bg-red-950/60",
              canSend ? "right-14" : "right-2"
            )}
            onClick={toggleListening}
          >
            {isListening ? (
              <MicOff className="w-5 h-5 text-red-500" />
            ) : (
              <Mic className="w-5 h-5 text-gray-600 dark:text-gray-300" />
            )}
          </button>
          <button
            onClick={handleReset}
            type="button"
            aria-label="Send message"
            className={cn(
              "absolute top-1/2 -translate-y-1/2 right-2",
              "min-h-[42px] min-w-[42px] flex items-center justify-center rounded-full bg-blue-600 hover:bg-blue-700 active:scale-95",
              "transition-all duration-200",
              "shadow-md hover:shadow-lg",
              canSend
                ? "opacity-100 scale-100"
                : "opacity-0 scale-95 pointer-events-none"
            )}
          >
            <CornerRightUp className="w-5 h-5 text-white" />
          </button>
        </div>
      </div>
    </div>
  );
}