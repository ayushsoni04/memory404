"use client";

import { useEffect } from "react";
import "./glitch.css";

/**
 * The brain's bad-signal glitches, spread thinly over the rest of the library.
 * No component knows about it: one set of delegated listeners picks targets by
 * class, and a glitch is just a `data-glitch` attribute for a few hundred ms.
 *
 * Rarer than the brain on purpose: most interactions do nothing, there is a
 * cooldown between hits, and the ambient flicker comes every half minute or so.
 *
 * Link cards never glitch: on a card it read as a broken preview, not as play.
 */

const MODES = ["tear", "rgb", "invert", "scan", "crunch", "blackout", "neon"] as const;

/** Things you press. A chance that the thing itself glitches as you hit it. */
const CLICK_TARGETS = [
  "[data-group-pill] button",
  ".sidebar-browse-link",
  ".dock-segment",
  ".feed-topbar button",
  ".palette-item",
].join(",");

/** Presses that switch group: these sometimes hit the hero title instead. */
const GROUP_SWITCH = "[data-group-pill] button, .palette-item";

const CLICK_CHANCE = 0.2;
const HERO_CHANCE = 0.3;
/** No two glitches closer together than this, so it never gets busy. */
const COOLDOWN_MS = 1400;
const AMBIENT_MIN_MS = 22_000;
const AMBIENT_MAX_MS = 60_000;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];

function onScreen(el: Element) {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
}

export function DashboardGlitch() {
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let lastAt = 0;
    let ambientTimer = 0;
    const timers = new Set<number>();

    const glitch = (el: HTMLElement | null, force = false) => {
      if (!el || el.dataset.glitch) return;
      const now = performance.now();
      if (!force && now - lastAt < COOLDOWN_MS) return;
      lastAt = now;

      // Sometimes a short burst: two or three hits in quick succession.
      const hits = Math.random() < 0.3 ? 2 + Math.floor(Math.random() * 2) : 1;
      let at = 0;
      for (let i = 0; i < hits; i++) {
        const mode = pick(MODES);
        const dur = mode === "blackout" ? rand(50, 110) : rand(120, 300);
        const start = window.setTimeout(() => {
          el.dataset.glitch = mode;
          el.style.setProperty("--g-hue", `${Math.floor(rand(0, 360))}deg`);
          el.style.setProperty("--g-dx", `${rand(3, 9).toFixed(1)}px`);
          el.style.setProperty("--g-dur", `${Math.round(dur)}ms`);
          const end = window.setTimeout(() => {
            delete el.dataset.glitch;
            timers.delete(end);
          }, dur);
          timers.add(end);
          timers.delete(start);
        }, at);
        timers.add(start);
        at += dur + rand(30, 110);
      }
    };

    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const hit = target?.closest<HTMLElement>(CLICK_TARGETS);
      if (!hit) return;
      if (hit.matches(GROUP_SWITCH) && Math.random() < HERO_CHANCE) {
        // Let the title start its roll, then break the signal mid-way.
        const id = window.setTimeout(() => {
          glitch(document.querySelector<HTMLElement>(".feed-hero-title"));
          timers.delete(id);
        }, rand(80, 260));
        timers.add(id);
        return;
      }
      if (Math.random() < CLICK_CHANCE) glitch(hit);
    };

    // Ambient: now and then, something on screen flickers on its own.
    const scheduleAmbient = () => {
      ambientTimer = window.setTimeout(() => {
        if (!document.hidden) {
          const pool = [
            ...document.querySelectorAll<HTMLElement>(
              ".feed-hero-title, .feed-hero-count, .sidebar-browse-link",
            ),
          ].filter(onScreen);
          if (pool.length) glitch(pick(pool));
        }
        scheduleAmbient();
      }, rand(AMBIENT_MIN_MS, AMBIENT_MAX_MS));
    };

    document.addEventListener("click", onClick, true);
    scheduleAmbient();

    return () => {
      document.removeEventListener("click", onClick, true);
      window.clearTimeout(ambientTimer);
      for (const id of timers) window.clearTimeout(id);
      for (const el of document.querySelectorAll<HTMLElement>("[data-glitch]")) {
        delete el.dataset.glitch;
      }
    };
  }, []);

  return null;
}
