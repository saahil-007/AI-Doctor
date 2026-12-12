import { useState, useEffect } from "react";
import { cn } from "@/lib/utils";
import { Copy, Check, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { motion } from "framer-motion";

interface ResponseCardProps {
  role: "user" | "assistant";
  content: string;
  timestamp?: Date;
  tokenCount?: number;
  isTyping?: boolean;
  className?: string;
  messageId?: string;
  onTextToSpeech?: (messageId: string, text: string) => void;
  speakingMessageId?: string | null;
  translatedContent?: {
    en?: string;
    hi?: string;
    mr?: string;
  };
  currentLanguage?: 'en' | 'hi' | 'mr';
  onTranslate?: (messageId: string, targetLanguage: 'en' | 'hi' | 'mr') => void;
}

export function ResponseCard({ 
  role, 
  content, 
  timestamp, 
  tokenCount,
  isTyping = false,
  className,
  messageId,
  onTextToSpeech,
  speakingMessageId,
  translatedContent,
  currentLanguage = 'en',
  onTranslate
}: ResponseCardProps) {
  const [displayedContent, setDisplayedContent] = useState("");
  const [isCopied, setIsCopied] = useState(false);
  const [isComplete, setIsComplete] = useState(!isTyping);

  // Typing animation effect
  useEffect(() => {
    if (!isTyping || role === "user") {
      setDisplayedContent(content);
      setIsComplete(true);
      return;
    }

    setDisplayedContent("");
    setIsComplete(false);
    let currentIndex = 0;

    const typingInterval = setInterval(() => {
      if (currentIndex < content.length) {
        setDisplayedContent(content.slice(0, currentIndex + 1));
        currentIndex++;
      } else {
        setIsComplete(true);
        clearInterval(typingInterval);
      }
    }, 20); // Speed of typing (ms per character)

    return () => clearInterval(typingInterval);
  }, [content, isTyping, role]);

  const activeText =
    currentLanguage === "en"
      ? displayedContent
      : translatedContent?.[currentLanguage] || displayedContent;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeText);
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2000);
  };

  const getTimeAgo = () => {
    if (!timestamp) return "";
    const seconds = Math.floor((new Date().getTime() - timestamp.getTime()) / 1000);
    if (seconds < 60) return "just now";
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} min${minutes > 1 ? "s" : ""} ago`;
    const hours = Math.floor(minutes / 60);
    return `${hours} hour${hours > 1 ? "s" : ""} ago`;
  };

  if (role === "user") {
    return (
      <div className={cn("flex justify-end group", className)}>
        <div className="rounded-xl bg-primary text-primary-foreground px-4 py-3 sm:px-5 sm:py-3.5 max-w-[88%] sm:max-w-[85%] shadow-md">
          <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">{content}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={cn("space-y-2 group", className)}>
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5 transition-all duration-200 hover:shadow-md hover:border-primary/20">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div className="flex-1 min-w-0">
            <h3 className="font-semibold text-foreground text-sm mb-0.5">Medical Analysis</h3>
            {(timestamp || tokenCount) && (
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                {timestamp && <span>{getTimeAgo()}</span>}
                {timestamp && tokenCount && <span aria-hidden="true">·</span>}
                {tokenCount && <span>{tokenCount} tokens</span>}
              </div>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label={isCopied ? "Copied" : "Copy response"}
            className="min-h-[40px] min-w-[40px] sm:h-8 sm:w-8 shrink-0 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity"
            onClick={handleCopy}
            disabled={!isComplete}
          >
            {isCopied ? (
              <Check className="h-4 w-4 text-green-600" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
          </Button>
        </div>
        <div className="prose prose-sm max-w-none">
          <p className="text-sm leading-relaxed text-foreground whitespace-pre-wrap break-words">
            {activeText}
            {!isComplete && (
              <motion.span 
                className="inline-block w-0.5 h-4 bg-primary ml-1"
                animate={{ opacity: [1, 0] }}
                transition={{ duration: 0.8, repeat: Infinity }}
              />
            )}
          </p>
          {/* Action buttons for assistant responses */}
          {role === "assistant" && messageId && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {/* Speaker button */}
              {onTextToSpeech && (
                <button
                  type="button"
                  aria-label={speakingMessageId === messageId ? "Stop speaking" : "Listen to response"}
                  onClick={() => onTextToSpeech(messageId, activeText)}
                  className={cn(
                    "min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-full transition-colors active:scale-95",
                    speakingMessageId === messageId
                      ? "bg-red-100 text-red-600 hover:bg-red-200 dark:bg-red-900 dark:text-red-300 dark:hover:bg-red-800"
                      : "bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-600 dark:text-gray-300 dark:hover:bg-gray-500"
                  )}
                  disabled={!isComplete}
                >
                  {speakingMessageId === messageId ? (
                    <VolumeX className="h-4 w-4" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </button>
              )}
              
              {/* Translation buttons */}
              {onTranslate && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onTranslate(messageId, 'en')}
                    className={cn(
                      "min-h-[38px] sm:min-h-[32px] text-xs px-3 py-1 rounded-full border whitespace-nowrap",
                      currentLanguage === 'en' 
                        ? "bg-blue-100 border-blue-500 text-blue-700 dark:bg-blue-900 dark:border-blue-700 dark:text-blue-300 font-medium" 
                        : "bg-gray-100 border-gray-300 text-gray-700 dark:bg-gray-600 dark:border-gray-500 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-500"
                    )}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    onClick={() => onTranslate(messageId, 'hi')}
                    className={cn(
                      "min-h-[38px] sm:min-h-[32px] text-xs px-3 py-1 rounded-full border whitespace-nowrap",
                      currentLanguage === 'hi' 
                        ? "bg-blue-100 border-blue-500 text-blue-700 dark:bg-blue-900 dark:border-blue-700 dark:text-blue-300 font-medium" 
                        : "bg-gray-100 border-gray-300 text-gray-700 dark:bg-gray-600 dark:border-gray-500 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-500"
                    )}
                  >
                    हिंदी
                  </button>
                  <button
                    type="button"
                    onClick={() => onTranslate(messageId, 'mr')}
                    className={cn(
                      "min-h-[38px] sm:min-h-[32px] text-xs px-3 py-1 rounded-full border whitespace-nowrap",
                      currentLanguage === 'mr' 
                        ? "bg-blue-100 border-blue-500 text-blue-700 dark:bg-blue-900 dark:border-blue-700 dark:text-blue-300 font-medium" 
                        : "bg-gray-100 border-gray-300 text-gray-700 dark:bg-gray-600 dark:border-gray-500 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-500"
                    )}
                  >
                    मराठी
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}