import { parseAmount, priceError } from "@/lib/link-gates/config";
import { getPlanCapabilities } from "@/lib/plan-capabilities";
import useWorkspace from "@/lib/swr/use-workspace";
import { LinkFormData } from "@/ui/links/link-builder/link-builder-provider";
import { useLinkBuilderKeyboardShortcut } from "@/ui/links/link-builder/use-link-builder-keyboard-shortcut";
import { ProBadgeTooltip } from "@/ui/shared/pro-badge-tooltip";
import { Button, ButtonTooltip, Modal } from "@dub/ui";
import { Eye, EyeSlash, InputPassword, Shuffle } from "@dub/ui/icons";
import { cn, fetcher, nanoid } from "@dub/utils";
import type { GateCurrency, GateProvider } from "@prisma/client";
import Link from "next/link";
import {
  Dispatch,
  SetStateAction,
  useCallback,
  useMemo,
  useState,
} from "react";
import { useFormContext } from "react-hook-form";
import useSWR from "swr";
function PasswordModal({
  showPasswordModal,
  setShowPasswordModal,
}: {
  showPasswordModal: boolean;
  setShowPasswordModal: Dispatch<SetStateAction<boolean>>;
}) {
  return (
    <Modal
      showModal={showPasswordModal}
      setShowModal={setShowPasswordModal}
      className="sm:max-w-md"
    >
      <PasswordModalInner setShowPasswordModal={setShowPasswordModal} />
    </Modal>
  );
}

export function PasswordModalInner({
  setShowPasswordModal,
}: {
  setShowPasswordModal: Dispatch<SetStateAction<boolean>>;
}) {
  const { id, plan, slug } = useWorkspace();
  const { canGateLinks } = getPlanCapabilities(plan);
  const { data: accounts, error } = useSWR<{
    signing: boolean;
    stripe: boolean;
    razorpay: boolean;
  }>(
    id && canGateLinks
      ? `/api/link-unlocks?workspaceId=${id}&view=settings`
      : null,
    fetcher,
  );
  const { getValues, setValue } = useFormContext<LinkFormData>();
  const initial = getValues();
  const [mode, setMode] = useState<
    "OPEN" | "PASSWORD" | "EMAIL_GATE" | "PAYWALL_GATE"
  >(initial.gateMode ?? (initial.password ? "PASSWORD" : "OPEN"));
  const [password, setPassword] = useState(initial.password ?? "");
  const [showPassword, setShowPassword] = useState(false);
  const [selected, setSelected] = useState<GateProvider | null>(
    initial.gateProvider ?? null,
  );
  const [currency, setCurrency] = useState<GateCurrency>(
    initial.gateCurrency ?? "USD",
  );
  const [price, setPrice] = useState(
    initial.gateAmount ? (initial.gateAmount / 100).toFixed(2) : "",
  );
  const paid = mode === "PAYWALL_GATE";
  const gated = paid || mode === "EMAIL_GATE";
  const gateProvider =
    selected ??
    (accounts?.stripe ? "stripe" : accounts?.razorpay ? "razorpay" : null);
  const gateCurrency = gateProvider === "razorpay" ? "INR" : currency;
  const gateAmount = parseAmount(price);
  const issue = paid && priceError({ gateAmount, gateCurrency, gateProvider });
  const unavailable =
    gated &&
    (!canGateLinks ||
      !accounts?.signing ||
      (paid && (!gateProvider || !accounts?.[gateProvider] || !!issue)));
  const field =
    "mt-1.5 block w-full rounded-lg border-neutral-300 text-sm shadow-sm focus:border-neutral-500 focus:ring-neutral-500";

  return (
    <form
      className="space-y-5 px-5 py-5 text-sm"
      onSubmit={(e) => {
        e.stopPropagation();
        e.preventDefault();
        if (unavailable || (mode === "PASSWORD" && !password)) return;
        const opts = { shouldDirty: true };
        setValue("password", mode === "PASSWORD" ? password : null, opts);
        setValue(
          "gateMode",
          mode === "PAYWALL_GATE" || mode === "EMAIL_GATE" ? mode : null,
          opts,
        );
        setValue("gateProvider", paid ? gateProvider : null, opts);
        setValue("gateCurrency", paid ? gateCurrency : null, opts);
        setValue("gateAmount", paid ? gateAmount : null, opts);
        if (gated) setValue("publicStats", false, opts);
        if (mode === "OPEN" && (initial.password || initial.gateMode)) {
          setValue("title", null, opts);
          setValue("description", null, opts);
          setValue("image", null, opts);
        }
        setShowPasswordModal(false);
      }}
    >
      <div className="flex items-center gap-2">
        <h3 className="text-lg font-medium">Link access</h3>
        <ProBadgeTooltip content="Choose what visitors must do to reach your destination." />
      </div>
      <label className="block font-medium">
        Access
        <select
          className={field}
          value={mode}
          onChange={(e) => setMode(e.target.value as typeof mode)}
        >
          <option value="OPEN">Anyone with the link</option>
          <option value="PASSWORD">Password</option>
          <option disabled={!canGateLinks} value="EMAIL_GATE">
            Email to unlock
          </option>
          <option disabled={!canGateLinks} value="PAYWALL_GATE">
            One-time payment
          </option>
        </select>
      </label>
      {!canGateLinks && (
        <p className="text-neutral-600">
          <Link className="underline" href={`/${slug}/settings/billing`}>
            Upgrade to Pro
          </Link>{" "}
          to collect emails or sell access.
        </p>
      )}
      {mode === "PASSWORD" && (
        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="link-password" className="font-medium">
              Password
            </label>
            <div className="flex gap-2">
              <ButtonTooltip
                tooltipProps={{
                  content: showPassword ? "Hide password" : "Reveal password",
                }}
                onClick={() => setShowPassword((s) => !s)}
              >
                {showPassword ? (
                  <EyeSlash className="size-4" />
                ) : (
                  <Eye className="size-4" />
                )}
              </ButtonTooltip>
              <ButtonTooltip
                tooltipProps={{ content: "Generate a random password" }}
                onClick={() => setPassword(nanoid(24))}
              >
                <Shuffle className="size-4" />
              </ButtonTooltip>
            </div>
          </div>
          <input
            id="link-password"
            className={field}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            type={showPassword ? "text" : "password"}
            data-1p-ignore
            placeholder="Create password"
            required
          />
        </div>
      )}
      {gated && canGateLinks && (
        <div className="space-y-4">
          <p className="text-neutral-600">
            Visitors share their email to continue. Owners can download records
            in Link unlocks. Public link stats will be turned off.
          </p>
          {!accounts?.signing ? (
            <p role="alert" className="text-amber-800">
              {error
                ? "Unable to check gate settings."
                : accounts
                  ? "Ask your administrator to configure LINK_GATE_SECRET."
                  : "Checking settings…"}
            </p>
          ) : (
            paid &&
            (!accounts.razorpay && !accounts.stripe ? (
              <p role="alert" className="text-amber-800">
                Ask your administrator to connect Stripe or Razorpay for this
                workspace.
              </p>
            ) : (
              <>
                <label className="block font-medium">
                  Payment provider
                  <select
                    className={field}
                    value={gateProvider ?? ""}
                    onChange={(e) =>
                      setSelected(e.target.value as GateProvider)
                    }
                  >
                    <option disabled={!accounts.stripe} value="stripe">
                      Stripe
                    </option>
                    <option disabled={!accounts.razorpay} value="razorpay">
                      Razorpay
                    </option>
                  </select>
                </label>
                <div className="flex gap-3">
                  <label className="block w-28 shrink-0 font-medium">
                    Currency
                    <select
                      className={field}
                      value={gateCurrency}
                      disabled={gateProvider === "razorpay"}
                      onChange={(e) =>
                        setCurrency(e.target.value as GateCurrency)
                      }
                    >
                      <option>USD</option>
                      <option>INR</option>
                    </select>
                  </label>
                  <label className="block grow font-medium">
                    One-time price
                    <input
                      className={field}
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      placeholder="10.00"
                      required
                      inputMode="decimal"
                    />
                  </label>
                </div>
                {gateProvider && !accounts[gateProvider] ? (
                  <p role="alert">Choose a connected payment provider.</p>
                ) : (
                  price &&
                  issue && (
                    <p className="text-red-700" role="alert">
                      {issue}
                    </p>
                  )
                )}
              </>
            ))
          )}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="secondary"
          text="Cancel"
          className="h-9 w-fit"
          onClick={() => setShowPasswordModal(false)}
        />
        <Button
          type="submit"
          text="Save access"
          className="h-9 w-fit"
          disabled={unavailable || (mode === "PASSWORD" && !password)}
        />
      </div>
    </form>
  );
}

export function getPasswordLabel({
  password,
  gateMode,
}: Pick<LinkFormData, "password" | "gateMode">) {
  if (gateMode === "PAYWALL_GATE") return "Paywall";
  if (gateMode === "EMAIL_GATE") return "Email gate";
  return password ? "Protected" : "Access";
}

function PasswordButton({
  setShowPasswordModal,
}: {
  setShowPasswordModal: Dispatch<SetStateAction<boolean>>;
}) {
  const { watch } = useFormContext<LinkFormData>();
  const [password, gateMode] = watch(["password", "gateMode"]);

  useLinkBuilderKeyboardShortcut("p", () => setShowPasswordModal(true));

  return (
    <Button
      variant="secondary"
      text={getPasswordLabel({ password, gateMode })}
      icon={
        <InputPassword
          className={cn("size-4", (password || gateMode) && "text-blue-500")}
        />
      }
      className="h-8 w-fit gap-1.5 px-2.5 text-xs font-medium text-neutral-700"
      onClick={() => setShowPasswordModal(true)}
    />
  );
}

export function usePasswordModal() {
  const [showPasswordModal, setShowPasswordModal] = useState(false);

  const PasswordModalCallback = useCallback(() => {
    return (
      <PasswordModal
        showPasswordModal={showPasswordModal}
        setShowPasswordModal={setShowPasswordModal}
      />
    );
  }, [showPasswordModal, setShowPasswordModal]);

  const PasswordButtonCallback = useCallback(() => {
    return <PasswordButton setShowPasswordModal={setShowPasswordModal} />;
  }, [setShowPasswordModal]);

  return useMemo(
    () => ({
      setShowPasswordModal,
      PasswordModal: PasswordModalCallback,
      PasswordButton: PasswordButtonCallback,
    }),
    [setShowPasswordModal, PasswordModalCallback, PasswordButtonCallback],
  );
}
