import { describe, expect, it } from "vitest";
import {
  AUTO_CHECK_INTERVAL_MS,
  DEFAULT_UPDATE_PREFERENCE,
  isPostponed,
  parseFailure,
  parseUpdateCheck,
  readUpdatePreference,
  shouldCheckAutomatically,
  UPDATE_PREFERENCE_KEY,
  writeUpdatePreference,
} from "./updates";

describe("the answer of an update check", () => {
  it("accepts the three answers of the application", () => {
    expect(parseUpdateCheck({ status: "upToDate" })).toEqual({
      status: "upToDate",
    });
    expect(
      parseUpdateCheck({
        status: "available",
        version: "0.2.0",
        currentVersion: "0.1.0",
        notes: "Fixes.",
        date: null,
      }),
    ).toEqual({
      status: "available",
      version: "0.2.0",
      currentVersion: "0.1.0",
      notes: "Fixes.",
      date: null,
    });
    expect(
      parseUpdateCheck({
        status: "failed",
        reason: "unreachable",
        message: "Could not reach the update server.",
      }),
    ).toEqual({
      status: "failed",
      reason: "unreachable",
      message: "Could not reach the update server.",
    });
  });

  it("turns anything else into a plain failure and never throws", () => {
    for (const bad of [
      null,
      undefined,
      "available",
      42,
      {},
      { status: "available" },
      { status: "available", version: "", currentVersion: "0.1.0" },
      { status: "available", version: "1", currentVersion: 1 },
      { status: "available", version: "1", currentVersion: "0", notes: 5 },
      { status: "failed", reason: "boom", message: "x" },
      { status: "failed", reason: "unreachable" },
    ]) {
      const parsed = parseUpdateCheck(bad);
      expect(parsed.status, JSON.stringify(bad)).toBe("failed");
    }
  });

  it("limits the length of the notes and of a failure message", () => {
    const parsed = parseUpdateCheck({
      status: "available",
      version: "0.2.0",
      currentVersion: "0.1.0",
      notes: "x".repeat(50_000),
      date: null,
    });
    expect(parsed.status === "available" && parsed.notes?.length).toBe(20_000);
    expect(
      parseFailure({ reason: "unreachable", message: "y".repeat(5000) }).message
        .length,
    ).toBe(500);
  });
});

describe("the update preference", () => {
  const memory = (value?: string) => {
    const items = new Map<string, string>();
    if (value !== undefined) items.set(UPDATE_PREFERENCE_KEY, value);
    return {
      items,
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, text: string) => void items.set(key, text),
    };
  };

  it("is off, with no earlier check, when nothing is stored or it cannot be read", () => {
    expect(readUpdatePreference(null)).toEqual(DEFAULT_UPDATE_PREFERENCE);
    expect(readUpdatePreference(memory())).toEqual(DEFAULT_UPDATE_PREFERENCE);
    expect(readUpdatePreference(memory("{not json"))).toEqual(
      DEFAULT_UPDATE_PREFERENCE,
    );
    expect(readUpdatePreference(memory("[1]"))).toEqual(
      DEFAULT_UPDATE_PREFERENCE,
    );
    expect(DEFAULT_UPDATE_PREFERENCE.automatic).toBe(false);
    expect(shouldCheckAutomatically(readUpdatePreference(memory()), 1000)).toBe(
      false,
    );
    expect(readUpdatePreference(memory('{"automatic":"true"}')).automatic).toBe(
      false,
    );
  });

  it("only starts automatic checks after an explicit opt-in", () => {
    const storage = memory();
    writeUpdatePreference(storage, {
      ...DEFAULT_UPDATE_PREFERENCE,
      automatic: true,
    });
    expect(shouldCheckAutomatically(readUpdatePreference(storage), 1000)).toBe(
      true,
    );
    writeUpdatePreference(storage, DEFAULT_UPDATE_PREFERENCE);
    expect(shouldCheckAutomatically(readUpdatePreference(storage), 1000)).toBe(
      false,
    );
  });

  it("keeps what was stored and ignores fields of the wrong kind", () => {
    const storage = memory();
    writeUpdatePreference(storage, {
      automatic: false,
      lastCheckedAt: 1234,
      postponed: { version: "0.2.0", at: 99 },
    });
    expect(readUpdatePreference(storage)).toEqual({
      automatic: false,
      lastCheckedAt: 1234,
      postponed: { version: "0.2.0", at: 99 },
    });

    expect(
      readUpdatePreference(
        memory(
          JSON.stringify({ automatic: 1, lastCheckedAt: "x", postponed: 7 }),
        ),
      ),
    ).toEqual(DEFAULT_UPDATE_PREFERENCE);
  });

  it("does not throw when the storage refuses", () => {
    const failing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readUpdatePreference(failing)).toEqual(DEFAULT_UPDATE_PREFERENCE);
    expect(() =>
      writeUpdatePreference(failing, DEFAULT_UPDATE_PREFERENCE),
    ).not.toThrow();
  });
});

describe("when an automatic check runs", () => {
  const base = { ...DEFAULT_UPDATE_PREFERENCE, automatic: true };
  const day = AUTO_CHECK_INTERVAL_MS;

  it("runs at start, then at most once a day", () => {
    expect(shouldCheckAutomatically(base, 1000)).toBe(true);
    const checked = { ...base, lastCheckedAt: 1000 };
    expect(shouldCheckAutomatically(checked, 1000 + day - 1)).toBe(false);
    expect(shouldCheckAutomatically(checked, 1000 + day)).toBe(true);
  });

  it("never runs when it is turned off, and treats a clock set back as no earlier check", () => {
    expect(shouldCheckAutomatically({ ...base, automatic: false }, 1000)).toBe(
      false,
    );
    expect(
      shouldCheckAutomatically({ ...base, lastCheckedAt: 5000 }, 1000),
    ).toBe(true);
  });

  it("does not offer again the same day a version the user chose Later for", () => {
    const later = { ...base, postponed: { version: "0.2.0", at: 1000 } };
    expect(isPostponed(later, "0.2.0", 1000 + day - 1)).toBe(true);
    expect(isPostponed(later, "0.2.0", 1000 + day)).toBe(false);
    expect(isPostponed(later, "0.3.0", 2000)).toBe(false);
    expect(isPostponed(base, "0.2.0", 2000)).toBe(false);
  });
});
