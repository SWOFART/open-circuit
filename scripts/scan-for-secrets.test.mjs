import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  findSecrets,
  scanDirectories,
  SECRET_SHAPES,
} from "./scan-for-secrets.mjs";

// The samples are assembled from parts, so this file does not itself contain a complete shape.
const samples = {
  "a private key block": ["-----BEGIN ", "PRIVATE KEY-----"],
  "a minisign or Tauri signing secret key": [
    "untrusted comment: ",
    "rsign encrypted secret key",
  ],
  "a GitHub token": ["gh", "p_", "a".repeat(36)],
  "a GitHub fine-grained token": ["github", "_pat_", "B".repeat(60)],
  "an Authorization header": ["Authorization: ", "Bearer ", "x".repeat(30)],
  "the signing key variable with a value": [
    "TAURI_SIGNING_PRIVATE_KEY",
    "=",
    "hunter2hunter2",
  ],
};

describe("the secret shapes", () => {
  it("each have a sample that finds them", () => {
    for (const { kind } of SECRET_SHAPES) {
      expect(findSecrets(Buffer.from(samples[kind].join("")))).toContain(kind);
    }
  });

  it("find nothing in ordinary text or an empty file", () => {
    expect(findSecrets(Buffer.from("Open Circuit 0.1.0 installer"))).toEqual(
      [],
    );
    expect(findSecrets(Buffer.alloc(0))).toEqual([]);
    expect(
      findSecrets(
        Buffer.from("TAURI_SIGNING_PRIVATE_KEY is set by the environment"),
      ),
    ).toEqual([]);
  });

  it("find a shape inside binary data", () => {
    const binary = Buffer.concat([
      Buffer.from([0, 1, 2, 255, 254]),
      Buffer.from(samples["a GitHub token"].join("")),
      Buffer.from([0, 0]),
    ]);

    expect(findSecrets(binary)).toEqual(["a GitHub token"]);
  });
});

describe("scanning directories", () => {
  it("reports the file and the kind, and never the text", () => {
    const root = mkdtempSync(join(tmpdir(), "oc-secrets-"));
    try {
      mkdirSync(join(root, "deep"));
      writeFileSync(join(root, "clean.txt"), "nothing here");
      writeFileSync(
        join(root, "deep", "leak.log"),
        samples["a private key block"].join(""),
      );

      expect(scanDirectories([root])).toEqual([
        {
          file: join(root, "deep", "leak.log"),
          kinds: ["a private key block"],
        },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails on a directory that is missing, so a wrong path is not read as clean", () => {
    expect(() =>
      scanDirectories([join(tmpdir(), "oc-no-such-directory-xyz")]),
    ).toThrow();
  });
});
