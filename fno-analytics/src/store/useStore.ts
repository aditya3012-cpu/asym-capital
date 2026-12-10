"use client";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Leg, WhatIf } from "@/lib/strategy/types";
import { MAX_ALERTS, sanitizeAlerts, type PriceAlert } from "@/lib/alerts";

export interface OISnapshot {
  t: number; // epoch ms
  symbol: string;
  expiry: string;
  spot: number;
  pcr: number;
  strikes: Record<number, { ce: number; pe: number }>; // OI by strike
  totals: { ce: number; pe: number };
}

interface State {
  symbol: string;
  expiry: string | undefined;
  legs: Leg[];
  whatIf: WhatIf;
  savedStrategies: { name: string; symbol: string; legs: Leg[]; savedAt: number }[];
  oiHistory: OISnapshot[];
  watchStrikes: number[];
  /** Flat brokerage per executed order (₹), used by the charges estimate. */
  brokeragePerOrder: number;
  setBrokerage: (v: number) => void;
  alerts: PriceAlert[];
  addAlert: (a: Omit<PriceAlert, "id" | "createdAt">) => void;
  removeAlert: (id: string) => void;
  markAlertsFired: (fired: { id: string; value: number }[]) => void;
  rearmAlert: (id: string) => void;
  setSymbol: (s: string) => void;
  setExpiry: (e: string | undefined) => void;
  setLegs: (legs: Leg[]) => void;
  addLeg: (leg: Leg) => void;
  updateLeg: (id: string, patch: Partial<Leg>) => void;
  removeLeg: (id: string) => void;
  clearLegs: () => void;
  setWhatIf: (w: Partial<WhatIf>) => void;
  saveStrategy: (name: string) => void;
  loadStrategy: (i: number) => void;
  deleteStrategy: (i: number) => void;
  pushOISnapshot: (s: OISnapshot) => void;
  toggleWatchStrike: (k: number) => void;
}

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      symbol: "NIFTY",
      expiry: undefined,
      legs: [],
      whatIf: { targetDays: 0, ivShift: 0, rate: 6.5 },
      savedStrategies: [],
      oiHistory: [],
      watchStrikes: [],
      brokeragePerOrder: 20,
      alerts: [],
      addAlert: (a) => set({ alerts: [...get().alerts, { ...a, id: `al-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, createdAt: Date.now() }].slice(-MAX_ALERTS) }),
      removeAlert: (id) => set({ alerts: get().alerts.filter((a) => a.id !== id) }),
      markAlertsFired: (fired) => {
        const t = Date.now();
        const by = new Map(fired.map((f) => [f.id, f.value]));
        set({ alerts: get().alerts.map((a) => (by.has(a.id) ? { ...a, firedAt: t, firedValue: by.get(a.id) } : a)) });
      },
      rearmAlert: (id) => set({ alerts: get().alerts.map((a) => (a.id === id ? { ...a, firedAt: undefined, firedValue: undefined } : a)) }),
      setBrokerage: (v) => set({ brokeragePerOrder: Math.max(0, Math.min(v, 1000)) }),
      setSymbol: (symbol) => set({ symbol, expiry: undefined, legs: [], watchStrikes: [] }),
      setExpiry: (expiry) => set({ expiry }),
      setLegs: (legs) => set({ legs }),
      addLeg: (leg) => set({ legs: [...get().legs, leg] }),
      updateLeg: (id, patch) => set({ legs: get().legs.map((l) => (l.id === id ? { ...l, ...patch } : l)) }),
      removeLeg: (id) => set({ legs: get().legs.filter((l) => l.id !== id) }),
      clearLegs: () => set({ legs: [] }),
      setWhatIf: (w) => set({ whatIf: { ...get().whatIf, ...w } }),
      saveStrategy: (name) => set({ savedStrategies: [{ name, symbol: get().symbol, legs: get().legs, savedAt: Date.now() }, ...get().savedStrategies].slice(0, 30) }),
      loadStrategy: (i) => {
        const s = get().savedStrategies[i];
        if (s) set({ symbol: s.symbol, expiry: undefined, legs: s.legs });
      },
      deleteStrategy: (i) => set({ savedStrategies: get().savedStrategies.filter((_, j) => j !== i) }),
      pushOISnapshot: (s) => {
        const h = get().oiHistory.filter((x) => Date.now() - x.t < 8 * 3600_000);
        const last = h[h.length - 1];
        if (last && last.symbol === s.symbol && last.expiry === s.expiry && s.t - last.t < 60_000) return;
        set({ oiHistory: [...h, s].slice(-240) });
      },
      toggleWatchStrike: (k) => {
        const w = get().watchStrikes;
        set({ watchStrikes: w.includes(k) ? w.filter((x) => x !== k) : [...w, k].sort((a, b) => a - b).slice(-6) });
      },
    }),
    {
      name: "fno-terminal-v1",
      version: 3,
      // v1 → v2: legs gained `disabled`, whatIf is validated, brokerage setting added. v3: alerts.
      migrate: (persisted) => {
        const p = (persisted ?? {}) as Partial<State>;
        const w = p.whatIf;
        return {
          ...p,
          legs: Array.isArray(p.legs) ? p.legs : [],
          whatIf: { targetDays: Number(w?.targetDays) || 0, ivShift: Number(w?.ivShift) || 0, rate: isFinite(Number(w?.rate)) ? Number(w?.rate) : 6.5 },
          brokeragePerOrder: isFinite(Number(p.brokeragePerOrder)) ? Number(p.brokeragePerOrder) : 20,
          alerts: sanitizeAlerts(p.alerts),
        } as State;
      },
      partialize: (s) => ({ symbol: s.symbol, expiry: s.expiry, legs: s.legs, whatIf: s.whatIf, savedStrategies: s.savedStrategies, oiHistory: s.oiHistory, watchStrikes: s.watchStrikes, brokeragePerOrder: s.brokeragePerOrder, alerts: s.alerts }),
    },
  ),
);
