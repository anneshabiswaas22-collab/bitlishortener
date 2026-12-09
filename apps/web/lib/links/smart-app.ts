/** Resolve only known content routes. Never fetch or expand a visitor-supplied URL. */
export function getSmartAppTarget(value: string | undefined) {
  if (!value) return null;
  let web: URL;
  try {
    web = new URL(value);
  } catch {
    return null;
  }
  if (
    !["https:", "http:"].includes(web.protocol) ||
    web.username ||
    web.password ||
    web.port
  )
    return null;

  const native = new URL(web);
  native.protocol = "https:";
  const host = native.hostname.replace(/^www\./, "");
  const path = native.pathname;
  let name: string;
  let androidPackage: string;
  let ios: string | undefined;

  if (["youtube.com", "m.youtube.com", "youtu.be"].includes(host)) {
    const video =
      host === "youtu.be"
        ? path.slice(1)
        : path === "/watch"
          ? native.searchParams.get("v")
          : path.match(/^\/(?:shorts|live|embed)\/([\w-]+)\/?$/)?.[1];
    if (video && /^[\w-]{11}$/.test(video)) {
      native.hostname = "www.youtube.com";
      native.pathname = "/watch";
      native.searchParams.set("v", video);
    } else if (
      host === "youtu.be" ||
      !(
        /^\/(?:@[\w.-]+|channel\/[\w-]+)\/?$/.test(path) ||
        (path === "/playlist" &&
          /^[\w-]+$/.test(native.searchParams.get("list") ?? ""))
      )
    )
      return null;
    name = "YouTube";
    androidPackage = "com.google.android.youtube";
  } else if (host === "instagram.com") {
    const profile = path.match(/^\/([\w.]{1,30})\/?$/)?.[1];
    if (
      profile &&
      ![
        "accounts",
        "about",
        "api",
        "developer",
        "direct",
        "directory",
        "explore",
        "legal",
        "oauth",
        "p",
        "reel",
        "reels",
        "stories",
        "web",
      ].includes(profile.toLowerCase())
    ) {
      ios = `instagram://user?username=${encodeURIComponent(profile)}`;
    } else if (!/^\/(?:p|reel|tv)\/[\w-]+\/?$/.test(path)) return null;
    name = "Instagram";
    androidPackage = "com.instagram.android";
  } else if (
    /^amazon\.(?:com|in|co\.uk|ca|de|fr|it|es|com\.au|co\.jp|com\.br|com\.mx|nl|se|pl|sg|ae|sa|com\.tr|com\.be|ie)$/.test(
      host,
    )
  ) {
    if (
      !/^\/(?:[^/]+\/)?(?:dp|gp\/product|gp\/aw\/d)\/[a-z0-9]{10}(?:\/|$)/i.test(
        path,
      )
    )
      return null;
    name = "Amazon";
    androidPackage =
      host === "amazon.in"
        ? "in.amazon.mShop.android.shopping"
        : "com.amazon.mShop.android.shopping";
  } else if (host === "flipkart.com" || host === "dl.flipkart.com") {
    const product =
      host === "dl.flipkart.com" ? path.replace(/^\/dl\//, "/") : path;
    if (!/^\/(?:[^/]+\/)?p\/itm[a-z0-9]+\/?$/i.test(product)) return null;
    native.hostname = "dl.flipkart.com";
    native.pathname = "/dl" + product;
    name = "Flipkart";
    androidPackage = "com.flipkart.android";
  } else if (host === "open.spotify.com") {
    const resource = path.match(
      /^\/(?:intl-[a-z-]+\/)?(track|album|artist|playlist|episode|show)\/([a-zA-Z0-9]{22})\/?$/,
    );
    if (!resource) return null;
    ios = `spotify:${resource[1]}:${resource[2]}`;
    name = "Spotify";
    androidPackage = "com.spotify.music";
  } else return null;

  // Use a vendor universal link on iOS when the content has no public custom URI.
  ios ??= native.href;
  native.hash = "";
  const data = (native.host + native.pathname + native.search).replace(
    /;/g,
    "%3B",
  );
  const android = `intent://${data}#Intent;scheme=https;package=${androidPackage};S.browser_fallback_url=${encodeURIComponent(web.href)};end`;
  return { name, web: web.href, ios, android };
}
