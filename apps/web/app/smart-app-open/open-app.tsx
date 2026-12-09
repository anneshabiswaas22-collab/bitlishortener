"use client";

import { useEffect, useRef } from "react";
import { startHandoff } from "./handoff";

export function OpenApp({
  name,
  app,
  web,
}: {
  name: string;
  app: string;
  web: string;
}) {
  const button = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (button.current) return startHandoff(app, web, button.current);
  }, [app, web]);

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 p-6">
      <h1 className="text-xl font-semibold">Open in {name}</h1>
      <p className="text-sm text-neutral-600">
        Continue in the app, or wait to open the website.
      </p>
      <a
        ref={button}
        href={app}
        className="rounded-md bg-black px-4 py-3 text-center font-medium text-white"
      >
        Open {name}
      </a>
      <a href={web} className="text-center text-sm underline">
        Continue on the web
      </a>
      <noscript>
        <meta httpEquiv="refresh" content={`2; url=${web}`} />
      </noscript>
    </main>
  );
}
