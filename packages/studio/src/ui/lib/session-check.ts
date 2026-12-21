/**
 * Whether this visitor may use Studio, asked once before the shell is drawn.
 *
 * Drawn first, the shell showed a signed-out visitor as "Local editor" until
 * its own requests came back refused and swapped in the sign-in screen.
 */
import { useEffect, useState } from "react";
import { SIGNED_OUT_EVENT, api } from "./api";

export type SessionCheck = "checking" | "signed-out" | "ready";

/** `skip` is for a page that needs no session, such as accepting an invitation. */
export function useSessionCheck(skip = false): SessionCheck {
  const [signedOut, setSignedOut] = useState(false);
  const [checked, setChecked] = useState(skip);

  useEffect(() => {
    const onSignedOut = (): void => setSignedOut(true);
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, []);

  useEffect(() => {
    if (skip) return;
    // A refusal fires SIGNED_OUT_EVENT inside api(); any other failure is
    // the shell's to show, so either way the check is done.
    api("/workspace")
      .catch(() => undefined)
      .finally(() => setChecked(true));
  }, [skip]);

  if (signedOut) return "signed-out";
  return checked ? "ready" : "checking";
}
