import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// One version, four places (docs/contracts/stage-18-distribution.md section 3). The workspace
// `Cargo.toml` is the source of truth; the other three must equal it. With `--tag vX.Y.Z` the tag
// must name that same version too, which is what the release workflow checks.

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

/** `MAJOR.MINOR.PATCH` with optional dot-separated pre-release identifiers (Semantic Versioning). */
const IDENTIFIER = "(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)";
const SEMVER = new RegExp(
  `^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-(${IDENTIFIER}(?:\\.${IDENTIFIER})*))?$`,
);

export function isSemanticVersion(text) {
  return SEMVER.test(text);
}

/** The `version` of the `[workspace.package]` table, or null. */
export function workspaceVersion(cargoToml) {
  const lines = cargoToml.split(/\r?\n/);
  const start = lines.findIndex(
    (line) => line.trim() === "[workspace.package]",
  );
  if (start < 0) return null;
  for (const line of lines.slice(start + 1)) {
    if (line.trim().startsWith("[")) return null;
    const match = /^version\s*=\s*"([^"]+)"/.exec(line.trim());
    if (match) return match[1];
  }
  return null;
}

/** The version of every place, read from the repository at `root`. */
export function readVersions(root = repositoryRoot) {
  const read = (path) => readFileSync(join(root, path), "utf8");
  return {
    "Cargo.toml": workspaceVersion(read("Cargo.toml")),
    "package.json": JSON.parse(read("package.json")).version ?? null,
    "crates/app/package.json":
      JSON.parse(read("crates/app/package.json")).version ?? null,
    "crates/app/tauri.conf.json":
      JSON.parse(read("crates/app/tauri.conf.json")).version ?? null,
  };
}

/**
 * The problems of a set of versions: a missing or malformed source of truth, a place that
 * differs from it, and a tag that does not name it. An empty list means all is well.
 */
export function versionProblems(versions, tag = null) {
  const source = versions["Cargo.toml"];
  if (source === null || source === undefined) {
    return ["Cargo.toml has no version in [workspace.package]."];
  }
  const problems = [];
  if (!isSemanticVersion(source)) {
    problems.push(`Cargo.toml version "${source}" is not a Semantic Version.`);
  }
  for (const [place, version] of Object.entries(versions)) {
    if (place !== "Cargo.toml" && version !== source) {
      problems.push(
        `${place} has version ${JSON.stringify(version)}, Cargo.toml has "${source}".`,
      );
    }
  }
  if (tag !== null && tag !== `v${source}`) {
    problems.push(
      `The tag "${tag}" is not "v${source}", the version of the files.`,
    );
  }
  return problems;
}

function main(argv) {
  const index = argv.indexOf("--tag");
  const tag = index >= 0 ? (argv[index + 1] ?? "") : null;
  const versions = readVersions();
  const problems = versionProblems(versions, tag);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`::error::${problem}`);
    process.exit(1);
  }
  console.log(`The version is ${versions["Cargo.toml"]} in all four places.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
