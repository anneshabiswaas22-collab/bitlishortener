// @vitest-environment happy-dom
import QRPrintStudio from "@/ui/modals/qr-print-studio";
import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let root: Root;
let host: HTMLElement;
beforeEach(async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QRPrintStudio
        workspaceId="ws"
        shortLink="https://go.example/offer"
        onBack={() => {}}
      />,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("updates the label preview when the frame moves and the gradient is enabled", async () => {
  const frame = host.querySelector("select")!;
  frame.value = "top";
  await act(async () =>
    frame.dispatchEvent(new Event("change", { bubbles: true })),
  );
  await act(async () =>
    host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(),
  );
  const svg = decodeURIComponent(host.querySelector("img")!.src);
  expect(svg).toContain('<svg y="156"');
  expect(svg).toContain("linearGradient");
});

it("downloads the selected PDF for the current workspace short link", async () => {
  const api = vi.fn().mockResolvedValue(new Response("pdf"));
  vi.stubGlobal("fetch", api);
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
  const download = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "Download label",
  )!;
  await act(async () => download.click());
  expect(api.mock.calls[0][0]).toBe("/api/qr/print?workspaceId=ws");
  expect(JSON.parse(api.mock.calls[0][1].body)).toMatchObject({
    domain: "go.example",
    key: "offer",
    format: "pdf",
  });
  vi.restoreAllMocks();
});
