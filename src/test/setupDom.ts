// Shared setup for component tests. Import it at the top of any
// `*.test.tsx` file that starts with `// @vitest-environment jsdom`.
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { resetSharedAdminDates } from "@/lib/adminSharedDates";

// Unmount first, then forget the report pages' shared dates (kept in the
// module and sessionStorage), so one test's picks never reach the next.
afterEach(() => {
  cleanup();
  resetSharedAdminDates();
});

// jsdom lacks a few browser APIs that Radix (dialogs, menus, checkboxes) uses.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

Element.prototype.scrollIntoView ??= function () {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= function () {};
