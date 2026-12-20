// @vitest-environment happy-dom

import React, { act, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { ExtensionContextValue } from "../../../../packages/stripe-app/node_modules/@stripe/ui-extension-sdk/context";

const mocks = vi.hoisted(() => ({
  createOAuthState: vi.fn(),
  getOAuthUrl: vi.fn(),
  getToken: vi.fn(),
  getUserInfo: vi.fn(),
  getValidToken: vi.fn(),
  useWorkspace: vi.fn(),
  updateWorkspace: vi.fn(),
  deleteSecret: vi.fn(),
  setSecret: vi.fn(),
}));

vi.mock(
  "../../../../packages/stripe-app/node_modules/@stripe/ui-extension-sdk/oauth.js",
  () => ({
    createOAuthState: mocks.createOAuthState,
  }),
);
vi.mock(
  "../../../../packages/stripe-app/node_modules/@stripe/ui-extension-sdk/ui/index.js",
  () => ({
    Box: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Spinner: () => <p>Loading</p>,
    Banner: ({
      description,
      actions,
    }: {
      description: React.ReactNode;
      actions: React.ReactNode;
    }) => (
      <div>
        {description}
        {actions}
      </div>
    ),
    Button: ({
      children,
      disabled,
      onPress,
    }: {
      children: React.ReactNode;
      disabled: boolean;
      onPress: () => void;
    }) => (
      <button disabled={disabled} onClick={onPress}>
        {children}
      </button>
    ),
    Link: ({ children }: { children: React.ReactNode }) => (
      <span>{children}</span>
    ),
    SignInView: ({
      primaryAction,
    }: {
      primaryAction: { label: string; href?: string };
    }) => <a href={primaryAction.href}>{primaryAction.label}</a>,
  }),
);
vi.mock("../../../../packages/stripe-app/src/utils/oauth", () => mocks);
vi.mock("../../../../packages/stripe-app/src/utils/dub", () => mocks);
vi.mock("../../../../packages/stripe-app/src/utils/secrets", () => mocks);
vi.mock("../../../../packages/stripe-app/src/hooks/use-workspace", () => mocks);
vi.mock("../../../../packages/stripe-app/src/utils/stripe", () => ({
  stripe: {},
}));

let AppSettings: ComponentType<ExtensionContextValue>;

beforeAll(async () => {
  // The Stripe app and web app compile against separate Stripe SDK versions.
  const extension = await vi.importActual<{
    default: ComponentType<ExtensionContextValue>;
  }>("../../../../packages/stripe-app/src/views/AppSettings");
  AppSettings = extension.default;
});

const baseProps: ExtensionContextValue = {
  userContext: {
    account: { id: "acct_test", country: "US", isSandbox: false },
    locale: "en-US",
  },
  environment: { mode: "test", viewportID: "test-viewport" },
  appContext: {},
};
const callback = {
  code: "test-code",
  verifier: "test-verifier",
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  root = createRoot(container);
  mocks.createOAuthState.mockResolvedValue({
    state: "test-state",
    challenge: "test-challenge",
  });
  mocks.getOAuthUrl.mockReturnValue("https://example.com/authorize");
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("offers a fresh sign-in after exchanging the callback fails", async () => {
  mocks.useWorkspace.mockReturnValue({ workspace: null, isLoading: false });
  mocks.getToken.mockResolvedValue(undefined);

  await act(async () => {
    root.render(<AppSettings {...baseProps} oauthContext={callback} />);
  });

  expect(mocks.getToken).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("Could not connect");
  expect(container.textContent).toContain("Connect workspace");
  expect(container.querySelector("a")?.href).toBe(
    "https://example.com/authorize",
  );

  await act(async () => {
    root.render(
      <AppSettings
        {...baseProps}
        oauthContext={{ ...callback, code: "next-code" }}
      />,
    );
  });
  expect(mocks.getToken).toHaveBeenCalledTimes(2);
  expect(mocks.getToken).toHaveBeenLastCalledWith(
    expect.objectContaining({ code: "next-code" }),
  );
});

test("keeps the connection and enables retries after a failed disconnect", async () => {
  mocks.useWorkspace.mockReturnValue({
    workspace: { name: "Test workspace" },
    isLoading: false,
  });
  mocks.getValidToken.mockResolvedValue({ access_token: "test-token" });
  mocks.updateWorkspace.mockRejectedValueOnce(new Error("Service unavailable"));

  await act(async () => {
    root.render(<AppSettings {...baseProps} />);
  });
  const disconnect = container.querySelector("button")!;
  await act(async () => disconnect.click());

  expect(mocks.deleteSecret).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Could not disconnect");
  expect(container.textContent).toContain("Connected to Test workspace");
  expect(disconnect.disabled).toBe(false);
});
