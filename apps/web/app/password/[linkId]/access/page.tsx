import { activeGate, shortUrl } from "@/lib/link-gates/access";
import { displayPrice } from "@/lib/link-gates/config";
import { LockKeyhole, Mail } from "lucide-react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

export const metadata = {
  title: "Unlock this link",
  robots: { index: false, follow: false },
};
const errors: Record<string, string> = {
  invalid: "Enter a valid email address.",
  busy: "Too many attempts. Please wait a minute and try again.",
  checkout: "Checkout is temporarily unavailable. Please try again later.",
  payment:
    "Payment could not be verified. If you were charged, reopen the original confirmation in this browser or contact the creator before paying again.",
};

export default async function AccessPage({
  params,
  searchParams,
}: {
  params: Promise<{ linkId: string }>;
  searchParams: Promise<Record<string, string>>;
}) {
  const link = await activeGate((await params).linkId, await headers());
  if (!link) notFound();
  const { gate_error } = await searchParams;
  const paid = link.gateMode === "PAYWALL_GATE";
  const price =
    paid && link.gateAmount && link.gateCurrency
      ? displayPrice(link.gateAmount, link.gateCurrency)
      : null;
  return (
    <main className="grid min-h-screen place-items-center bg-neutral-50 p-5">
      <section className="w-full max-w-md rounded-3xl border border-neutral-200 bg-white p-7 shadow-sm sm:p-9">
        <div className="mb-6 flex items-center gap-3 text-sm font-medium text-neutral-700">
          <div className="rounded-xl bg-neutral-100 p-3">
            <LockKeyhole size={20} />
          </div>
          <span className="min-w-0 break-words">{link.project.name}</span>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-950">
          {paid ? "Unlock for " + price : "Unlock this link"}
        </h1>
        <p className="mt-2 text-sm leading-6 text-neutral-600">
          {paid
            ? `Make a one-time payment with ${link.gateProvider === "stripe" ? "Stripe" : "Razorpay"}. Return to this browser to open the link.`
            : "Enter your email address to continue to the creator’s link."}
        </p>
        <form
          action={shortUrl(link).pathname}
          method="post"
          className="mt-6 space-y-4"
        >
          <label className="block text-sm font-medium">
            Email address
            <div className="relative mt-2">
              <Mail
                size={16}
                className="absolute left-3 top-3.5 text-neutral-400"
              />
              <input
                className="w-full rounded-lg border-neutral-300 py-2.5 pl-10 text-base"
                type="email"
                name="email"
                required
                autoComplete="email"
                maxLength={254}
                placeholder="you@example.com"
              />
            </div>
          </label>
          {Object.hasOwn(errors, gate_error) && (
            <p role="alert" className="text-sm text-red-700">
              {errors[gate_error]}
            </p>
          )}
          <button
            type="submit"
            className="w-full rounded-lg bg-neutral-900 px-4 py-3 text-sm font-medium text-white hover:bg-neutral-700"
          >
            {paid ? `Pay ${price} to unlock` : "Unlock and continue"}
          </button>
        </form>
        <p className="mt-4 text-xs leading-5 text-neutral-500">
          Your email will be shared with {link.project.name}. Access lasts 15
          minutes in this browser.
        </p>
      </section>
    </main>
  );
}
