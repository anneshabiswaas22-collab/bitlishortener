import { getSmartAppTarget } from "@/lib/links/smart-app";
import { expect, it } from "vitest";

it.each([
  [
    "YouTube",
    "https://youtu.be/dQw4w9WgXcQ?t=12",
    "https://www.youtube.com/watch?t=12&v=dQw4w9WgXcQ",
    "com.google.android.youtube",
  ],
  [
    "Instagram",
    "https://www.instagram.com/creator.name/",
    "instagram://user?username=creator.name",
    "com.instagram.android",
  ],
  [
    "Instagram",
    "https://www.instagram.com/reel/Cx-123/",
    "https://www.instagram.com/reel/Cx-123/",
    "com.instagram.android",
  ],
  [
    "Amazon",
    "https://www.amazon.in/item/dp/B012345678?tag=shop-21",
    "https://www.amazon.in/item/dp/B012345678?tag=shop-21",
    "in.amazon.mShop.android.shopping",
  ],
  [
    "Amazon",
    "https://www.amazon.co.uk/gp/product/B012345678",
    "https://www.amazon.co.uk/gp/product/B012345678",
    "com.amazon.mShop.android.shopping",
  ],
  [
    "Spotify",
    "https://open.spotify.com/intl-de/track/4cOdK2wGLETKBW3PvgPWqT?si=a",
    "spotify:track:4cOdK2wGLETKBW3PvgPWqT",
    "com.spotify.music",
  ],
  [
    "Flipkart",
    "https://www.flipkart.com/example/p/itm123abc?pid=SKU",
    "https://dl.flipkart.com/dl/example/p/itm123abc?pid=SKU",
    "com.flipkart.android",
  ],
])(
  "resolves %s content at %s on both platforms",
  (name, web, ios, androidPackage) => {
    const target = getSmartAppTarget(web);
    expect(target).toMatchObject({ name, web, ios });
    expect(target?.android).toContain(
      ";scheme=https;package=" + androidPackage + ";",
    );
    expect(target?.android).toContain(
      "S.browser_fallback_url=" + encodeURIComponent(web) + ";end",
    );
  },
);

it("keeps tracking parameters and fragments in the web fallback", () => {
  const web =
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ&utm_campaign=a;b#t=5";
  const target = getSmartAppTarget(web)!;
  expect(target.android.split("#Intent")[0]).toBe(
    "intent://www.youtube.com/watch?v=dQw4w9WgXcQ&utm_campaign=a%3Bb",
  );
  expect(target.web).toBe(web);
  expect(target.android).toContain(encodeURIComponent(web));
});

it.each([
  undefined,
  "garbage",
  "spotify:track:abc",
  "https://example.org/offer",
  "https://youtube.com.example.org/watch?v=dQw4w9WgXcQ",
  "https://someone@www.instagram.com/creator/",
  "https://www.instagram.com:8443/creator/",
  "https://www.instagram.com/accounts/",
  "https://youtu.be/invalid",
  "https://open.spotify.com/track/invalid",
  "https://www.amazon.in/s?k=item",
  "https://www.flipkart.com/offers",
])("uses the web path for unsupported input %s", (input) => {
  expect(getSmartAppTarget(input)).toBeNull();
});
