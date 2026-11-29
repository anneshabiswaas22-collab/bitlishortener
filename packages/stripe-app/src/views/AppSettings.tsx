import type { ExtensionContextValue } from "@stripe/ui-extension-sdk/context";
import { createOAuthState } from "@stripe/ui-extension-sdk/oauth";
import {
  Banner,
  Box,
  Button,
  Link,
  SignInView,
  Spinner,
} from "@stripe/ui-extension-sdk/ui";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "../hooks/use-workspace";
import appIcon from "../icon.svg";
import { updateWorkspace } from "../utils/dub";
import {
  getOAuthUrl,
  getToken,
  getUserInfo,
  getValidToken,
} from "../utils/oauth";
import { deleteSecret, setSecret } from "../utils/secrets";
import { stripe } from "../utils/stripe";

const AppSettings = ({
  userContext,
  oauthContext,
  environment,
}: ExtensionContextValue) => {
  const usedCode = useRef<string | null>(null);
  const [oauthState, setOAuthState] = useState("");
  const [challenge, setChallenge] = useState("");
  const [disconnecting, setDisconnecting] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { workspace, isLoading, mutate } = useWorkspace(stripe);

  const code = oauthContext?.code;
  const verifier = oauthContext?.verifier;

  // Disconnect workspace
  const disconnectWorkspace = async () => {
    setDisconnecting(true);
    setError(null);

    try {
      const token = await getValidToken({ stripe });

      if (token) {
        await updateWorkspace({
          token,
          accountId: null,
          stripeMode: userContext.account.isSandbox
            ? "sandbox"
            : environment.mode,
        });
      }

      await Promise.all([
        deleteSecret({ stripe, name: "dub_workspace" }),
        deleteSecret({ stripe, name: "dub_token" }),
      ]);
      await mutate();
    } catch {
      setError("Could not disconnect the workspace. Please try again.");
    } finally {
      setDisconnecting(false);
    }
  };

  // Exchange code for token
  // Fetch the workspace info for the current user
  // Connect the workspace to the stripe account
  // Store the token and workspace info in the secrets
  const connectWorkspace = async (code: string, verifier: string) => {
    setConnecting(true);
    setError(null);
    setOAuthState("");
    setChallenge("");

    try {
      const token = await getToken({ code, verifier, mode: environment.mode });
      if (!token) {
        throw new Error("Missing access token");
      }

      await setSecret({
        stripe,
        name: "dub_token",
        payload: JSON.stringify(token),
      });

      const workspace = await getUserInfo({ token });
      if (!workspace) {
        throw new Error("Missing workspace");
      }

      await updateWorkspace({
        token,
        accountId: userContext.account.id,
        stripeMode: userContext.account.isSandbox
          ? "sandbox"
          : environment.mode,
      });
      await setSecret({
        stripe,
        name: "dub_workspace",
        payload: JSON.stringify(workspace),
      });
      await mutate();
    } catch {
      setError("Could not connect your Dub workspace. Please try again.");
    } finally {
      setConnecting(false);
    }
  };

  const prepareSignIn = async () => {
    try {
      const { state, challenge } = await createOAuthState();
      setOAuthState(state);
      setChallenge(challenge);
    } catch {
      setError("Could not start the connection. Please try again.");
    }
  };

  useEffect(() => {
    if (isLoading || workspace || connecting) {
      return;
    }

    if (code && verifier && usedCode.current !== code) {
      usedCode.current = code;
      void connectWorkspace(code, verifier);
      return;
    }

    if (!oauthState) {
      void prepareSignIn();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, workspace, connecting, oauthState, code, verifier]);

  if (isLoading || connecting) {
    return <Spinner size="large" />;
  }

  return (
    <Box css={{ width: "6/12", stack: "y", gap: "large" }}>
      {error && (
        <Banner
          type="critical"
          description={error}
          onDismiss={() => setError(null)}
        />
      )}
      {workspace ? (
        <Banner
          title="Dub workspace"
          description={`Connected to ${workspace.name}`}
          actions={
            <Button
              type="destructive"
              size="small"
              disabled={disconnecting}
              onPress={disconnectWorkspace}
            >
              {disconnecting ? "Disconnecting..." : "Disconnect"}
            </Button>
          }
        />
      ) : (
        <SignInView
          description="Connect your Dub workspace with Stripe to start tracking the conversions."
          primaryAction={
            oauthState && challenge
              ? {
                  label: "Connect workspace",
                  href: getOAuthUrl({
                    state: oauthState,
                    challenge,
                    mode: environment.mode,
                  }),
                }
              : { label: "Try connection", onPress: prepareSignIn }
          }
          footerContent={
            <>
              Don&apos;t have a Dub account?{" "}
              <Link href="https://app.dub.co/register" target="_blank" external>
                Sign up
              </Link>
            </>
          }
          brandColor="#000000"
          brandIcon={appIcon}
        />
      )}
    </Box>
  );
};

export default AppSettings;
