"use client";

import { useEffect, useRef } from "react";

const W = 220;
const H = 120;
const COUNT = 140;

type Mote = { a: number; r: number; speed: number; rise: number; phase: number; size: number; tint: number; y: number };

const seed = (): Mote => {
  // Denser near the brain, thinning out into the haze.
  const r = Math.pow(Math.random(), 0.7);
  return {
    a: Math.random() * Math.PI * 2,
    r,
    speed: (0.08 + Math.random() * 0.22) * (Math.random() < 0.5 ? -1 : 1),
    rise: 2 + Math.random() * 6,
    phase: Math.random() * Math.PI * 2,
    size: Math.random() < 0.15 ? 1.5 : 1,
    tint: Math.random(),
    y: -18 + Math.random() * 24,
  };
};

/**
 * A slow halo of dust behind the logo brain, where the sky haze glows: the
 * grains circle the brain on a flattened orbit, rise a little, and twinkle.
 * Hovering the mark (`active`) stirs them faster and brighter. Reduced motion
 * keeps one still frame.
 */
export function BrainDust({ active }: { active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const motes = Array.from({ length: COUNT }, seed);
    let raf = 0;
    let last = 0;
    let energy = 0;

    const draw = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 0;
      last = now;
      energy += ((activeRef.current ? 1 : 0) - energy) * Math.min(dt * 4, 1);
      const t = now / 1000;
      ctx.clearRect(0, 0, W, H);
      for (const m of motes) {
        m.a += m.speed * (1 + energy * 2.5) * dt;
        m.y -= m.rise * (1 + energy) * dt;
        // Grains that rise out of the halo start again lower down.
        if (m.y < -18) Object.assign(m, seed(), { y: 6 });
        const rx = 34 + m.r * 74;
        const ry = 12 + m.r * 40;
        const x = W / 2 + Math.cos(m.a) * rx;
        const y = H / 2 + Math.sin(m.a) * ry + m.y;
        const twinkle = 0.55 + 0.45 * Math.sin(t * (1.5 + m.r * 2) + m.phase);
        const fade = 1 - m.r * 0.75;
        const a = Math.min(1, twinkle * fade * (0.45 + energy * 0.45) * Math.min(1, (m.y + 18) / 8));
        ctx.fillStyle =
          m.tint < 0.5
            ? `rgba(140, 240, 190, ${a})`
            : m.tint < 0.8
              ? `rgba(150, 190, 245, ${a})`
              : `rgba(245, 247, 252, ${a})`;
        ctx.fillRect(Math.round(x), Math.round(y), m.size, m.size);
      }
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={canvasRef} className="brand-dust" style={{ width: W, height: H }} aria-hidden />;
}
