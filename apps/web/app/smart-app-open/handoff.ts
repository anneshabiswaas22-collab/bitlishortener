// Chrome intents, universal links and embedded browsers need a direct user gesture.
function requiresTap(appUrl: string, ua: string) {
  return (
    appUrl.startsWith("intent:") ||
    appUrl.startsWith("https:") ||
    /Instagram|FBAN|FBAV|TikTok|BytedanceWebview|MicroMessenger|; wv\)/i.test(
      ua,
    ) ||
    (/iPhone|iPad|iPod/i.test(ua) && !/Safari\//i.test(ua))
  );
}

export function startHandoff(
  appUrl: string,
  webUrl: string,
  button: HTMLAnchorElement,
  navigate = (url: string) => window.location.replace(url),
) {
  let timer: number;
  const cancel = () => window.clearTimeout(timer);
  const scheduleFallback = (delay: number) => {
    cancel();
    timer = window.setTimeout(() => {
      if (!document.hidden) navigate(webUrl);
    }, delay);
  };
  const onVisibility = () => {
    if (document.hidden) cancel();
  };
  const onTap = () => scheduleFallback(2000);
  button.addEventListener("click", onTap);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", cancel);

  if (!document.hidden) {
    const tapFirst = requiresTap(appUrl, navigator.userAgent);
    scheduleFallback(tapFirst ? 6000 : 2000);
    if (!tapFirst) {
      try {
        navigate(appUrl);
      } catch {
        // Keep the button and fallback active if the browser rejects the automatic launch.
      }
    }
  }

  return () => {
    cancel();
    button.removeEventListener("click", onTap);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", cancel);
  };
}
