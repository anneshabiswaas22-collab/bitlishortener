import { APP_DOMAIN } from "@dub/utils";
import {
  Body,
  Container,
  Head,
  Heading,
  Html,
  Link,
  Preview,
  Text,
} from "@react-email/components";
import { Footer } from "../components/footer";

export default function LinkHealthAlert({
  email,
  workspaceSlug,
  shortLink,
  message,
  expiring,
}: {
  email: string;
  workspaceSlug: string;
  shortLink: string;
  message: string;
  expiring: boolean;
}) {
  return (
    <Html>
      <Head />
      <Preview>{message}</Preview>
      <Body style={{ fontFamily: "Arial, sans-serif", color: "#262626" }}>
        <Container style={{ maxWidth: "560px", padding: "24px" }}>
          <Heading>
            {expiring
              ? "Your short link expires soon"
              : "Check your destination"}
          </Heading>
          <Text>{shortLink}</Text>
          <Text>{message}</Text>
          <Text>
            {expiring
              ? "Extend the expiration date or confirm the expiration URL before your campaign ends."
              : "Check the destination in your browser. Update it if visitors can no longer reach your page."}
          </Text>
          <Link
            href={`${APP_DOMAIN}/${encodeURIComponent(workspaceSlug)}/links?search=${encodeURIComponent(shortLink)}`}
          >
            Review link in your workspace
          </Link>
          <Footer email={email} />
        </Container>
      </Body>
    </Html>
  );
}
