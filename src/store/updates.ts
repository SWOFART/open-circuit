import { invoke, isTauri } from "@tauri-apps/api/core";

// Application updates as the interface sees them (docs/contracts/stage-18-distribution.md section 6).
// The interface can only ask the application to check and to install the update the last check
// found; it never names a URL or a file. What Rust answers is checked here before it is used.

export type UpdateFailureReason =
  | "unreachable"
  | "invalidResponse"
  | "signatureInvalid"
  | "downloadFailed"
  | "installFailed"
  | "nothingToInstall";

export type UpdateCheck =
  | { readonly status: "upToDate" }
  | {
      readonly status: "available";
      readonly version: string;
      readonly currentVersion: string;
      readonly notes: string | null;
      readonly date: string | null;
    }
  | {
      readonly status: "failed";
      readonly reason: UpdateFailureReason;
      readonly message: string;
    };

export interface UpdateFailure {
  readonly reason: UpdateFailureReason;
  readonly message: string;
}

const REASONS: readonly UpdateFailureReason[] = [
  "unreachable",
  "invalidResponse",
  "signatureInvalid",
  "downloadFailed",
  "installFailed",
  "nothingToInstall",
];

const INVALID: UpdateFailure = {
  reason: "invalidResponse",
  message: "The update check gave an answer that is not valid.",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function text(value: unknown, limit: number): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  return value.length <= limit ? value : value.slice(0, limit);
}

/** A reason the interface knows, or null. */
function reasonOf(value: unknown): UpdateFailureReason | null {
  return REASONS.find((reason) => reason === value) ?? null;
}

/** Checks an answer of the check command. Anything that is not one of the three answers fails. */
export function parseUpdateCheck(value: unknown): UpdateCheck {
  if (!isRecord(value)) return { status: "failed", ...INVALID };
  if (value.status === "upToDate") return { status: "upToDate" };
  if (value.status === "available") {
    const notes = text(value.notes, 20_000);
    const date = text(value.date, 64);
    if (
      typeof value.version === "string" &&
      value.version.length > 0 &&
      value.version.length <= 64 &&
      typeof value.currentVersion === "string" &&
      value.currentVersion.length <= 64 &&
      notes !== undefined &&
      date !== undefined
    ) {
      return {
        status: "available",
        version: value.version,
        currentVersion: value.currentVersion,
        notes,
        date,
      };
    }
    return { status: "failed", ...INVALID };
  }
  if (value.status === "failed") {
    return { status: "failed", ...parseFailure(value) };
  }
  return { status: "failed", ...INVALID };
}

/** A failure report of Rust; a malformed one is the invalid-answer failure. */
export function parseFailure(value: unknown): UpdateFailure {
  if (!isRecord(value)) return INVALID;
  const reason = reasonOf(value.reason);
  if (reason === null || typeof value.message !== "string") return INVALID;
  return { reason, message: value.message.slice(0, 500) };
}

/** What the update dialog needs of the application. */
export interface UpdatePort {
  /** False where there is no application to update (a browser, a development preview). */
  readonly available: boolean;
  check(): Promise<UpdateCheck>;
  /** Downloads and starts the installer for the update the last check found. */
  install(): Promise<void>;
}

export const tauriUpdates: UpdatePort = {
  get available() {
    return isTauri();
  },
  async check() {
    if (!isTauri()) return { status: "failed", ...INVALID };
    try {
      return parseUpdateCheck(await invoke("check_for_update"));
    } catch {
      return { status: "failed", ...INVALID };
    }
  },
  async install() {
    try {
      await invoke("install_update");
    } catch (error) {
      throw new UpdateInstallError(parseFailure(error));
    }
  },
};

export class UpdateInstallError extends Error {
  constructor(readonly failure: UpdateFailure) {
    super(failure.message);
    this.name = "UpdateInstallError";
  }
}

// Preferences of this user, kept by the web view like the other preferences. A storage that cannot
// be read leaves the defaults.

export const UPDATE_PREFERENCE_KEY = "open-circuit.updates";
/** At most one automatic check a day, and one at start (contract section 6). */
export const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface UpdatePreference {
  /** The automatic check; on by default (decision 4 of the contract, recommended). */
  readonly automatic: boolean;
  /** When the last check ran, in milliseconds since the epoch, or null. */
  readonly lastCheckedAt: number | null;
  /** The version the user chose Later for, so it is not offered again the same day. */
  readonly postponed: { readonly version: string; readonly at: number } | null;
}

export const DEFAULT_UPDATE_PREFERENCE: UpdatePreference = {
  automatic: true,
  lastCheckedAt: null,
  postponed: null,
};

export function readUpdatePreference(
  storage: Pick<Storage, "getItem"> | null,
): UpdatePreference {
  try {
    const stored = storage?.getItem(UPDATE_PREFERENCE_KEY);
    if (!stored) return DEFAULT_UPDATE_PREFERENCE;
    const parsed: unknown = JSON.parse(stored);
    if (!isRecord(parsed)) return DEFAULT_UPDATE_PREFERENCE;
    const postponed = isRecord(parsed.postponed) ? parsed.postponed : undefined;
    return {
      automatic: parsed.automatic !== false,
      lastCheckedAt:
        typeof parsed.lastCheckedAt === "number" &&
        Number.isFinite(parsed.lastCheckedAt)
          ? parsed.lastCheckedAt
          : null,
      postponed:
        postponed !== undefined &&
        typeof postponed.version === "string" &&
        typeof postponed.at === "number" &&
        Number.isFinite(postponed.at)
          ? { version: postponed.version, at: postponed.at }
          : null,
    };
  } catch {
    return DEFAULT_UPDATE_PREFERENCE;
  }
}

export function writeUpdatePreference(
  storage: Pick<Storage, "setItem"> | null,
  preference: UpdatePreference,
): void {
  try {
    storage?.setItem(UPDATE_PREFERENCE_KEY, JSON.stringify(preference));
  } catch {
    // The choice lives for the session only.
  }
}

/** Whether the automatic check runs now: it is on, and none ran in the last day. */
export function shouldCheckAutomatically(
  preference: UpdatePreference,
  now: number,
): boolean {
  if (!preference.automatic) return false;
  const last = preference.lastCheckedAt;
  // A clock set back counts as no earlier check.
  return last === null || now < last || now - last >= AUTO_CHECK_INTERVAL_MS;
}

/** Whether a found version is shown: not one the user postponed less than a day ago. */
export function isPostponed(
  preference: UpdatePreference,
  version: string,
  now: number,
): boolean {
  const later = preference.postponed;
  return (
    later !== null &&
    later.version === version &&
    now >= later.at &&
    now - later.at < AUTO_CHECK_INTERVAL_MS
  );
}
