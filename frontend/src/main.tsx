import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { OptionalClerkProvider } from "@/lib/clerkAuth";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <OptionalClerkProvider>
    <App />
  </OptionalClerkProvider>
);
