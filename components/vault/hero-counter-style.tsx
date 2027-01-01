"use client";

import { createContext, useContext } from "react";

/** Which link counter the feed hero shows. Only /test changes it; the home page uses split tiles. */
export type HeroCounterStyle = "odometer" | "tiles" | "watermark";

const HeroCounterStyleContext = createContext<HeroCounterStyle>("tiles");

export const HeroCounterStyleProvider = HeroCounterStyleContext.Provider;

export function useHeroCounterStyle(): HeroCounterStyle {
  return useContext(HeroCounterStyleContext);
}
