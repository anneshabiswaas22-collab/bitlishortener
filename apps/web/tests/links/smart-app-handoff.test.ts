import { afterEach, expect, it, vi } from "vitest";
import { startHandoff } from "../../app/smart-app-open/handoff";

const web = "https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT";
const spotify = "spotify:track:4cOdK2wGLETKBW3PvgPWqT";
const safari =
  "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1";
const chrome =
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36";

function begin(appUrl: string, userAgent: string) {
  vi.useFakeTimers();
  const page = Object.assign(new EventTarget(), { hidden: false });
  const win = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  const button = new EventTarget() as HTMLAnchorElement;
  const navigate = vi.fn();
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", win);
  vi.stubGlobal("navigator", { userAgent });
  const cleanup = startHandoff(appUrl, web, button, navigate);
  return { page, win, button, navigate, cleanup };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("attempts the iOS custom scheme in Safari and restores the web destination if it stays visible", () => {
  const { navigate } = begin(spotify, safari);
  expect(navigate.mock.calls).toEqual([[spotify]]);
  vi.advanceTimersByTime(2000);
  expect(navigate.mock.calls).toEqual([[spotify], [web]]);
});

it.each([
  ["Chrome Android intent", "intent://open.spotify.com/#Intent;end", chrome],
  ["iOS universal link", "https://www.youtube.com/@creator", safari],
  ["Instagram webview", spotify, safari + " Instagram"],
  [
    "iOS webview without Safari",
    spotify,
    "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148",
  ],
])("allows a tap before falling back in %s", (_, target, agent) => {
  const { navigate } = begin(target, agent);
  vi.advanceTimersByTime(5999);
  expect(navigate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(navigate.mock.calls).toEqual([[web]]);
});

it("shortens the fallback after the user taps the app link", () => {
  const { button, navigate } = begin(spotify, safari + " Instagram");
  vi.advanceTimersByTime(3000);
  button.dispatchEvent(new Event("click"));
  vi.advanceTimersByTime(1999);
  expect(navigate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(navigate.mock.calls).toEqual([[web]]);
});

it.each(["visibilitychange", "pagehide", "cleanup"])(
  "cancels a pending fallback on %s",
  (event) => {
    const { page, win, button, navigate, cleanup } = begin(
      "intent://example/#Intent;end",
      chrome,
    );
    button.dispatchEvent(new Event("click"));
    if (event === "visibilitychange") {
      page.hidden = true;
      page.dispatchEvent(new Event(event));
      page.hidden = false;
      page.dispatchEvent(new Event(event));
    } else if (event === "pagehide") {
      win.dispatchEvent(new Event(event));
    } else {
      cleanup();
      button.dispatchEvent(new Event("click"));
    }
    vi.runAllTimers();
    expect(navigate).not.toHaveBeenCalled();
  },
);
