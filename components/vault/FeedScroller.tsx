"use client";

import type { ReactNode, Ref } from "react";
import { CardParticles } from "./CardParticles";

/**
 * The feed's scroll box. Cards used to dissolve into sand at the bottom of
 * the window on every scroll (Canvas UI's Particle Scroll); the dust now only
 * comes out when you press a card, tracing its outline once (CardParticles),
 * so the feed itself reads calm and the effect means "this one".
 *
 * The bottom edge borrows interfaces.rauno.me's overflow treatment: content
 * running off the bottom softens behind a blur that thickens toward the edge
 * and fades out, so the cut-off reads as "more below" instead of a hard crop.
 * Rauno fades into a flat colour; our backdrop is a moving gradient, so the
 * fade is a mask on the content and the blur is stacked backdrop-filter bands.
 */
export function FeedScroller({
  scrollRef,
  children,
}: {
  scrollRef: Ref<HTMLDivElement | null>;
  children: ReactNode;
}) {
  return (
    <div className="feed-frame relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        className="feed-scroller -ms-2 min-h-0 min-w-0 flex-1 overflow-y-auto ps-2 [scrollbar-width:thin]"
      >
        {children}
      </div>
      <div className="feed-edge-blur" aria-hidden>
        <span />
        <span />
        <span />
        <span />
      </div>
      <CardParticles />
    </div>
  );
}
