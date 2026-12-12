import React, { createContext, useContext } from "react";
import {
  ClerkProvider,
  SignInButton,
  UserButton,
  useAuth,
  useUser,
} from "@clerk/clerk-react";
import { LogIn, Cloud, CloudOff } from "lucide-react";

const PUBLISHABLE_KEY = (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || "").trim();
export const CLERK_ENABLED = Boolean(PUBLISHABLE_KEY);

export interface AppAuthState {
  clerkEnabled: boolean;
  isLoaded: boolean;
  isSignedIn: boolean;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  getToken: () => Promise<string | null>;
}

const DEFAULT_AUTH_STATE: AppAuthState = {
  clerkEnabled: false,
  isLoaded: true,
  isSignedIn: false,
  userId: null,
  userName: null,
  userEmail: null,
  getToken: async () => null,
};

const AppAuthContext = createContext<AppAuthState>(DEFAULT_AUTH_STATE);

function ClerkAuthBridge({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const { user } = useUser();

  const value: AppAuthState = {
    clerkEnabled: true,
    isLoaded,
    isSignedIn: Boolean(isSignedIn),
    userId: userId ?? null,
    userName: user?.fullName || user?.firstName || user?.username || null,
    userEmail: user?.primaryEmailAddress?.emailAddress || null,
    getToken: async () => {
      try {
        return await getToken();
      } catch {
        return null;
      }
    },
  };

  return (
    <AppAuthContext.Provider value={value}>{children}</AppAuthContext.Provider>
  );
}

export function OptionalClerkProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!CLERK_ENABLED) {
    return (
      <AppAuthContext.Provider value={DEFAULT_AUTH_STATE}>
        {children}
      </AppAuthContext.Provider>
    );
  }

  return (
    <ClerkProvider publishableKey={PUBLISHABLE_KEY} afterSignOutUrl="/">
      <ClerkAuthBridge>{children}</ClerkAuthBridge>
    </ClerkProvider>
  );
}

export function useAppAuth(): AppAuthState {
  return useContext(AppAuthContext);
}

export function SidebarAccountControl({ open }: { open: boolean }) {
  const { clerkEnabled, isLoaded, isSignedIn, userName, userEmail } = useAppAuth();

  if (!clerkEnabled) {
    return (
      <div className="flex items-center gap-2.5 px-2 py-2 rounded-lg text-xs text-gray-500 dark:text-gray-400">
        <CloudOff className="h-4 w-4 flex-shrink-0 text-gray-400" />
        {open && (
          <span className="truncate">Guest mode (local storage)</span>
        )}
      </div>
    );
  }

  if (!isLoaded) {
    return (
      <div className="flex items-center gap-2.5 px-2 py-2 text-xs text-gray-400">
        <div className="h-7 w-7 rounded-full bg-gray-200 dark:bg-gray-700 animate-pulse flex-shrink-0" />
        {open && <span>Loading account...</span>}
      </div>
    );
  }

  if (isSignedIn) {
    return (
      <div className="flex items-center gap-2.5 px-1.5 py-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700/60 transition-colors">
        <div className="flex-shrink-0">
          <UserButton
            appearance={{
              elements: {
                avatarBox: "h-7 w-7",
              },
            }}
          />
        </div>
        {open && (
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-gray-800 dark:text-gray-100 truncate">
              {userName || "Signed In"}
            </div>
            <div className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 truncate">
              <Cloud className="h-3 w-3 flex-shrink-0" />
              <span className="truncate">{userEmail || "Synced to Neon"}</span>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <SignInButton mode="modal">
        <button
          type="button"
          className="w-full min-h-[44px] md:min-h-[36px] flex items-center justify-center md:justify-start gap-2.5 px-3 py-2 rounded-xl md:rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-sm md:text-xs font-semibold transition-all shadow-xs"
        >
          <LogIn className="h-4 w-4 flex-shrink-0" />
          {open && <span className="truncate">Sign in for cloud sync</span>}
        </button>
      </SignInButton>
      {open && (
        <p className="px-1 text-[11px] md:text-[10px] text-gray-500 dark:text-gray-400 leading-snug">
          Optional — full features work in Guest Mode on this device.
        </p>
      )}
    </div>
  );
}

export function OptionalSignInPill({ onSkip }: { onSkip: () => void }) {
  const { clerkEnabled, isLoaded, isSignedIn } = useAppAuth();
  if (!clerkEnabled || !isLoaded || isSignedIn) return null;

  return (
    <div className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/40 pl-3 pr-2 min-h-[38px] text-xs text-blue-700 dark:text-blue-200 whitespace-nowrap shrink-0">
      <SignInButton mode="modal">
        <button
          type="button"
          className="font-semibold hover:underline inline-flex items-center gap-1 whitespace-nowrap"
        >
          <LogIn className="h-3.5 w-3.5 flex-shrink-0" />
          <span>Sign in</span>
        </button>
      </SignInButton>
      <span className="text-blue-300 dark:text-blue-700" aria-hidden="true">·</span>
      <button
        type="button"
        onClick={onSkip}
        className="text-xs font-medium text-blue-600/80 dark:text-blue-300/80 hover:text-blue-800 dark:hover:text-white px-1 py-1 rounded whitespace-nowrap"
      >
        Skip
      </button>
    </div>
  );
}
