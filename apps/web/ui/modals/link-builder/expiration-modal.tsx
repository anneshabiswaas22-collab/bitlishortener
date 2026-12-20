import { isWebDestination } from "@/lib/api/links/health";
import { getPlanCapabilities } from "@/lib/plan-capabilities";
import useWorkspace from "@/lib/swr/use-workspace";
import { LinkFormData } from "@/ui/links/link-builder/link-builder-provider";
import { useLinkBuilderKeyboardShortcut } from "@/ui/links/link-builder/use-link-builder-keyboard-shortcut";
import { ProBadgeTooltip } from "@/ui/shared/pro-badge-tooltip";
import {
  Button,
  InfoTooltip,
  Modal,
  SmartDateTimePicker,
  Tooltip,
  useMediaQuery,
} from "@dub/ui";
import { CircleHalfDottedClock } from "@dub/ui/icons";
import { cn, formatDateTime } from "@dub/utils";
import {
  Dispatch,
  SetStateAction,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useForm, useFormContext, useWatch } from "react-hook-form";

export function ExpirationModal({
  showExpirationModal,
  setShowExpirationModal,
}: {
  showExpirationModal: boolean;
  setShowExpirationModal: Dispatch<SetStateAction<boolean>>;
}) {
  const { isMobile } = useMediaQuery();
  const id = useId();
  const { plan } = useWorkspace();
  const { canMonitorLinks } = getPlanCapabilities(plan);

  const {
    watch: watchParent,
    getValues: getValuesParent,
    setValue: setValueParent,
  } = useFormContext<LinkFormData>();

  const [lastCheckedAt, lastStatusCode, healthStatus, existingFallback] =
    watchParent([
      "lastCheckedAt",
      "lastStatusCode",
      "healthStatus",
      "fallbackOnFailure",
    ]);
  const {
    watch,
    register,
    setValue,
    reset,
    formState: { isDirty, errors },
    handleSubmit,
  } = useForm<
    Pick<LinkFormData, "expiresAt" | "expiredUrl" | "fallbackOnFailure">
  >({
    values: {
      expiresAt: getValuesParent("expiresAt"),
      expiredUrl: getValuesParent("expiredUrl"),
      fallbackOnFailure: existingFallback ?? false,
    },
  });

  const [expiresAt, fallbackOnFailure] = watch([
    "expiresAt",
    "fallbackOnFailure",
  ]);
  const expiresAtParent = watchParent("expiresAt");

  const inputRef = useRef<HTMLInputElement>(null);

  // Hacky fix to focus the input automatically, not sure why autoFocus doesn't work here
  useEffect(() => {
    if (inputRef.current && !isMobile) {
      setTimeout(() => {
        inputRef.current?.focus();
      }, 10);
    }
  }, []);

  return (
    <Modal
      showModal={showExpirationModal}
      setShowModal={setShowExpirationModal}
      className="sm:max-w-md"
    >
      <form
        className="px-5 py-4"
        onSubmit={(e) => {
          e.stopPropagation();
          handleSubmit((data) => {
            setValueParent("expiresAt", data.expiresAt, {
              shouldDirty: true,
            });
            setValueParent(
              "fallbackOnFailure",
              canMonitorLinks && data.fallbackOnFailure,
              { shouldDirty: true },
            );
            setValueParent("expiredUrl", data.expiredUrl || null, {
              shouldDirty: true,
            });
            setShowExpirationModal(false);
          })(e);
        }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-medium">Expiration and health</h3>
            <ProBadgeTooltip content="Set an expiration date for your links – after which it won't be accessible. [Learn more.](https://dub.co/help/article/link-expiration)" />
          </div>
          <div className="max-md:hidden">
            <Tooltip
              content={
                <div className="px-2 py-1 text-xs text-neutral-700">
                  Press{" "}
                  <strong className="font-medium text-neutral-950">E</strong> to
                  open this quickly
                </div>
              }
              side="right"
            >
              <kbd className="flex size-6 cursor-default items-center justify-center rounded-md border border-neutral-200 font-sans text-xs text-neutral-950">
                E
              </kbd>
            </Tooltip>
          </div>
        </div>

        {/* Expiration Date */}
        <div className="mt-6">
          <SmartDateTimePicker
            value={expiresAt}
            onChange={(date) => {
              setValue("expiresAt", date, { shouldDirty: true });
            }}
            label="Date and Time"
            autoFocus={!isMobile}
          />
        </div>

        {/* Expiration URL */}
        <div className="mt-6">
          <div className="flex items-center gap-2">
            <label
              htmlFor={`${id}-expiredUrl`}
              className="block text-sm font-medium text-neutral-700"
            >
              Expiration or fallback URL
            </label>
            <InfoTooltip content="Redirect users to a specific URL when the link has expired. [Learn more.](https://dub.co/help/article/link-expiration#setting-a-custom-expiration-url)" />
          </div>
          <div className="mt-2 rounded-md shadow-sm">
            <input
              id={`${id}-expiredUrl`}
              type="text"
              autoFocus={!isMobile}
              placeholder="https://example.com"
              className={`${
                errors.expiredUrl
                  ? "border-red-300 pr-10 text-red-900 placeholder-red-300 focus:border-red-500 focus:ring-red-500"
                  : "border-neutral-300 text-neutral-900 placeholder-neutral-400 focus:border-neutral-500 focus:ring-neutral-500"
              } block w-full rounded-md focus:outline-none sm:text-sm`}
              aria-invalid={!!errors.expiredUrl}
              {...register("expiredUrl", {
                validate: (value) =>
                  !fallbackOnFailure ||
                  (!!value && isWebDestination(value)) ||
                  "Enter a fallback URL starting with https:// or http://.",
              })}
            />
          </div>
        </div>

        <a
          href="https://dub.co/help/article/link-expiration#setting-a-default-expiration-url-for-all-links-under-a-domain"
          target="_blank"
          className="group mt-2 flex items-center text-xs text-neutral-500 hover:text-neutral-700"
        >
          Set a default expiration URL for your domain
        </a>

        {errors.expiredUrl && (
          <p role="alert" className="mt-1 text-xs text-red-600">
            {errors.expiredUrl.message}
          </p>
        )}
        <div className="mt-4 rounded-lg border border-neutral-200 p-3">
          <label className="flex items-center gap-2 text-sm font-medium text-neutral-800">
            <input
              type="checkbox"
              className="rounded border-neutral-300"
              disabled={!canMonitorLinks && !existingFallback}
              {...register("fallbackOnFailure")}
            />
            Use this URL if the destination is down
          </label>
          <p className="mt-2 text-xs leading-5 text-neutral-600">
            {canMonitorLinks
              ? "We check the primary URL every six hours. Owners get email alerts for HTTP errors and within 72 hours of expiration. Fallback works without an expiration date."
              : "Upgrade to Pro for link monitoring, email alerts and automatic fallback."}
          </p>
          {canMonitorLinks && lastCheckedAt && (
            <p
              className={cn(
                "mt-2 text-xs font-medium",
                healthStatus === "broken" ? "text-red-700" : "text-neutral-700",
              )}
            >
              {healthStatus === "unknown"
                ? "No HTTP check"
                : healthStatus === "healthy"
                  ? "Healthy"
                  : healthStatus === "broken"
                    ? "Broken"
                    : "Unreachable"}
              {lastStatusCode && ` · HTTP ${lastStatusCode}`} ·{" "}
              {formatDateTime(new Date(lastCheckedAt))}
            </p>
          )}
        </div>
        <div className="mt-6 flex items-center justify-between">
          <div>
            {Boolean(expiresAtParent || existingFallback) && (
              <button
                type="button"
                className="text-xs font-medium text-neutral-700 transition-colors hover:text-neutral-950"
                onClick={() => {
                  setValueParent("expiresAt", null, { shouldDirty: true });
                  setValueParent("expiredUrl", null, { shouldDirty: true });
                  setValueParent("fallbackOnFailure", false, {
                    shouldDirty: true,
                  });
                  setShowExpirationModal(false);
                }}
              >
                Clear settings
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              text="Cancel"
              className="h-9 w-fit"
              onClick={() => {
                reset();
                setShowExpirationModal(false);
              }}
            />
            <Button
              type="submit"
              variant="primary"
              text="Save"
              className="h-9 w-fit"
              disabled={!isDirty}
            />
          </div>
        </div>
      </form>
    </Modal>
  );
}

export function getExpirationLabel({
  expiresAt,
  fallbackOnFailure,
  healthStatus,
}: Pick<LinkFormData, "expiresAt"> &
  Partial<Pick<LinkFormData, "fallbackOnFailure" | "healthStatus">>) {
  if (healthStatus === "broken") return "Broken link";
  if (fallbackOnFailure && !expiresAt) return "Fallback enabled";
  return expiresAt
    ? formatDateTime(expiresAt, { year: undefined })
    : "Expiration & health";
}

function ExpirationButton({
  setShowExpirationModal,
}: {
  setShowExpirationModal: Dispatch<SetStateAction<boolean>>;
}) {
  const { control } = useFormContext<LinkFormData>();
  const [expiresAt, fallbackOnFailure, healthStatus] = useWatch({
    control,
    name: ["expiresAt", "fallbackOnFailure", "healthStatus"],
  });

  useLinkBuilderKeyboardShortcut("e", () => setShowExpirationModal(true));

  return (
    <Button
      variant="secondary"
      text={getExpirationLabel({ expiresAt, fallbackOnFailure, healthStatus })}
      icon={
        <CircleHalfDottedClock
          className={cn(
            "size-4",
            (expiresAt || fallbackOnFailure) && "text-blue-500",
            healthStatus === "broken" && "text-red-600",
          )}
        />
      }
      className="h-8 w-fit gap-1.5 px-2.5 text-xs font-medium text-neutral-700"
      onClick={() => setShowExpirationModal(true)}
    />
  );
}

export function useExpirationModal() {
  const [showExpirationModal, setShowExpirationModal] = useState(false);

  const ExpirationModalCallback = useCallback(() => {
    return (
      <ExpirationModal
        showExpirationModal={showExpirationModal}
        setShowExpirationModal={setShowExpirationModal}
      />
    );
  }, [showExpirationModal, setShowExpirationModal]);

  const ExpirationButtonCallback = useCallback(() => {
    return <ExpirationButton setShowExpirationModal={setShowExpirationModal} />;
  }, [setShowExpirationModal]);

  return useMemo(
    () => ({
      setShowExpirationModal,
      ExpirationModal: ExpirationModalCallback,
      ExpirationButton: ExpirationButtonCallback,
    }),
    [setShowExpirationModal, ExpirationModalCallback, ExpirationButtonCallback],
  );
}
