import { Capacitor } from "@capacitor/core";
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
  const tasks: Promise<unknown>[] = [waitForFonts()];
  if (Capacitor.isNativePlatform()) {
    tasks.push(restoreProgressBackupIfNeeded());
  }
  await Promise.race([
    Promise.all(tasks),
    new Promise<void>((resolve) => setTimeout(resolve, 400)),
  ]);

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}

void boot();
