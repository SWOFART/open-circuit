import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// A check that what a release publishes carries no secret (docs/contracts/stage-18-distribution.md
// section 4, "Secrets"): every file under the given directories is searched, as bytes, for the
// shapes of the keys and tokens the pipeline handles. It reports the file and the kind of match,
// never the matched text.

/** The shapes of a secret: a name for the report and the pattern that finds it. */
export const SECRET_SHAPES = [
  {
    kind: "a private key block",
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  },
  {
    kind: "a minisign or Tauri signing secret key",
    pattern: /untrusted comment: [^\r\n]*secret key/i,
  },
  {
    kind: "a GitHub token",
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/,
  },
  {
    kind: "a GitHub fine-grained token",
    pattern: /\bgithub_pat_[A-Za-z0-9_]{50,}\b/,
  },
  {
    kind: "an Authorization header",
    pattern: /\bAuthorization:\s*(?:Bearer|token)\s+\S{20,}/i,
  },
  {
    kind: "the signing key variable with a value",
    pattern: /TAURI_SIGNING_PRIVATE_KEY(?:_PASSWORD)?\s*[=:]\s*\S{8,}/,
  },
];

/** The kinds of secret found in a block of bytes. */
export function findSecrets(bytes) {
  const text = Buffer.from(bytes).toString("latin1");
  return SECRET_SHAPES.filter(({ pattern }) => pattern.test(text)).map(
    ({ kind }) => kind,
  );
}

function* filesUnder(directory) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) yield* filesUnder(path);
    else yield path;
  }
}

/** Every `{ file, kinds }` found under the directories; a directory that is missing throws. */
export function scanDirectories(directories) {
  const found = [];
  for (const directory of directories) {
    for (const file of filesUnder(directory)) {
      const kinds = findSecrets(readFileSync(file));
      if (kinds.length > 0) found.push({ file, kinds });
    }
  }
  return found;
}

function main(directories) {
  if (directories.length === 0) {
    console.error("Usage: node scripts/scan-for-secrets.mjs <directory>...");
    process.exit(2);
  }
  const found = scanDirectories(directories);
  for (const { file, kinds } of found) {
    console.error(`::error file=${file}::Found ${kinds.join(", ")}.`);
  }
  if (found.length > 0) process.exit(1);
  console.log(`No secret shapes found under ${directories.join(", ")}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
