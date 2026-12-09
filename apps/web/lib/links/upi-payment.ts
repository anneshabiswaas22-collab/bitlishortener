// Only the payment action uses the UPI app handoff.
export function isUpiPaymentUrl(url?: string) {
  return !!url && /^upi:\/\/pay\?/i.test(url);
}
