import assert from "node:assert/strict";
import { test } from "vitest";
import { createUpdateManifest } from "./update-manifest.mjs";

const release = {
  tag: "v1.2.3",
  notes: "Release notes\n",
  signature: "installer-signature\n",
  date: new Date("2026-11-30T12:00:00Z"),
};

test("builds the Windows stable updater entry from the installer signature", () => {
  assert.deepEqual(createUpdateManifest(release), {
    version: "1.2.3",
    pub_date: "2026-11-30T12:00:00.000Z",
    notes: release.notes,
    platforms: {
      "windows-x86_64": {
        url: "https://github.com/SWOFART/open-circuit/releases/download/v1.2.3/Open-Circuit_1.2.3_x64-setup.exe",
        signature: "installer-signature",
      },
    },
  });
});

test("rejects prerelease tags and empty signatures", () => {
  assert.throws(
    () => createUpdateManifest({ ...release, tag: "v1.2.3-rc.1" }),
    /stable release tag/,
  );
  assert.throws(
    () => createUpdateManifest({ ...release, signature: "  " }),
    /signature is empty/,
  );
});
