import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The release notes of docs/contracts/stage-18-distribution.md section 8.
//
//   node scripts/release-notes.mjs draft --version 0.2.0 [--since v0.1.0 | --since-date 2026-11-01]
//       Drafts a CHANGELOG section from the pull requests merged into main since the previous
//       tag (or date), grouped by the type prefix of their titles. A person edits the draft into
//       prose before the tag. Needs the GitHub CLI (`gh`), signed in.
//   node scripts/release-notes.mjs extract --version 0.2.0
//       Prints the section of CHANGELOG.md for that version, which is the body of the GitHub
//       Release. It fails when there is none.

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

/** The groups of a draft, in order: the title prefix that selects each and its heading. */
export const GROUPS = [
  { types: ["feat"], heading: "Features" },
  { types: ["fix"], heading: "Fixes" },
  { types: ["docs"], heading: "Documentation" },
  { types: ["test"], heading: "Tests" },
  { types: ["ci", "build"], heading: "CI and build" },
  { types: ["chore", "refactor", "perf", "style"], heading: "Maintenance" },
];
const OTHER = "Other changes";

/** `type(scope): text` of a pull request title; a title without a known shape has no type. */
export function parseTitle(title) {
  const match = /^([a-z]+)(?:\(([^)]*)\))?!?:\s*(.+)$/.exec(title.trim());
  return match
    ? { type: match[1], scope: match[2] ?? null, text: match[3] }
    : { type: null, scope: null, text: title.trim() };
}

/**
 * The pull requests (`{ number, title, url }`) in groups, each group in the order of the pull
 * request number. A type that no group names, and a title with no type, go to "Other changes".
 */
export function groupPullRequests(pullRequests) {
  const sorted = [...pullRequests].sort((a, b) => a.number - b.number);
  const result = [];
  for (const group of GROUPS) {
    const members = sorted.filter((pr) =>
      group.types.includes(parseTitle(pr.title).type ?? ""),
    );
    if (members.length > 0) result.push({ heading: group.heading, members });
  }
  const known = new Set(GROUPS.flatMap((group) => group.types));
  const rest = sorted.filter((pr) => {
    const { type } = parseTitle(pr.title);
    return type === null || !known.has(type);
  });
  if (rest.length > 0) result.push({ heading: OTHER, members: rest });
  return result;
}

/** One line of the draft: the title text, its scope, and the pull request as a link. */
export function describe(pr) {
  const { scope, text } = parseTitle(pr.title);
  const cleaned = text.replace(/\s*\(#\d+\)\s*$/, "");
  const prefix = scope ? `**${scope}:** ` : "";
  return `- ${prefix}${cleaned} ([#${pr.number}](${pr.url}))`;
}

/** A CHANGELOG section (Keep a Changelog layout) for `version`, drafted from pull requests. */
export function draftSection(version, date, pullRequests) {
  const lines = [`## [${version}] - ${date}`, ""];
  for (const { heading, members } of groupPullRequests(pullRequests)) {
    lines.push(`### ${heading}`, "", ...members.map(describe), "");
  }
  if (pullRequests.length === 0) lines.push("No merged pull requests.", "");
  lines.push(
    "<!-- Edit this draft into prose, then state: the stages whose acceptance record this",
    "     release contains (docs/acceptance/), whether the project or assignment format changed,",
    "     any removed behavior, and whether the installer is signed. -->",
    "",
  );
  return lines.join("\n");
}

/**
 * The text of the `## [version]` section of a changelog, up to the next `## ` heading, or null.
 */
export function extractSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const heading = (line) => /^##\s/.test(line);
  const start = lines.findIndex((line) =>
    new RegExp(`^##\\s+\\[${escapeRegExp(version)}\\](?:\\s|$)`).test(line),
  );
  if (start < 0) return null;
  let end = lines.findIndex((line, index) => index > start && heading(line));
  if (end < 0) end = lines.length;
  const body = lines
    .slice(start + 1, end)
    .join("\n")
    .trim();
  return body.length > 0 ? body : null;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function option(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? (argv[index + 1] ?? null) : null;
}

function run(command, args) {
  return execFileSync(command, args, {
    encoding: "utf8",
    cwd: repositoryRoot,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

/** The pull requests merged into main after `sinceIso` (all of them when it is null). */
function mergedPullRequests(sinceIso) {
  const listed = JSON.parse(
    run("gh", [
      "pr",
      "list",
      "--state",
      "merged",
      "--base",
      "main",
      "--limit",
      "1000",
      "--json",
      "number,title,url,mergedAt",
    ]),
  );
  return listed.filter((pr) => sinceIso === null || pr.mergedAt > sinceIso);
}

function main(argv) {
  const [command] = argv;
  const version = option(argv, "--version");
  if (!version || !["draft", "extract"].includes(command ?? "")) {
    console.error(
      "Usage: node scripts/release-notes.mjs draft|extract --version X.Y.Z [--since TAG | --since-date YYYY-MM-DD]",
    );
    process.exit(2);
  }

  if (command === "extract") {
    const changelog = readFileSync(
      join(repositoryRoot, "CHANGELOG.md"),
      "utf8",
    );
    const section = extractSection(changelog, version);
    if (section === null) {
      console.error(
        `::error::CHANGELOG.md has no section for version ${version}.`,
      );
      process.exit(1);
    }
    console.log(section);
    return;
  }

  const tag = option(argv, "--since");
  const date = option(argv, "--since-date");
  const sinceIso = tag
    ? run("git", ["log", "-1", "--format=%cI", tag]).trim()
    : date
      ? `${date}T00:00:00Z`
      : null;
  const today = new Date().toISOString().slice(0, 10);
  console.log(draftSection(version, today, mergedPullRequests(sinceIso)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
