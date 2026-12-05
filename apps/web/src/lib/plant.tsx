import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import type { PlantInfo } from "./identity.ts";
import { useReady } from "./session.tsx";

export type PlantChoice = "all" | (string & {});

interface PlantContextValue {
  /** What the top bar shows: every plant of the login, or one. */
  choice: PlantChoice;
  setChoice: (choice: PlantChoice) => void;
  /** Plants the screens should cover for the current choice. */
  plants: PlantInfo[];
  /** One concrete plant for forms that need exactly one (new trip). */
  formPlant: PlantInfo | undefined;
}

const PlantContext = createContext<PlantContextValue | null>(null);
const KEY = "crusherdesk.plant";

export function PlantProvider({ children }: { children: ReactNode }) {
  const { identity } = useReady();
  const [raw, setRaw] = useState<string | null>(() => localStorage.getItem(KEY));
  // A saved plant the login no longer has (membership changed) falls back to "all".
  const choice: PlantChoice = raw && identity.plantIds.includes(raw) ? raw : "all";
  const setChoice = useCallback((next: PlantChoice) => {
    localStorage.setItem(KEY, next);
    setRaw(next);
  }, []);
  const value = useMemo<PlantContextValue>(() => {
    const plants = choice === "all" ? identity.plants : identity.plants.filter((p) => p.id === choice);
    return { choice, setChoice, plants, formPlant: plants[0] };
  }, [choice, identity.plants, setChoice]);
  return <PlantContext.Provider value={value}>{children}</PlantContext.Provider>;
}

export function usePlant(): PlantContextValue {
  const ctx = useContext(PlantContext);
  if (!ctx) throw new Error("usePlant outside PlantProvider");
  return ctx;
}
