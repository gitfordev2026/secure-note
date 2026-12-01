"use client";

import { useEffect } from "react";

export function TurbopackPolyfill() {
  useEffect(() => {
    // Polyfill for Turbopack __name function - must run before Turbopack runtime
    if (typeof window !== "undefined" && typeof (window as any).__name === "undefined") {
      (window as any).__name = function(target: any, value: string) {
        try { Object.defineProperty(target, "name", { value, configurable: true }); } catch (e) {}
        return target;
      };
    }
  }, []);

  return null;
}
