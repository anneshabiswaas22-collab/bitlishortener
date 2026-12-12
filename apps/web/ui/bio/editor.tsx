"use client";

import {
  blockTypes,
  hasDestination,
  maxBlocks,
  themes,
  type BioInput,
  type BlockInput,
  type DomainOption,
  type SavedPage,
} from "@/lib/bio/schema";
import {
  ArrowDown,
  ArrowUp,
  AtSign,
  Check,
  GripVertical,
  Heading,
  Link2,
  Mail,
  Trash2,
} from "lucide-react";
import { Reorder, useDragControls } from "motion/react";
import Link from "next/link";
import { BioProfile, palettes } from "./profile";

const blockOptions = {
  LINK: { label: "Link", icon: Link2 },
  SOCIAL: { label: "Social profile", icon: AtSign },
  HEADER: { label: "Heading", icon: Heading },
  LEAD: { label: "Email form", icon: Mail },
};

const field =
  "mt-1.5 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-normal text-neutral-900 shadow-sm focus:border-neutral-500 focus:outline-none focus:ring-2 focus:ring-neutral-200";
const smallButton =
  "rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-30";

type DraftBlock = BlockInput & { key: string };
export type Draft = Omit<BioInput, "blocks"> & { blocks: DraftBlock[] };

export function makeDraft(
  saved: SavedPage | undefined,
  domains: DomainOption[],
): Draft {
  return {
    name: saved?.name ?? "",
    handle: saved?.handle ?? "",
    domainId: saved
      ? domains.find((domain) => domain.id === saved.domainId)?.id ?? null
      : domains[0]?.id ?? null,
    bio: saved?.bio ?? "",
    theme: saved?.theme ?? "Iris",
    rounded: saved?.rounded ?? true,
    published: saved?.published ?? false,
    blocks:
      saved?.blocks.map(({ id, type, title, url }) => ({
        id,
        type,
        title,
        url,
        key: id,
      })) ?? [],
  };
}

function BlockCard({
  block,
  index,
  count,
  update,
  remove,
  move,
}: {
  block: DraftBlock;
  index: number;
  count: number;
  update: (block: DraftBlock) => void;
  remove: () => void;
  move: (by: number) => void;
}) {
  const drag = useDragControls();
  const { label, icon: Icon } = blockOptions[block.type];
  return (
    <Reorder.Item
      value={block.key}
      dragListener={false}
      dragControls={drag}
      className="relative rounded-xl border border-neutral-200 bg-white p-4 shadow-sm"
      whileDrag={{ zIndex: 10, boxShadow: "0 10px 30px #0002" }}
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="cursor-grab touch-none select-none p-1 text-neutral-500 active:cursor-grabbing"
          title="Drag to reorder"
          onPointerDown={(e) => {
            e.preventDefault();
            drag.start(e);
          }}
        >
          <GripVertical size={18} />
        </span>
        <Icon size={16} />
        <span className="flex-1 text-sm font-medium">{label}</span>
        <button
          type="button"
          aria-label={`Move block ${index + 1} up`}
          className={smallButton}
          disabled={!index}
          onClick={() => move(-1)}
        >
          <ArrowUp size={16} />
        </button>
        <button
          type="button"
          aria-label={`Move block ${index + 1} down`}
          className={smallButton}
          disabled={index === count - 1}
          onClick={() => move(1)}
        >
          <ArrowDown size={16} />
        </button>
        <button
          type="button"
          aria-label={`Remove block ${index + 1}`}
          className={smallButton}
          onClick={remove}
        >
          <Trash2 size={16} />
        </button>
      </div>
      <input
        aria-label={`${label} title`}
        className={field}
        maxLength={100}
        value={block.title}
        placeholder={
          block.type === "LEAD"
            ? "Get my newsletter"
            : block.type === "SOCIAL"
              ? "Follow me on Instagram"
              : "Title"
        }
        onChange={(e) => update({ ...block, title: e.target.value })}
      />
      {hasDestination(block.type) && (
        <input
          aria-label={`${label} URL`}
          type="url"
          className={field}
          placeholder="https://"
          maxLength={2048}
          value={block.url ?? ""}
          onChange={(e) => update({ ...block, url: e.target.value })}
        />
      )}
    </Reorder.Item>
  );
}

export function BioEditor({
  draft,
  onChange,
  domains,
  slug,
}: {
  draft: Draft;
  onChange: (next: Draft) => void;
  domains: DomainOption[];
  slug: string;
}) {
  const { blocks } = draft;
  const setBlocks = (blocks: DraftBlock[]) => onChange({ ...draft, blocks });
  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.85fr)]">
      <div className="min-w-0 space-y-6">
        <section className="space-y-4 rounded-2xl border border-neutral-200 bg-white p-5 text-sm font-medium">
          <h2 className="text-base font-semibold">Profile</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Domain
              <select
                className={field}
                value={draft.domainId ?? ""}
                onChange={(e) =>
                  onChange({ ...draft, domainId: e.target.value || null })
                }
              >
                <option value="">Choose a domain</option>
                {domains.map((domain) => (
                  <option key={domain.id} value={domain.id}>
                    {domain.slug}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Handle
              <div className="relative">
                <span className="absolute left-3 top-4 text-neutral-500">
                  @
                </span>
                <input
                  aria-label="Handle"
                  autoCapitalize="none"
                  maxLength={40}
                  className={`${field} pl-8`}
                  value={draft.handle}
                  placeholder="yourname"
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      handle: e.target.value.replace(/^@/, "").toLowerCase(),
                    })
                  }
                />
              </div>
            </label>
          </div>
          {!draft.domainId && (
            <p className="text-sm font-normal text-neutral-600">
              You can save a draft. To publish,{" "}
              <Link href={`/${slug}/links/domains`} className="underline">
                verify a domain
              </Link>{" "}
              and select it here.
            </p>
          )}
          <label className="block">
            Display name
            <input
              className={field}
              maxLength={80}
              placeholder="Your name or business"
              value={draft.name}
              onChange={(e) => onChange({ ...draft, name: e.target.value })}
            />
          </label>
          <label className="block">
            Bio
            <textarea
              className={field}
              rows={3}
              maxLength={280}
              placeholder="Tell visitors about yourself"
              value={draft.bio}
              onChange={(e) => onChange({ ...draft, bio: e.target.value })}
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <fieldset>
              <legend className="mb-2">Theme</legend>
              <div className="flex gap-2">
                {themes.map((name) => (
                  <button
                    key={name}
                    title={name}
                    type="button"
                    aria-label={name}
                    aria-pressed={draft.theme === name}
                    className="flex size-8 items-center justify-center rounded-full border border-black/10 aria-pressed:ring-2 aria-pressed:ring-neutral-700 aria-pressed:ring-offset-2"
                    style={{
                      background: palettes[name].accent,
                      color: palettes[name].button,
                    }}
                    onClick={() => onChange({ ...draft, theme: name })}
                  >
                    {draft.theme === name && <Check size={17} />}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="rounded border-neutral-300 text-neutral-900"
                checked={draft.rounded}
                onChange={(e) =>
                  onChange({ ...draft, rounded: e.target.checked })
                }
              />
              Round corners
            </label>
          </div>
        </section>
        <section>
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="font-semibold">Blocks</h2>
            <span className="text-xs text-neutral-500">
              {blocks.length} / {maxBlocks}
            </span>
          </div>
          <Reorder.Group
            className="space-y-3"
            axis="y"
            values={blocks.map((b) => b.key)}
            onReorder={(keys) =>
              setBlocks(
                keys.map((key) => blocks.find((block) => block.key === key)!),
              )
            }
          >
            {blocks.map((block, index) => (
              <BlockCard
                key={block.key}
                block={block}
                index={index}
                count={blocks.length}
                update={(next) =>
                  setBlocks(blocks.map((b) => (b.key === block.key ? next : b)))
                }
                remove={() =>
                  setBlocks(blocks.filter((b) => b.key !== block.key))
                }
                move={(by) => {
                  const next = [...blocks];
                  next.splice(index, 1);
                  next.splice(index + by, 0, block);
                  setBlocks(next);
                }}
              />
            ))}
          </Reorder.Group>
          {!blocks.length && (
            <p className="rounded-xl border border-dashed p-5 text-center text-sm text-neutral-500">
              Add a block below to start your page.
            </p>
          )}
          <div className="mt-4 grid grid-cols-2 gap-2">
            {blockTypes.map((type) => {
              const { label, icon: Icon } = blockOptions[type];
              return (
                <button
                  type="button"
                  key={type}
                  className="flex items-center justify-center gap-2 rounded-lg border bg-white p-2.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-40"
                  disabled={blocks.length >= maxBlocks}
                  onClick={() =>
                    setBlocks([
                      ...blocks,
                      {
                        key: crypto.randomUUID(),
                        type,
                        title: "",
                        url: hasDestination(type) ? "" : null,
                      },
                    ])
                  }
                >
                  <Icon size={16} />
                  {label}
                </button>
              );
            })}
          </div>
        </section>
      </div>
      <aside className="min-w-0 lg:sticky lg:top-6">
        <p className="mb-3 text-center text-xs font-medium text-neutral-500">
          Live mobile preview
        </p>
        <div className="mx-auto h-[650px] max-h-[80vh] w-full max-w-[340px] overflow-y-auto rounded-[2.5rem] border-[7px] border-neutral-900 bg-white shadow-xl">
          <BioProfile page={draft} preview />
        </div>
      </aside>
    </div>
  );
}
