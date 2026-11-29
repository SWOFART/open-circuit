import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  isSemanticVersion,
  readVersions,
  versionProblems,
  workspaceVersion,
} from "./check-version.mjs";

const CARGO = `[workspace]
members = ["crates/engine"]

[workspace.package]
version = "1.2.3"
edition = "2024"

[workspace.dependencies]
version = "9.9.9"
`;

describe("the version of the workspace", () => {
  it("is the one of [workspace.package], not of another table", () => {
    expect(workspaceVersion(CARGO)).toBe("1.2.3");
  });

  it("is null when there is none", () => {
    expect(
      workspaceVersion('[workspace.package]\nedition = "2024"\n'),
    ).toBeNull();
    expect(workspaceVersion('[package]\nversion = "1.0.0"\n')).toBeNull();
    expect(
      workspaceVersion(
        '[workspace.package]\nedition = "2024"\n[other]\nversion = "1.0.0"\n',
      ),
    ).toBeNull();
  });

  it("reads a file with Windows line ends", () => {
    expect(workspaceVersion(CARGO.replace(/\n/g, "\r\n"))).toBe("1.2.3");
  });
});

describe("Semantic Versioning", () => {
  it.each([
    "0.1.0",
    "1.0.0",
    "10.20.30",
    "0.3.0-rc.1",
    "1.0.0-alpha",
    "1.0.0-0.3.7",
  ])("accepts %s", (version) => expect(isSemanticVersion(version)).toBe(true));

  it.each([
    "1",
    "1.0",
    "01.0.0",
    "1.0.0.0",
    "v1.0.0",
    "1.0.0-",
    "1.0.0-01",
    "",
  ])("refuses %j", (version) => expect(isSemanticVersion(version)).toBe(false));
});

const same = {
  "Cargo.toml": "0.2.0",
  "package.json": "0.2.0",
  "crates/app/package.json": "0.2.0",
  "crates/app/tauri.conf.json": "0.2.0",
};

describe("the problems of a set of versions", () => {
  it("are none when the four places agree", () => {
    expect(versionProblems(same)).toEqual([]);
    expect(versionProblems(same, "v0.2.0")).toEqual([]);
  });

  it("name every place that differs from Cargo.toml", () => {
    const problems = versionProblems({
      ...same,
      "package.json": "0.1.0",
      "crates/app/tauri.conf.json": null,
    });

    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("package.json");
    expect(problems[1]).toContain("tauri.conf.json");
  });

  it("refuse a tag that is not v plus the version", () => {
    expect(versionProblems(same, "v0.2.1")).toHaveLength(1);
    expect(versionProblems(same, "0.2.0")).toHaveLength(1);
    expect(versionProblems(same, "")).toHaveLength(1);
  });

  it("refuse a missing or malformed source of truth", () => {
    expect(versionProblems({ ...same, "Cargo.toml": null })).toHaveLength(1);
    const malformed = Object.fromEntries(
      Object.keys(same).map((place) => [place, "latest"]),
    );
    expect(versionProblems(malformed)).toHaveLength(1);
  });
});

describe("the repository itself", () => {
  it("has one version in all four places", () => {
    expect(versionProblems(readVersions())).toEqual([]);
  });

  it("reads the four places of a directory", () => {
    const root = mkdtempSync(join(tmpdir(), "oc-version-"));
    try {
      mkdirSync(join(root, "crates", "app"), { recursive: true });
      writeFileSync(join(root, "Cargo.toml"), CARGO);
      writeFileSync(join(root, "package.json"), '{"version":"1.2.3"}');
      writeFileSync(
        join(root, "crates/app/package.json"),
        '{"version":"1.2.3"}',
      );
      writeFileSync(
        join(root, "crates/app/tauri.conf.json"),
        '{"version":"1.2.3"}',
      );

      expect(versionProblems(readVersions(root), "v1.2.3")).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
