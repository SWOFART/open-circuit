import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function releaseVersion(tag) {
  // Only stable tags feed the single stable update channel.
  if (!/^v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/.test(tag)) {
    throw new Error("Expected a stable release tag in the form vX.Y.Z.");
  }
  return tag.slice(1);
}

export function createUpdateManifest({ tag, notes, signature, date }) {
  const version = releaseVersion(tag);
  if (!signature.trim()) {
    throw new Error("The Tauri installer signature is empty.");
  }
  const installer = `Open-Circuit_${version}_x64-setup.exe`;
  return {
    version,
    pub_date: date.toISOString(),
    notes,
    platforms: {
      "windows-x86_64": {
        url: `https://github.com/SWOFART/open-circuit/releases/download/${tag}/${installer}`,
        signature: signature.trim(),
      },
    },
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [tag, directory] = process.argv.slice(2);
  if (!tag || !directory) {
    throw new Error(
      "Usage: node scripts/update-manifest.mjs vX.Y.Z <release directory>",
    );
  }
  const version = releaseVersion(tag);
  const manifest = createUpdateManifest({
    tag,
    notes: readFileSync(join(directory, "RELEASE_NOTES.md"), "utf8"),
    signature: readFileSync(
      join(directory, `Open-Circuit_${version}_x64-setup.exe.sig`),
      "utf8",
    ),
    date: new Date(),
  });
  writeFileSync(
    join(directory, "latest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
}
