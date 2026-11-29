import type { ResolvedAppearance } from "@rakazo/ui-tokens";
import { useSyncExternalStore } from "react";

function readAppearance(): ResolvedAppearance {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

function subscribeAppearance(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

/** The page's light or dark theme, updated when it changes. */
export function usePageAppearance(): ResolvedAppearance {
  return useSyncExternalStore<ResolvedAppearance>(
    subscribeAppearance,
    readAppearance,
    () => "dark",
  );
}
