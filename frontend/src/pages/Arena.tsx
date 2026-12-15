import { useState } from "react";
import { Link } from "react-router-dom";
import { Sidebar, SidebarBody, SidebarLink } from "@/components/ui/sidebar";
import {
  ArrowLeftRight,
  Construction,
  LayoutDashboard,
  MessageSquare,
  ScanLine,
} from "lucide-react";
import { SidebarAccountControl } from "@/lib/clerkAuth";
import { motion } from "framer-motion";

export default function Arena() {
  const [open, setOpen] = useState(false);

  const links = [
    {
      label: "Home",
      href: "/",
      icon: <LayoutDashboard className="text-foreground h-5 w-5 flex-shrink-0" />,
    },
    {
      label: "AI Chat",
      href: "/chat",
      icon: <MessageSquare className="text-foreground h-5 w-5 flex-shrink-0" />,
    },
    {
      label: "Strip Scanner",
      href: "/scanner",
      icon: <ScanLine className="text-foreground h-5 w-5 flex-shrink-0" />,
    },
    {
      label: "Model Arena",
      href: "/arena",
      icon: <ArrowLeftRight className="text-foreground h-5 w-5 flex-shrink-0" />,
    },
  ];

  return (
    <div className="flex flex-col md:flex-row h-[100dvh] w-full overflow-hidden bg-background">
      <Sidebar open={open} setOpen={setOpen}>
        <SidebarBody
          className="justify-between gap-6"
          mobileTitle="Model Arena"
          mobileHeaderRight={
            <Link
              to="/chat"
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200 text-xs font-semibold whitespace-nowrap"
            >
              <MessageSquare className="h-4 w-4" />
              <span>AI Chat</span>
            </Link>
          }
        >
          <div className="flex flex-col flex-1 overflow-y-auto overflow-x-hidden">
            <div className="mt-8 md:mt-6 flex flex-col gap-1">
              {links.map((link, idx) => (
                <SidebarLink key={idx} link={link} />
              ))}
            </div>
          </div>
          <div className="pt-2 border-t border-gray-200 dark:border-gray-700 flex-shrink-0">
            <SidebarAccountControl open={open} />
          </div>
        </SidebarBody>
      </Sidebar>

      <main className="flex flex-1 flex-col items-center justify-center p-6 sm:p-10 overflow-y-auto">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-lg w-full rounded-2xl border border-border bg-card p-6 sm:p-8 text-center space-y-5 shadow-sm"
        >
          <div className="mx-auto h-14 w-14 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 flex items-center justify-center">
            <Construction className="h-7 w-7 text-amber-600 dark:text-amber-400" />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              In Further Development
            </p>
            <h1 className="text-xl sm:text-2xl font-bold text-foreground">
              Model Arena Is Being Upgraded
            </h1>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Side-by-side comparison across multiple medical AI models is currently in further development. In the meantime, you can consult Dr. Vaani directly or scan any medicine strip for cheaper same-salt generics.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Link
              to="/chat"
              className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-5 py-2.5 transition-colors whitespace-nowrap"
            >
              <MessageSquare className="h-4 w-4" />
              <span>Open AI Chat</span>
            </Link>
            <Link
              to="/scanner"
              className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 text-sm font-semibold px-5 py-2.5 transition-colors whitespace-nowrap"
            >
              <ScanLine className="h-4 w-4" />
              <span>Open Strip Scanner</span>
            </Link>
          </div>
        </motion.div>
      </main>
    </div>
  );
}