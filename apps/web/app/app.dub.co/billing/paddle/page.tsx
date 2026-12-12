"use client";
import Script from "next/script";
import { useState } from "react";

type PaddleClient = {
  Environment: { set(value: "sandbox"): void };
  Initialize(options: { token: string }): void;
};
export default function PaddleCheckout() {
  const [message, setMessage] = useState("Opening secure checkout…");
  return (
    <main className="mx-auto max-w-md p-8">
      <h1 className="text-xl font-semibold">Subscription checkout</h1>
      <p role="status">{message}</p>
      <a href="/" className="underline">
        Return to workspace
      </a>
      <Script
        src="https://cdn.paddle.com/paddle/v2/paddle.js"
        onError={() =>
          setMessage("Checkout could not load. Reload this page to try again.")
        }
        onReady={() => {
          const client = (window as Window & { Paddle?: PaddleClient }).Paddle;
          const token = process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN;
          if (
            !client ||
            !token ||
            !new URLSearchParams(window.location.search).get("_ptxn")
          ) {
            setMessage("Open checkout from your workspace billing settings.");
            return;
          }
          if (process.env.NEXT_PUBLIC_PADDLE_ENVIRONMENT === "sandbox")
            client.Environment.set("sandbox");
          client.Initialize({ token });
        }}
      />
    </main>
  );
}
