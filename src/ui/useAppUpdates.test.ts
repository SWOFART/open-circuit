import { describe, expect, it } from "vitest";
import { DEFAULT_UPDATE_PREFERENCE, type UpdateCheck } from "../store/updates";
import { viewForCheck } from "./useAppUpdates";

const available: UpdateCheck = {
  status: "available",
  version: "0.2.0",
  currentVersion: "0.1.0",
  notes: null,
  date: null,
};
const failed: UpdateCheck = {
  status: "failed",
  reason: "unreachable",
  message: "Could not reach the update server.",
};
const pref = DEFAULT_UPDATE_PREFERENCE;

describe("what a finished update check shows", () => {
  it("shows a found update, however the check was started", () => {
    for (const manual of [true, false]) {
      expect(viewForCheck(available, manual, pref, 1000, false)).toEqual({
        kind: "available",
        version: "0.2.0",
        currentVersion: "0.1.0",
        notes: null,
      });
    }
  });

  it("keeps an automatic check quiet when there is nothing new or it failed", () => {
    expect(viewForCheck({ status: "upToDate" }, false, pref, 1000, false)).toBe(
      null,
    );
    expect(viewForCheck(failed, false, pref, 1000, false)).toBeNull();
  });

  it("answers a check the user asked for, whatever it found", () => {
    expect(
      viewForCheck({ status: "upToDate" }, true, pref, 1000, false),
    ).toEqual({ kind: "upToDate" });
    expect(viewForCheck(failed, true, pref, 1000, false)).toEqual({
      kind: "failed",
      message: "Could not reach the update server.",
    });
  });

  it("does not interrupt another dialog or repeat a postponed version automatically", () => {
    expect(viewForCheck(available, false, pref, 1000, true)).toBeNull();
    const later = { ...pref, postponed: { version: "0.2.0", at: 900 } };
    expect(viewForCheck(available, false, later, 1000, false)).toBeNull();
    // The user asking again always sees it.
    expect(viewForCheck(available, true, later, 1000, true)?.kind).toBe(
      "available",
    );
  });
});
