"use client";

import { cn } from "@/lib/utils";
import React, { useState, createContext, useContext } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Menu, X } from "lucide-react";
import { Link as RouterLink } from "react-router-dom";

interface Links {
  label: string;
  href: string;
  icon: React.JSX.Element | React.ReactNode;
}

interface SidebarContextProps {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  animate: boolean;
}

const SidebarContext = createContext<SidebarContextProps | undefined>(
  undefined
);

export const useSidebar = () => {
  const context = useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider");
  }
  return context;
};

export const SidebarProvider = ({
  children,
  open: openProp,
  setOpen: setOpenProp,
  animate = true,
}: {
  children: React.ReactNode;
  open?: boolean;
  setOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  animate?: boolean;
}) => {
  const [openState, setOpenState] = useState(false);

  const open = openProp !== undefined ? openProp : openState;
  const setOpen = setOpenProp !== undefined ? setOpenProp : setOpenState;

  return (
    <SidebarContext.Provider value={{ open, setOpen, animate }}>
      {children}
    </SidebarContext.Provider>
  );
};

export const Sidebar = ({
  children,
  open,
  setOpen,
  animate,
}: {
  children: React.ReactNode;
  open?: boolean;
  setOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  animate?: boolean;
}) => {
  return (
    <SidebarProvider open={open} setOpen={setOpen} animate={animate}>
      {children}
    </SidebarProvider>
  );
};

interface SidebarBodyProps extends React.ComponentProps<typeof motion.div> {
  mobileTitle?: string;
  mobileHeaderRight?: React.ReactNode;
}

export const SidebarBody = ({
  mobileTitle,
  mobileHeaderRight,
  ...props
}: SidebarBodyProps) => {
  return (
    <>
      <DesktopSidebar {...props} />
      <MobileSidebar
        className={props.className}
        mobileTitle={mobileTitle}
        mobileHeaderRight={mobileHeaderRight}
      >
        {props.children as React.ReactNode}
      </MobileSidebar>
    </>
  );
};

export const DesktopSidebar = ({
  className,
  children,
  ...props
}: React.ComponentProps<typeof motion.div>) => {
  const { open, setOpen, animate } = useSidebar();
  return (
    <motion.div
      className={cn(
        "h-full px-4 py-4 hidden md:flex md:flex-col bg-white dark:bg-gray-800 w-[300px] flex-shrink-0 shadow-lg",
        className
      )}
      animate={{
        width: animate ? (open ? "300px" : "60px") : "300px",
      }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      {...props}
    >
      {children}
    </motion.div>
  );
};

interface MobileSidebarProps extends React.ComponentProps<"div"> {
  mobileTitle?: string;
  mobileHeaderRight?: React.ReactNode;
}

export const MobileSidebar = ({
  className,
  children,
  mobileTitle = "AI Doctor",
  mobileHeaderRight,
  ...props
}: MobileSidebarProps) => {
  const { open, setOpen } = useSidebar();
  return (
    <>
      <div
        className={cn(
          "min-h-[52px] pt-safe px-3 flex flex-row md:hidden items-center justify-between gap-2 bg-white/95 dark:bg-gray-900/95 backdrop-blur-md w-full flex-shrink-0 border-b border-gray-200 dark:border-gray-800 z-30"
        )}
        {...props}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            aria-label="Open menu and chat history"
            onClick={() => setOpen(true)}
            className="min-h-[44px] min-w-[44px] -ml-1.5 flex items-center justify-center rounded-xl text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 active:scale-95 transition-transform flex-shrink-0"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="h-6 w-6 bg-gradient-to-b from-blue-500 to-blue-700 rounded-md flex-shrink-0" />
          <span className="font-semibold text-sm text-gray-900 dark:text-white truncate">
            {mobileTitle}
          </span>
        </div>

        {mobileHeaderRight && (
          <div className="flex items-center gap-1 flex-shrink-0">
            {mobileHeaderRight}
          </div>
        )}
      </div>

      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-[100] md:hidden flex">
            <motion.button
              type="button"
              aria-label="Close navigation drawer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setOpen(false)}
              className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{
                duration: 0.24,
                ease: [0.16, 1, 0.3, 1],
              }}
              className={cn(
                "relative h-[100dvh] w-[86vw] max-w-[336px] bg-white dark:bg-gray-900 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] z-10 flex flex-col justify-between shadow-2xl border-r border-gray-200 dark:border-gray-800",
                className
              )}
            >
              <button
                type="button"
                aria-label="Close menu"
                className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 active:scale-95 transition-transform"
                onClick={() => setOpen(false)}
              >
                <X className="h-5 w-5" />
              </button>
              {children}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};

export const SidebarLink = ({
  link,
  className,
  ...props
}: {
  link: Links;
  className?: string;
}) => {
  const { open, setOpen, animate } = useSidebar();
  return (
    <RouterLink
      to={link.href}
      onClick={() => {
        if (window.innerWidth < 768) {
          setOpen(false);
        }
      }}
      className={cn(
        "flex items-center justify-start gap-3 group/sidebar min-h-[44px] py-2.5 px-2.5 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors duration-150",
        className
      )}
      {...props}
    >
      {link.icon}
      <motion.span
        animate={{
          display: animate ? (open ? "inline-block" : "none") : "inline-block",
          opacity: animate ? (open ? 1 : 0) : 1,
        }}
        className="text-gray-700 dark:text-gray-200 text-sm font-medium group-hover/sidebar:translate-x-1 transition duration-150 whitespace-pre inline-block !p-0 !m-0"
      >
        {link.label}
      </motion.span>
    </RouterLink>
  );
};