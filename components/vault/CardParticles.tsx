"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

const CARD = ".mind-card-shell";
/** Seconds the trace takes to run from the pointer round to the far side. */
const TRACE = 0.42;
/** Seconds the dashes stay gone after the fronts meet, before they grow back. */
const LINGER = 0.35;
const MAX_GRAINS = 900;

type Grain = {
  /** Where on the perimeter it was born, so it follows the card on scroll. */
  card: Element;
  ox: number;
  oy: number;
  /** Drift away from the edge, in CSS px. */
  dx: number;
  dy: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  tint: number;
  /** Seconds a trace grain sits on the line before it breaks away (0: free from birth). */
  hold: number;
};

/** A card's box in viewport px, with its corner radius. */
type Box = { x: number; y: number; w: number; h: number; r: number };

/** Total length of the rounded outline. */
function perimeterOf(b: Box) {
  return 2 * (b.w - 2 * b.r) + 2 * (b.h - 2 * b.r) + 2 * Math.PI * b.r;
}

/**
 * A point on the rounded outline at distance `s` clockwise from the end of
 * the top-left corner, with its outward normal (n) and direction of travel (t).
 */
function onPerimeter(b: Box, s: number) {
  const { w, h, r } = b;
  const per = perimeterOf(b);
  s = ((s % per) + per) % per;
  const arc = (Math.PI * r) / 2;
  const straight = (len: number, x0: number, y0: number, tx: number, ty: number) => {
    if (s < len) return { x: x0 + tx * s, y: y0 + ty * s, nx: ty, ny: -tx, tx, ty };
    s -= len;
    return null;
  };
  const corner = (cx: number, cy: number, a0: number) => {
    if (s < arc) {
      const a = a0 + (r ? s / r : 0);
      const nx = Math.cos(a);
      const ny = Math.sin(a);
      return { x: cx + nx * r, y: cy + ny * r, nx, ny, tx: -ny, ty: nx };
    }
    s -= arc;
    return null;
  };
  return (
    straight(w - 2 * r, r, 0, 1, 0) ??
    corner(w - r, r, -Math.PI / 2) ??
    straight(h - 2 * r, w, r, 0, 1) ??
    corner(w - r, h - r, 0) ??
    straight(w - 2 * r, w - r, h, -1, 0) ??
    corner(r, h - r, Math.PI / 2) ??
    straight(h - 2 * r, 0, h - r, 0, -1) ??
    corner(r, r, Math.PI) ?? { x: r, y: 0, nx: 0, ny: -1, tx: 1, ty: 0 }
  );
}

/** Outline distance of the point closest to (px, py), box-relative. Sampled; it runs once per press. */
function nearestS(b: Box, px: number, py: number) {
  const per = perimeterOf(b);
  let best = 0;
  let bestD = Infinity;
  for (let s = 0; s < per; s += 3) {
    const p = onPerimeter(b, s);
    const d = (p.x - px) ** 2 + (p.y - py) ** 2;
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

/**
 * Pressing a card (opening it, copying its link, opening the site: anything
 * inside it) traces its whole outline in fine dust once: the grains start
 * where you pressed, run round both ways until they meet on the far side,
 * then break off the edge and drift away. It is feedback for "you did
 * something with this one", so plain hovering stays calm. The card gets
 * [data-dust] meanwhile, which dissolves a dashed border behind the fronts;
 * the dashes grow back once the dust has gone. One fixed canvas serves the
 * whole feed, clipped to the scroll box so nothing paints over the bars.
 * Mouse, touch, pen and keyboard all trigger it; reduced motion turns it off.
 */
const noop = () => () => {};

export function CardParticles() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Portalled to <body> after hydration, so the feed's transforms (glitches,
  // press scale) never become the fixed canvas's containing block.
  const mounted = useSyncExternalStore(noop, () => true, () => false);

  useEffect(() => {
    if (!mounted) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");

    const grains: Grain[] = [];
    type Active = { card: Element; s0: number; t: number };
    let active: Active | null = null;
    /** Marks the card, so CSS can dissolve its own border as the trace runs. */
    const setActive = (next: Active | null) => {
      if (active && active.card !== next?.card) {
        active.card.removeAttribute("data-dust");
        // The gap in the dashes closes again (a CSS transition on the vars).
        const line = lineOf(active.card);
        if (line) {
          const from = parseFloat(line.style.getPropertyValue("--dust-from")) || 0;
          const span = parseFloat(line.style.getPropertyValue("--dust-span")) || 0;
          line.style.setProperty("--dust-from", `${from + span / 2}deg`);
          line.style.setProperty("--dust-span", "0deg");
        }
      }
      next?.card.setAttribute("data-dust", "");
      active = next;
    };
    let raf = 0;
    let last = 0;
    let dpr = 1;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
    };
    resize();

    /** A dashed outline drawn by the card itself, which the dust replaces. */
    function lineOf(card: Element) {
      return (card.matches("[data-dust-line]") ? card : card.querySelector("[data-dust-line]")) as HTMLElement | null;
    }

    /** Clockwise angle (0deg = up) of a box-relative point around the box centre: what conic-gradient uses. */
    const angleOf = (b: Box, x: number, y: number) =>
      ((Math.atan2(x - b.w / 2, -(y - b.h / 2)) * 180) / Math.PI + 360) % 360;

    const radii = new WeakMap<Element, number>();
    const boxOf = (el: Element): Box => {
      const rect = el.getBoundingClientRect();
      let r = radii.get(el);
      if (r === undefined) {
        r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
        radii.set(el, r);
      }
      r = Math.min(r, rect.width / 2, rect.height / 2);
      return { x: rect.left, y: rect.top, w: rect.width, h: rect.height, r };
    };

    /** The visible part of the feed: its scroll box minus the sticky bar. */
    const clipFor = (card: Element) => {
      const scroller = card.closest(".feed-scroller");
      const r = (scroller ?? document.documentElement).getBoundingClientRect();
      let top = Math.max(r.top, 0);
      const bar = scroller?.querySelector(".feed-sticky-bar");
      if (bar) top = Math.max(top, bar.getBoundingClientRect().bottom);
      return { x: r.left - 24, y: top, w: r.width + 48, h: Math.min(r.bottom, window.innerHeight) - top };
    };

    const spawn = (card: Element, b: Box, s: number, burst: boolean) => {
      if (grains.length >= MAX_GRAINS) return;
      const p = onPerimeter(b, s);
      // On the 1px border line itself, so the dashes become the grains.
      const jitter = -0.5 + (Math.random() - 0.5) * 0.8;
      const flow = (Math.random() < 0.5 ? -1 : 1) * (burst ? 0 : 4 + Math.random() * 10);
      // Trace grains sit still on the line for a beat, a dotted copy of the
      // dashes they replace, then break away (see the kick below), so no
      // outline is left behind. Later grains shed straight off.
      const out = burst ? 0.5 * Math.random() : 6 + Math.random() * 14;
      grains.push({
        card,
        ox: p.x + p.nx * jitter,
        oy: p.y + p.ny * jitter,
        dx: 0,
        dy: 0,
        vx: p.nx * out + p.tx * flow,
        vy: p.ny * out + p.ty * flow - 2,
        age: 0,
        life: (burst ? 0.9 : 0.55) + Math.random() * (burst ? 0.7 : 0.8),
        size: Math.random() < 0.12 ? 1.6 : 1,
        tint: Math.random(),
        hold: burst ? 0.12 + Math.random() * 0.3 : 0,
      });
    };

    const frame = (now: number) => {
      const dt = Math.min((now - (last || now)) / 1000, 1 / 30);
      last = now;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (active && !active.card.isConnected) setActive(null);
      if (active) {
        const b = boxOf(active.card);
        const per = perimeterOf(b);
        const prev = Math.min(active.t / TRACE, 1);
        active.t += dt;
        const reach = Math.min(active.t / TRACE, 1);
        // Ease the fronts so they shoot off fast and slow into the meeting.
        const ease = (k: number) => 1 - Math.pow(1 - k, 3);
        const from = (ease(prev) * per) / 2;
        const to = (ease(reach) * per) / 2;
        // The two running fronts: a dense run of grains each way.
        for (let s = from; s < to; s += 1.4) {
          spawn(active.card, b, active.s0 + s, true);
          spawn(active.card, b, active.s0 - s, true);
        }
        // The card's dashes vanish exactly behind the two fronts.
        const line = lineOf(active.card);
        if (line) {
          const done = reach >= 1;
          const a = onPerimeter(b, active.s0 - to);
          const z = onPerimeter(b, active.s0 + to);
          const start = angleOf(b, a.x, a.y);
          const span = done ? 360 : (angleOf(b, z.x, z.y) - start + 360) % 360;
          line.style.setProperty("--dust-from", `${start.toFixed(2)}deg`);
          line.style.setProperty("--dust-span", `${(to > 0 && span === 0 ? 360 : span).toFixed(2)}deg`);
        }
        // One pass only: once the dust has had a moment, the dashes return.
        if (active.t >= TRACE + LINGER) setActive(null);
      }

      let clip: ReturnType<typeof clipFor> | null = null;
      let clipCard: Element | null = null;
      const boxes = new Map<Element, Box>();
      for (let i = grains.length - 1; i >= 0; i--) {
        const g = grains[i];
        g.age += dt;
        if (g.age >= g.life || !g.card.isConnected) {
          grains.splice(i, 1);
          continue;
        }
        if (g.hold > 0 && g.age >= g.hold) {
          // Break away from the line: mostly outward, a little sideways and up.
          g.hold = 0;
          const b = boxOf(g.card);
          const nx = g.ox - b.w / 2;
          const ny = g.oy - b.h / 2;
          const len = Math.hypot(nx, ny) || 1;
          const kick = 12 + Math.random() * 26;
          g.vx += (nx / len) * kick + (Math.random() - 0.5) * 14;
          g.vy += (ny / len) * kick + (Math.random() - 0.5) * 14 - 4;
        }
        const drag = Math.exp(-dt * 2.4);
        g.vx *= drag;
        g.vy = g.vy * drag - 6 * dt;
        g.dx += g.vx * dt;
        g.dy += g.vy * dt;
      }

      ctx.save();
      for (const g of grains) {
        if (g.card !== clipCard) {
          if (clipCard) {
            ctx.restore();
            ctx.save();
          }
          clipCard = g.card;
          clip = clipFor(g.card);
          ctx.beginPath();
          ctx.rect(clip.x, clip.y, clip.w, Math.max(clip.h, 0));
          ctx.clip();
        }
        let b = boxes.get(g.card);
        if (!b) boxes.set(g.card, (b = boxOf(g.card)));
        const k = g.age / g.life;
        const a = (k < 0.12 ? k / 0.12 : 1 - (k - 0.12) / 0.88) * 0.9;
        // Mostly white dust, some of it the page's sky blue and haze green.
        ctx.fillStyle =
          g.tint < 0.6
            ? `rgba(245, 247, 252, ${a})`
            : g.tint < 0.85
              ? `rgba(150, 190, 245, ${a})`
              : `rgba(140, 240, 190, ${a})`;
        const x = Math.round(b.x + g.ox + g.dx);
        const y = Math.round(b.y + g.oy + g.dy);
        ctx.fillRect(x, y, g.size, g.size);
      }
      ctx.restore();

      if (active || grains.length) raf = requestAnimationFrame(frame);
      else {
        raf = 0;
        last = 0;
      }
    };

    const wake = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    /** Run the trace on the card around `target`, starting nearest (x, y). */
    const burst = (target: EventTarget | null, x: number, y: number) => {
      if (motion.matches) return;
      const card = (target as Element | null)?.closest?.(CARD);
      if (!card) return;
      // A second press on the same card starts a fresh pass from there.
      if (active?.card === card) setActive(null);
      const b = boxOf(card);
      setActive({ card, s0: nearestS(b, x - b.x, y - b.y), t: 0 });
      wake();
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      burst(e.target, e.clientX, e.clientY);
    };

    // Enter or Space on a focused card or its buttons: start from the bottom middle.
    const onClick = (e: MouseEvent) => {
      if (e.detail !== 0) return;
      const card = (e.target as Element | null)?.closest?.(CARD);
      if (!card) return;
      const r = card.getBoundingClientRect();
      burst(card, r.left + r.width / 2, r.bottom);
    };

    // Capture, so a button that stops propagation (copy) still counts.
    document.addEventListener("pointerdown", onDown, { capture: true, passive: true });
    document.addEventListener("click", onClick, { capture: true, passive: true });
    window.addEventListener("resize", resize, { passive: true });
    return () => {
      setActive(null);
      cancelAnimationFrame(raf);
      document.removeEventListener("pointerdown", onDown, { capture: true });
      document.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener("resize", resize);
    };
  }, [mounted]);

  if (!mounted) return null;
  return createPortal(
    <canvas ref={canvasRef} className="card-particles" aria-hidden />,
    document.body,
  );
}
