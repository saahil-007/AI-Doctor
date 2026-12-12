import React, { useMemo, useState } from "react";
import {
  Check,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Pin,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ConversationSummary } from "@/lib/chatApi";

interface ChatHistorySidebarProps {
  open: boolean;
  isSignedIn: boolean;
  clerkEnabled: boolean;
  isLoading: boolean;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onRenameConversation: (id: string, newTitle: string) => Promise<void>;
  onTogglePinConversation: (id: string, isPinned: boolean) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
}

function groupConversations(items: ConversationSummary[]) {
  const pinned: ConversationSummary[] = [];
  const today: ConversationSummary[] = [];
  const yesterday: ConversationSummary[] = [];
  const last7Days: ConversationSummary[] = [];
  const older: ConversationSummary[] = [];

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const oneDayMs = 24 * 60 * 60 * 1000;

  for (const item of items) {
    if (item.is_pinned) {
      pinned.push(item);
      continue;
    }
    const ts = new Date(item.updated_at || item.created_at).getTime();
    if (ts >= startOfToday) {
      today.push(item);
    } else if (ts >= startOfToday - oneDayMs) {
      yesterday.push(item);
    } else if (ts >= startOfToday - 7 * oneDayMs) {
      last7Days.push(item);
    } else {
      older.push(item);
    }
  }

  return [
    { label: "Pinned", items: pinned },
    { label: "Today", items: today },
    { label: "Yesterday", items: yesterday },
    { label: "Previous 7 Days", items: last7Days },
    { label: "Older", items: older },
  ].filter((g) => g.items.length > 0);
}

export function ChatHistorySidebar({
  open,
  isSignedIn,
  clerkEnabled,
  isLoading,
  conversations,
  activeConversationId,
  searchQuery,
  onSearchChange,
  onNewChat,
  onSelectConversation,
  onRenameConversation,
  onTogglePinConversation,
  onDeleteConversation,
}: ChatHistorySidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const groups = useMemo(() => groupConversations(conversations), [conversations]);

  const startEditing = (conv: ConversationSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(conv.id);
    setEditingTitle(conv.title);
  };

  const commitRename = async (id: string) => {
    const trimmed = editingTitle.trim();
    setEditingId(null);
    if (!trimmed) return;
    setBusyId(id);
    try {
      await onRenameConversation(id, trimmed);
    } finally {
      setBusyId(null);
    }
  };

  const handlePin = async (conv: ConversationSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    setBusyId(conv.id);
    try {
      await onTogglePinConversation(conv.id, !conv.is_pinned);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setBusyId(id);
    try {
      await onDeleteConversation(id);
    } finally {
      setBusyId(null);
    }
  };

  if (!open) {
    return (
      <div className="mt-4 flex flex-col items-center">
        <button
          type="button"
          onClick={onNewChat}
          title="New Chat"
          aria-label="New Chat"
          className="p-2 rounded-lg bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 transition-colors"
        >
          <MessageSquarePlus className="h-5 w-5" />
        </button>
      </div>
    );
  }

  return (
    <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700 flex flex-col flex-1 min-h-0">
      <button
        type="button"
        onClick={onNewChat}
        className="w-full min-h-[44px] md:min-h-[36px] flex items-center justify-center gap-2 px-3 py-2 rounded-xl md:rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-sm md:text-xs font-semibold transition-all mb-2.5 flex-shrink-0"
      >
        <MessageSquarePlus className="h-4 w-4" />
        <span>New Consultation</span>
      </button>

      <div className="relative mb-2.5 flex-shrink-0">
        <Search className="h-4 w-4 md:h-3.5 md:w-3.5 text-gray-400 absolute left-3 md:left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search chats..."
          className="w-full min-h-[42px] md:min-h-[34px] pl-9 md:pl-8 pr-9 md:pr-7 py-1.5 text-base md:text-xs rounded-xl md:rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Clear search"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] md:min-h-0 md:min-w-0 md:p-1 flex items-center justify-center text-gray-400 hover:text-gray-600"
          >
            <X className="h-4 w-4 md:h-3.5 md:w-3.5" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden pr-0.5 space-y-3 min-h-0">
        {isLoading ? (
          <div className="flex items-center gap-2 px-2 py-4 text-xs text-gray-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>Loading history...</span>
          </div>
        ) : groups.length === 0 ? (
          <p className="px-2 py-3 text-xs text-gray-400 leading-relaxed">
            {searchQuery
              ? "No matching consultations."
              : isSignedIn
              ? "No saved consultations yet. Start chatting to create one."
              : clerkEnabled
              ? "Guest chats are saved automatically on this device. Start chatting — no sign-up required."
              : "Chats are saved automatically on this device. Start chatting to create one."}
          </p>
        ) : (
          groups.map((group) => (
            <div key={group.label} className="space-y-1">
              <div className="px-2 text-[11px] md:text-[10px] font-semibold tracking-wider text-gray-400 dark:text-gray-500">
                {group.label}
              </div>
              {group.items.map((conv) => {
                const isActive = conv.id === activeConversationId;
                const isEditing = editingId === conv.id;
                const isBusy = busyId === conv.id;

                return (
                  <div
                    key={conv.id}
                    onClick={() => {
                      if (!isEditing) onSelectConversation(conv.id);
                    }}
                    className={cn(
                      "group relative flex items-center gap-1.5 min-h-[44px] md:min-h-[36px] px-2.5 py-2 rounded-xl md:rounded-lg text-sm md:text-xs cursor-pointer transition-colors",
                      isActive
                        ? "bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-200 font-medium"
                        : "text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700/60"
                    )}
                  >
                    {isEditing ? (
                      <div
                        className="flex items-center gap-1 w-full"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitRename(conv.id);
                            if (e.key === "Escape") setEditingId(null);
                          }}
                          className="flex-1 min-w-0 min-h-[36px] md:min-h-0 px-2 py-1 text-base md:text-xs rounded-lg border border-blue-400 bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => commitRename(conv.id)}
                          aria-label="Save title"
                          className="min-h-[36px] min-w-[36px] md:min-h-0 md:min-w-0 p-1.5 md:p-1 flex items-center justify-center text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/40 rounded-lg"
                        >
                          <Check className="h-4 w-4 md:h-3.5 md:w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label="Cancel rename"
                          className="min-h-[36px] min-w-[36px] md:min-h-0 md:min-w-0 p-1.5 md:p-1 flex items-center justify-center text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg"
                        >
                          <X className="h-4 w-4 md:h-3.5 md:w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        {conv.is_pinned && (
                          <Pin className="h-3.5 w-3.5 md:h-3 md:w-3 flex-shrink-0 text-blue-500" />
                        )}
                        <span className="truncate flex-1">{conv.title}</span>
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400 flex-shrink-0" />
                        ) : (
                          <div className="flex md:hidden md:group-hover:flex items-center gap-0.5 flex-shrink-0">
                            <button
                              type="button"
                              onClick={(e) => handlePin(conv, e)}
                              title={conv.is_pinned ? "Unpin" : "Pin"}
                              aria-label={conv.is_pinned ? "Unpin chat" : "Pin chat"}
                              className={cn(
                                "min-h-[34px] min-w-[34px] md:min-h-0 md:min-w-0 p-1.5 md:p-1 flex items-center justify-center rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600",
                                conv.is_pinned ? "text-blue-600 dark:text-blue-400" : "text-gray-500"
                              )}
                            >
                              <Pin className="h-3.5 w-3.5 md:h-3 md:w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => startEditing(conv, e)}
                              title="Rename"
                              aria-label="Rename chat"
                              className="min-h-[34px] min-w-[34px] md:min-h-0 md:min-w-0 p-1.5 md:p-1 flex items-center justify-center rounded-lg text-gray-500 hover:bg-gray-200 dark:hover:bg-gray-600"
                            >
                              <Pencil className="h-3.5 w-3.5 md:h-3 md:w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleDelete(conv.id, e)}
                              title="Delete"
                              aria-label="Delete chat"
                              className="min-h-[34px] min-w-[34px] md:min-h-0 md:min-w-0 p-1.5 md:p-1 flex items-center justify-center rounded-lg text-gray-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/40"
                            >
                              <Trash2 className="h-3.5 w-3.5 md:h-3 md:w-3" />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
