import { getSmartAppTarget } from "@/lib/links/smart-app";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OpenApp } from "./open-app";

export const metadata: Metadata = {
  title: "Open app",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function SmartAppOpenPage({
  searchParams,
}: {
  searchParams: Promise<{
    destination?: string | string[];
    device?: string | string[];
  }>;
}) {
  const { destination, device } = await searchParams;
  const target =
    typeof destination === "string" && getSmartAppTarget(destination);
  if (!target || (device !== "ios" && device !== "android")) notFound();
  return <OpenApp name={target.name} app={target[device]} web={target.web} />;
}
