export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || "BitliShortener";
export const HOME_DOMAIN =
  process.env.NEXT_PUBLIC_HOME_DOMAIN || "http://localhost:8888";
export const SHORT_DOMAIN =
  process.env.NEXT_PUBLIC_SHORT_DOMAIN || "go.localhost:8888";

export const API_DOMAIN =
  process.env.NEXT_PUBLIC_API_DOMAIN || "http://api.localhost:8888";
export const APP_DOMAIN =
  process.env.NEXT_PUBLIC_APP_DOMAIN ||
  (process.env.NEXT_PUBLIC_VERCEL_ENV === "preview" &&
  process.env.NEXT_PUBLIC_VERCEL_URL
    ? `https://${process.env.NEXT_PUBLIC_VERCEL_URL}`
    : "http://localhost:8888");

export const API_HOSTNAMES = new Set([
  new URL(API_DOMAIN).host,
  `api.${SHORT_DOMAIN}`,
  "api.localhost:8888",
  "api.localhost",
]);

export const APP_DOMAIN_WITH_NGROK = ["production", "preview"].includes(
  process.env.NEXT_PUBLIC_VERCEL_ENV || "",
)
  ? APP_DOMAIN
  : process.env.NEXT_PUBLIC_NGROK_URL || APP_DOMAIN;

export const isAppHostname = (hostname: string) => {
  return new Set([new URL(APP_DOMAIN).host, "localhost:8888", "localhost"]).has(
    hostname,
  );
};

export const DUB_LOGO = "https://assets.dub.co/logo.png";
export const DUB_LOGO_SQUARE = "https://assets.dub.co/logo-square.png";
export const DUB_QR_LOGO = "https://assets.dub.co/logo.png";
export const DUB_WORDMARK = "https://assets.dub.co/wordmark.png";
export const DUB_THUMBNAIL = "https://assets.dub.co/thumbnail.jpg";

export const DUB_WORKSPACE_ID = "cl7pj5kq4006835rbjlt2ofka";
export const ACME_WORKSPACE_ID = "clrei1gld0002vs9mzn93p8ik";
export const LEGAL_WORKSPACE_ID = "clrflia0j0000vs7sqfhz9c7q";
export const LEGAL_USER_ID = "clqei1lgc0000vsnzi01pbf47";

export const R2_URL = process.env.STORAGE_BASE_URL || "https://dubassets.com";
