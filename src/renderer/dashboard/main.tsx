// Dashboard window entry: no document and no drawing engine, just the file lists and the prompt starter.
import "../theme.css";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { applyTheme, setSetting } from "../settings.js";
import { Dashboard } from "./Dashboard.js";
import { TipProvider } from "../ui/kit.js";

if (new URLSearchParams(location.search).get("theme") === "light") setSetting("theme", "light");
applyTheme();
createRoot(document.getElementById("root")!).render(
  <TipProvider>
    <Dashboard />
    {/* Settings → MCP tells what it did with a toast, as in the editor. */}
    <Toaster position="bottom-center" theme="dark" />
  </TipProvider>,
);
requestAnimationFrame(() => requestAnimationFrame(() => document.body.setAttribute("data-ready", "1")));
