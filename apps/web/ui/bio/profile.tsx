"use client";

import type { BioInput, BlockInput } from "@/lib/bio/schema";
import { ArrowUpRight, AtSign, Check, Mail } from "lucide-react";
import { useState } from "react";

export const palettes = {
  Iris: {
    background: "#f0edff",
    ink: "#272144",
    accent: "#6042c8",
    tint: "#d7cbff",
    button: "#fff",
  },
  Clay: {
    background: "#fff2e9",
    ink: "#49271f",
    accent: "#a63d23",
    tint: "#ffcfb4",
    button: "#fff",
  },
  Forest: {
    background: "#e9f5ed",
    ink: "#18352c",
    accent: "#18634a",
    tint: "#a9e1c0",
    button: "#fff",
  },
  Midnight: {
    background: "#161b2e",
    ink: "#f6f6ff",
    accent: "#c0ccff",
    tint: "#303761",
    button: "#1e2545",
  },
} satisfies Record<BioInput["theme"], Record<string, string>>;

type DisplayPage = Pick<BioInput, "name" | "bio" | "handle" | "rounded"> & {
  theme: string;
  blocks: Pick<BlockInput, "title" | "id" | "type">[];
};

function Signup({
  action,
  preview,
  title,
}: {
  action: string;
  preview: boolean;
  title: string;
}) {
  const [state, setState] = useState<"ready" | "sending" | "done" | "error">(
    "ready",
  );
  if (state === "done")
    return (
      <p
        role="status"
        className="flex items-center justify-center gap-2 py-2 text-sm font-medium"
      >
        <Check size={16} />
        Thanks for signing up!
      </p>
    );
  return (
    <form
      className="space-y-2"
      method="post"
      action={action}
      onSubmit={async (e) => {
        e.preventDefault();
        if (preview || state === "sending") return;
        const email = new FormData(e.currentTarget).get("email");
        setState("sending");
        try {
          const res = await fetch(action, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email }),
          });
          setState(res.ok ? "done" : "error");
        } catch {
          setState("error");
        }
      }}
    >
      <label className="block">
        <span className="mb-3 flex items-center justify-center gap-2 text-sm font-semibold">
          <Mail size={16} className="shrink-0" />
          {title}
        </span>
        <input
          type="email"
          name="email"
          autoComplete="email"
          required
          maxLength={254}
          disabled={preview}
          placeholder="Your email address"
          className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-base text-neutral-900 placeholder:text-neutral-500"
        />
      </label>
      <button
        disabled={preview || state === "sending"}
        type="submit"
        className="w-full rounded-xl bg-white/20 px-4 py-2.5 text-sm font-semibold hover:bg-white/30"
        style={{
          backgroundColor: "var(--bio-accent)",
          color: "var(--bio-button)",
        }}
      >
        {state === "sending" ? "Joining…" : "Sign up"}
      </button>
      {state === "error" && (
        <p role="alert" className="text-sm">
          Couldn’t sign up. Check your email and try again.
        </p>
      )}
    </form>
  );
}

export function BioProfile({
  page,
  preview = false,
}: {
  page: DisplayPage;
  preview?: boolean;
}) {
  const theme = palettes[page.theme as keyof typeof palettes] ?? palettes.Iris;
  const initials = page.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase();
  return (
    <div
      className={`w-full px-5 pb-16 pt-12 text-center [overflow-wrap:anywhere] ${preview ? "min-h-full" : "min-h-screen"}`}
      style={
        {
          background: `radial-gradient(ellipse 85% 330px at 50% 0%, ${theme.tint}, transparent), ${theme.background}`,
          color: theme.ink,
          "--bio-accent": theme.accent,
          "--bio-button": theme.button,
        } as React.CSSProperties
      }
    >
      <div className="mx-auto max-w-md">
        <div
          className="mx-auto mb-5 flex size-20 items-center justify-center rounded-full text-2xl font-bold tracking-tight shadow-sm ring-4 ring-white/40"
          aria-hidden
          style={{ background: theme.accent, color: theme.button }}
        >
          {initials || "@"}
        </div>
        <h1 className="text-2xl font-bold tracking-tight">
          {page.name || "Your name"}
        </h1>
        <p className="mt-1 text-sm font-medium" style={{ color: theme.accent }}>
          @{page.handle || "handle"}
        </p>
        {page.bio && (
          <p className="mt-4 whitespace-pre-line text-sm leading-6">
            {page.bio}
          </p>
        )}
        <div className="mt-7 space-y-3">
          {page.blocks.map(({ id, type, title }, i) => {
            const key = id ?? i;
            const href = `/@${encodeURIComponent(page.handle)}/${id}`;
            if (type === "HEADER")
              return (
                <h2 key={key} className="pb-1 pt-4 text-lg font-semibold">
                  {title || "Heading"}
                </h2>
              );
            if (type === "LEAD")
              return (
                <div
                  className={`p-4 shadow-sm ${page.rounded ? "rounded-3xl" : "rounded-lg"}`}
                  key={key}
                  style={{ backgroundColor: theme.button }}
                >
                  <Signup
                    title={title || "Join my list"}
                    action={href}
                    preview={preview}
                  />
                </div>
              );
            const social = type === "SOCIAL";
            return (
              <a
                key={key}
                href={preview ? undefined : href}
                rel="ugc nofollow"
                className={`flex items-center justify-between gap-2 px-5 py-4 text-sm font-semibold shadow-sm transition-transform hover:scale-[1.015] ${page.rounded ? "rounded-full" : "rounded-lg"}`}
                style={{
                  background: social ? theme.button : theme.accent,
                  color: social ? theme.accent : theme.button,
                }}
              >
                {social ? (
                  <AtSign size={17} className="shrink-0" />
                ) : (
                  <span className="w-4 shrink-0" />
                )}
                <span>{title || (social ? "Social profile" : "Link")}</span>
                <ArrowUpRight size={17} className="shrink-0" />
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
}
