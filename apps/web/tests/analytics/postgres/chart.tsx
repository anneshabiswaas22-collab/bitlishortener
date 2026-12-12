import { AnalyticsAreaChart } from "@/ui/analytics/analytics-area-chart";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";

const state = vi.hoisted(() => ({ data: [] as unknown[] }));
vi.mock("swr", () => ({ default: () => state }));
vi.mock("@/lib/swr/use-workspace", () => ({ default: () => ({}) }));
vi.mock("@/ui/analytics/analytics-provider", async () => ({
  AnalyticsContext: (await import("react")).createContext({
    baseApiPath: "/api/analytics",
    queryString: "event=clicks",
    interval: "7d",
  }),
}));
vi.mock("@/ui/analytics/analytics-loading-spinner", () => ({
  AnalyticsLoadingSpinner: () => null,
}));

// Render the production chart at fixed dimensions and at the end of its
// animation so the comparison covers actual plotted paths, not a flat baseline.
vi.mock(
  "@dub/ui/charts",
  () => import("../../../../../packages/ui/src/charts"),
);
vi.mock("@visx/responsive", () => ({
  ParentSize: ({ children }) => children({ width: 800, height: 384 }),
}));
vi.mock("motion/react", () => ({
  AnimatePresence: ({ children }) => children,
  motion: {
    g: ({ children }) => <g>{children}</g>,
    path: ({ initial, animate, ...props }) => <path {...props} {...animate} />,
  },
}));

export function chart(rows: unknown[]) {
  state.data = rows;
  vi.stubGlobal("React", React);
  return renderToStaticMarkup(<AnalyticsAreaChart resource="clicks" />);
}
