import { isUpiPaymentUrl } from "@/lib/links/upi-payment";

export const revalidate = false; // cache indefinitely

export function generateStaticParams() {
  return [];
}

export default async function CustomURISchemePage(props: {
  params: Promise<{ url: string }>;
}) {
  const params = await props.params;
  // First decode the full URL parameter from the route
  const url = isUpiPaymentUrl(params.url)
    ? params.url
    : decodeURIComponent(params.url);
  if (isUpiPaymentUrl(url)) {
    // Preserve the stored query encoding. Browsers that block auto-launch still offer a tap.
    return (
      <main className="mx-auto max-w-sm space-y-4 p-6">
        <meta httpEquiv="refresh" content={`0; url=${url}`} />
        <h1 className="text-xl font-semibold">Pay with UPI</h1>
        <p>{new URL(url).searchParams.get("pn")}</p>
        <a className="font-medium underline" href={url}>
          Open payment app
        </a>
      </main>
    );
  }

  // Split into base URL and query string
  const [baseUrl, queryString] = url.split("?");

  let redirectUrl = url;

  // if there are query parameters, we need to process them
  if (queryString) {
    // Parse the query string (but don't use toString() later as it adds extra encoding)
    const queryParams = new URLSearchParams(queryString);

    // Process each parameter with proper encoding
    const processedParams = Array.from(queryParams.entries()).map(
      ([key, value]) => {
        // Handle form-encoded spaces ('+' → ' ')
        const decodedFromForm = value.replace(/\+/g, " ");
        // Decode any existing percent-encoding (e.g., '%26' → '&')
        const fullyDecoded = decodeURIComponent(decodedFromForm);
        // Apply one clean round of encoding
        const encoded = encodeURIComponent(fullyDecoded);

        return `${key}=${encoded}`;
      },
    );

    // Reconstruct the URL with properly encoded parameters
    redirectUrl = `${baseUrl}?${processedParams.join("&")}`;
  }

  // Redirect to the redirect URL (which may be the same as the original URL,
  // or a cleaned-up version with properly encoded parameters)
  return <meta httpEquiv="refresh" content={`0; url=${redirectUrl}`} />;
}
