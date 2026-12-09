import { isUpiPaymentUrl } from "@/lib/links/upi-payment";

const supportedCustomURISchemes = [
  "mailto:",
  "sms:",
  "tel:",
  "tg:",
  "whatsapp:",
  "xmpp:",
];

export const isSupportedCustomURIScheme = (url: string) => {
  return (
    isUpiPaymentUrl(url) ||
    supportedCustomURISchemes.some((protocol) => url.startsWith(protocol))
  );
};
