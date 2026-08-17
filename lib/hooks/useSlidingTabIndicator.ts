// lib/hooks/useSlidingTabIndicator.ts
// Measures the selected tab inside `containerRef` (any element with
// `role="tab"` — Carbon's own Tab buttons already carry that role, and a
// custom tab bar just needs to add it) and returns its {left, width} (px,
// relative to the container) so callers can render an absolutely-positioned
// bar that animates to it via CSS transition — one moving element instead
// of each tab toggling its own static border/box-shadow on selection, which
// snaps between buttons with no motion in between.
// getBoundingClientRect (not offsetLeft/offsetWidth) so this doesn't depend
// on whichever element happens to be the nearest positioned ancestor inside
// a component library's own internal markup.
// Originally lived in app/(app)/[slug]/warehouse/components/ (the Ice
// Catalog tab bars); promoted here once the Ingestion paradigm
// (ConnectionOverview, IntegracionesClient's top bar) needed the same
// treatment on a second, unrelated feature tree.
'use client';

import { useLayoutEffect, useState, type RefObject } from 'react';

export interface TabIndicatorRect {
  left: number;
  width: number;
}

export function useSlidingTabIndicator(
  containerRef: RefObject<HTMLElement | null>,
  selectedIndex: number,
): TabIndicatorRect {
  const [rect, setRect] = useState<TabIndicatorRect>({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const items = container.querySelectorAll<HTMLElement>('[role="tab"]');
    const el = items[selectedIndex];
    if (!el) return;
    const containerRect = container.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    setRect({ left: elRect.left - containerRect.left, width: elRect.width });
  }, [containerRef, selectedIndex]);

  return rect;
}
