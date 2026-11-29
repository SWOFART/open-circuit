import { describe, expect, it } from "vitest";
import {
  describe as describeLine,
  draftSection,
  extractSection,
  groupPullRequests,
  parseTitle,
} from "./release-notes.mjs";

const pr = (number, title) => ({
  number,
  title,
  url: `https://github.com/SWOFART/open-circuit/pull/${number}`,
});

describe("a pull request title", () => {
  it("has a type, an optional scope and the text", () => {
    expect(parseTitle("feat(ui): analysis controls and plots (#238)")).toEqual({
      type: "feat",
      scope: "ui",
      text: "analysis controls and plots (#238)",
    });
    expect(parseTitle("fix: a bug")).toEqual({
      type: "fix",
      scope: null,
      text: "a bug",
    });
    expect(parseTitle("feat(app)!: breaking").type).toBe("feat");
  });

  it("has no type when it does not have the shape", () => {
    expect(parseTitle("Add switchable IEC and GOST schematic symbols")).toEqual(
      {
        type: null,
        scope: null,
        text: "Add switchable IEC and GOST schematic symbols",
      },
    );
    expect(parseTitle("Merge pull request #5 from x/y").type).toBeNull();
  });
});

describe("grouping", () => {
  const prs = [
    pr(9, "docs(acceptance): record Stage 17 (#239)"),
    pr(3, "fix(editor): a spur (#353)"),
    pr(7, "feat(ui): panel (#238)"),
    pr(5, "feat(app): bridge (#237)"),
    pr(8, "ci(release): installer (#241)"),
    pr(2, "Add switchable symbols"),
    pr(6, "weird: unknown type"),
    pr(4, "test(store): more"),
  ];

  it("orders the groups, and each group by pull request number", () => {
    const groups = groupPullRequests(prs);

    expect(groups.map((group) => group.heading)).toEqual([
      "Features",
      "Fixes",
      "Documentation",
      "Tests",
      "CI and build",
      "Other changes",
    ]);
    expect(groups[0].members.map((member) => member.number)).toEqual([5, 7]);
  });

  it("puts a title with no type, and a type no group names, under Other changes", () => {
    const other = groupPullRequests(prs).at(-1);

    expect(other.members.map((member) => member.number)).toEqual([2, 6]);
  });

  it("leaves out a group with nothing in it", () => {
    expect(
      groupPullRequests([pr(1, "fix: one")]).map((group) => group.heading),
    ).toEqual(["Fixes"]);
  });
});

describe("a draft section", () => {
  it("describes each pull request with its scope and a link, without the trailing number", () => {
    expect(describeLine(pr(238, "feat(ui): analysis controls (#238)"))).toBe(
      "- **ui:** analysis controls ([#238](https://github.com/SWOFART/open-circuit/pull/238))",
    );
    expect(describeLine(pr(2, "Add symbols"))).toBe(
      "- Add symbols ([#2](https://github.com/SWOFART/open-circuit/pull/2))",
    );
  });

  it("has the Keep a Changelog heading, the groups and the reminder to write prose", () => {
    const section = draftSection("0.2.0", "2026-12-01", [
      pr(1, "feat: first"),
      pr(2, "fix: second"),
    ]);

    expect(section.startsWith("## [0.2.0] - 2026-12-01\n")).toBe(true);
    expect(section).toContain("### Features");
    expect(section).toContain("### Fixes");
    expect(section).toContain("acceptance record");
  });

  it("says so when nothing was merged", () => {
    expect(draftSection("0.2.0", "2026-12-01", [])).toContain(
      "No merged pull requests.",
    );
  });
});

const CHANGELOG = `# Changelog

## [Unreleased]

Things not yet released.

## [0.2.0] - 2026-12-01

### Features

- A thing.

## [0.1.0] - 2026-11-01

First.
`;

describe("extracting a section", () => {
  it("returns the text of one version up to the next heading", () => {
    expect(extractSection(CHANGELOG, "0.2.0")).toBe(
      "### Features\n\n- A thing.",
    );
    expect(extractSection(CHANGELOG, "0.1.0")).toBe("First.");
  });

  it("returns null for a version with no section, and for an empty one", () => {
    expect(extractSection(CHANGELOG, "0.3.0")).toBeNull();
    expect(
      extractSection("## [1.0.0] - x\n\n## [0.9.0] - y\n\ntext\n", "1.0.0"),
    ).toBeNull();
  });

  it("does not match a version that only starts the same, or has dots read as wildcards", () => {
    expect(extractSection("## [0.10.0] - x\n\ntext\n", "0.1.0")).toBeNull();
    expect(extractSection("## [0x1x0] - x\n\ntext\n", "0.1.0")).toBeNull();
  });

  it("reads a file with Windows line ends", () => {
    expect(extractSection(CHANGELOG.replace(/\n/g, "\r\n"), "0.1.0")).toBe(
      "First.",
    );
  });
});
