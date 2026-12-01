import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { restoreProgressBackupIfNeeded } from "./game/updater";

async function waitForFonts(): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) return;
  try {
    await Promise.all([
      document.fonts.load('400 1em "Yameno Demo"'),
      document.fonts.load('700 1em "Rubik"'),
      document.fonts.load('400 1em "Plus Jakarta Sans"'),
      document.fonts.ready,
    ]);
  } catch {
    /* ignore font preload errors so boot never hangs */
  }
}

async function boot() {
  await Promise.race([
    Promise.all([restoreProgressBackupIfNeeded(), waitForFonts()]),
    new Promise<void>((resolve) => setTimeout(resolve, 400)),
  ]);

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}

void boot();
