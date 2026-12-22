import { useCallback, useEffect, useRef, useState } from "react";
import {
  isPostponed,
  readUpdatePreference,
  shouldCheckAutomatically,
  UpdateInstallError,
  writeUpdatePreference,
  type UpdateCheck,
  type UpdatePort,
  type UpdatePreference,
} from "../store/updates";
import type { UpdateView } from "./UpdateDialog";

/** How often a running application looks at the clock to see whether a day has passed. */
const AUTOMATIC_POLL_MS = 60 * 60 * 1000;

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * What a finished check shows, or null for nothing. A check the user asked for always answers. An
 * automatic one shows only an update that is new to the user (not one they chose Later for today)
 * and does not interrupt another dialog; it says nothing when there is no update or it failed.
 */
export function viewForCheck(
  result: UpdateCheck,
  manual: boolean,
  preference: UpdatePreference,
  now: number,
  otherDialogOpen: boolean,
): UpdateView | null {
  if (result.status === "available") {
    if (
      !manual &&
      (isPostponed(preference, result.version, now) || otherDialogOpen)
    ) {
      return null;
    }
    return {
      kind: "available",
      version: result.version,
      currentVersion: result.currentVersion,
      notes: result.notes,
    };
  }
  if (!manual) return null;
  return result.status === "upToDate"
    ? { kind: "upToDate" }
    : { kind: "failed", message: result.message };
}

/** Recheck consent after a save dialog, which can outlive the update offer. */
export async function installWithConsent(
  save: (() => Promise<boolean>) | null,
  stillAccepted: () => boolean,
  install: () => Promise<void>,
): Promise<boolean> {
  if (!stillAccepted() || (save && !(await save())) || !stillAccepted())
    return false;
  await install();
  return true;
}

export interface AppUpdatesOptions {
  readonly port: UpdatePort;
  /** Another dialog is open: an automatic check does not interrupt it with its own. */
  readonly otherDialogOpen: boolean;
  /** Saves the project; resolves false when it was not saved. */
  readonly save: () => Promise<boolean>;
  readonly now?: () => number;
}

export interface AppUpdates {
  /** The dialog's content, or null when there is none. */
  readonly view: UpdateView | null;
  readonly preference: UpdatePreference;
  /** Help, Check for updates. */
  readonly checkNow: () => void;
  readonly setAutomatic: (automatic: boolean) => void;
  readonly install: (save: boolean) => void;
  readonly close: () => void;
}

/**
 * The update flow of the interface (docs/contracts/stage-18-distribution.md section 6): an opt-in check
 * at start and then at most once a day while open, a check on request, and Install or Later. An
 * automatic check says nothing when there is no update or it fails.
 */
export function useAppUpdates({
  port,
  otherDialogOpen,
  save,
  now = Date.now,
}: AppUpdatesOptions): AppUpdates {
  const [view, setView] = useState<UpdateView | null>(null);
  const [preference, setPreference] = useState<UpdatePreference>(() =>
    readUpdatePreference(browserStorage()),
  );
  const preferenceRef = useRef(preference);
  const run = useRef(0);
  const otherOpen = useRef(otherDialogOpen);
  otherOpen.current = otherDialogOpen;
  const found = useRef<string | null>(null);
  // The check that has not answered yet, and whether an install has started.
  const inFlight = useRef<Promise<UpdateCheck> | null>(null);
  const installing = useRef(false);
  const viewRef = useRef<UpdateView | null>(null);
  viewRef.current = view;

  const remember = useCallback((next: UpdatePreference) => {
    preferenceRef.current = next;
    setPreference(next);
    writeUpdatePreference(browserStorage(), next);
  }, []);

  const check = useCallback(
    async (manual: boolean) => {
      if (!port.available) {
        if (manual) setView({ kind: "unavailable" });
        return;
      }
      const id = ++run.current;
      found.current = null;
      // Every attempt counts, a failed one too: an unreachable server is tried again tomorrow,
      // not every hour.
      remember({ ...preferenceRef.current, lastCheckedAt: now() });
      if (manual) setView({ kind: "checking" });
      // The native side keeps one pending offer. Share its request even when a
      // manual check follows an automatic or dismissed check before it finishes.
      const request = (inFlight.current ??= port.check());
      let result: UpdateCheck;
      try {
        result = await request;
      } catch {
        result = {
          status: "failed",
          reason: "unreachable",
          message: "Could not check for updates.",
        };
      } finally {
        if (inFlight.current === request) inFlight.current = null;
      }
      // The user closed the dialog, or asked again: this answer is no longer wanted.
      if (id !== run.current) return;

      const shown = viewForCheck(
        result,
        manual,
        preferenceRef.current,
        now(),
        otherOpen.current,
      );
      if (shown?.kind === "available") found.current = shown.version;
      if (shown !== null) setView(shown);
    },
    [port, remember, now],
  );

  useEffect(() => {
    if (!preference.automatic) return;
    const automatic = () => {
      // Never while another check runs or the update dialog is open: it would replace what the
      // user is looking at, or the update the last check found.
      if (inFlight.current !== null || viewRef.current !== null) return;
      if (shouldCheckAutomatically(preferenceRef.current, now())) {
        void check(false);
      }
    };
    automatic();
    const timer = setInterval(automatic, AUTOMATIC_POLL_MS);
    return () => clearInterval(timer);
  }, [check, now, preference.automatic]);

  const close = useCallback(() => {
    run.current += 1;
    found.current = null;
    const current = viewRef.current;
    if (current?.kind === "available") {
      remember({
        ...preferenceRef.current,
        postponed: { version: current.version, at: now() },
      });
    }
    setView(null);
  }, [remember, now]);

  const install = useCallback(
    (saveFirst: boolean) => {
      void (async () => {
        // A second click while the first is saving or starting does nothing.
        if (found.current === null || installing.current) return;
        installing.current = true;
        const id = run.current;
        try {
          const started = await installWithConsent(
            saveFirst ? save : null,
            () => run.current === id && found.current !== null,
            () => {
              setView({ kind: "installing" });
              return port.install();
            },
          );
          if (!started) installing.current = false;
        } catch (error) {
          installing.current = false;
          if (run.current !== id) return;
          setView({
            kind: "failed",
            message:
              error instanceof UpdateInstallError
                ? error.failure.message
                : "The update could not be installed.",
          });
        }
      })();
    },
    [port, save],
  );

  const checkNow = useCallback(() => {
    // Asking again while a check shows its dialog, or while an install runs, does nothing.
    const current = viewRef.current;
    if (current !== null || installing.current) return;
    void check(true);
  }, [check]);
  const setAutomatic = useCallback(
    (automatic: boolean) => remember({ ...preferenceRef.current, automatic }),
    [remember],
  );

  return { view, preference, checkNow, setAutomatic, install, close };
}
