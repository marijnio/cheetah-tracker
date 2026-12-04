"use client";

import { useEffect } from "react";

let activeLockCount = 0;
let previousBodyOverflow: string | null = null;

/**
 * Ref-counted body scroll lock so nested or overlapping overlays (e.g. mobile
 * sidebar + About modal, or Trade modal + Position Sizer modal) do not
 * prematurely re-enable background scrolling when an inner overlay closes.
 */
export function useBodyScrollLock(locked: boolean) {
  useEffect(() => {
    if (!locked) return;

    if (activeLockCount === 0) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    activeLockCount += 1;

    return () => {
      activeLockCount = Math.max(0, activeLockCount - 1);
      if (activeLockCount === 0 && previousBodyOverflow !== null) {
        document.body.style.overflow = previousBodyOverflow;
        previousBodyOverflow = null;
      }
    };
  }, [locked]);
}
