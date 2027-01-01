import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

// These packages omit the repository licence from their published archive.
// Pin both the source revision and the exact bytes. Review changes on upgrades.
const supplements = [
  {
    packages: ["alloc-stdlib@0.3.0"],
    path: "dropbox/rust-alloc-no-stdlib/0a81fd6928ea3b33c8cd484aa4575d50ffb98012/LICENSE",
    digest: "c0c56f26d9c051cac4d200c34c84e7ae9aaa853e01a982a1df08b09931e518ae",
  },
  {
    packages: ["clipboard-win@5.4.3"],
    path: "DoumanAsh/clipboard-win/ed27008ae5d1f10cfbb266de039f0fb35fd05a56/LICENSE",
    digest: "c9bff75738922193e67fa726fa225535870d2aa1059f91452c411736284ad566",
  },
  {
    packages: ["ts-rs@11.1.0", "ts-rs-macros@11.1.0"],
    path: "Aleph-Alpha/ts-rs/1dce5297090804082e9639d2b7d851ba815aa359/LICENSE",
    digest: "db7f7f8e7236a2d0b41b855b2501b7b913caebbcda6ce498637a304ad1706ce1",
  },
  {
    packages: [
      "webview2-com@0.39.1",
      "webview2-com-sys@0.39.1",
      "webview2-com-macros@0.8.1",
    ],
    path: "wravery/webview2-rs/edc2caf886175ccaebe86078c9cfe1ae2a187328/LICENSE",
    digest: "0dcf41516e608bbcb6cdc5229feb7b86fe4a643b85e7df251133c93408fdac73",
  },
  {
    packages: ["@pixi/colord@2.9.6"],
    path: "pixijs/colord/5344fbf77b736f81cd33c21050021bc09bc9dd1d/LICENSE.md",
    digest: "7613d4594ee8b6163926af3435dae61c9e3d5a27cd137bd76a543ba40002d8fc",
  },
];

// The mimalloc packages ship no licence beside their manifest. libmimalloc-sys
// carries the licence of the Microsoft repository both are published from.
const bundled = {
  mimalloc: { owner: "libmimalloc-sys", path: "mimalloc/LICENSE" },
  "libmimalloc-sys": { owner: "libmimalloc-sys", path: "mimalloc/LICENSE" },
};

function bundledNotice(name, packages) {
  const entry = Object.hasOwn(bundled, name) ? bundled[name] : undefined;
  const owner = entry && packages.find((item) => item.name === entry.owner);
  if (!owner) return undefined;
  const text = readFileSync(join(owner.root, entry.path), "utf8").trim();
  if (!text) throw new Error(`Empty notice for ${name}`);
  return text;
}

export async function supplement(id, request = fetch) {
  const entry = supplements.find((item) => item.packages.includes(id));
  if (!entry) throw new Error(`No licence text for ${id}`);
  const url = "https://raw.githubusercontent.com/" + entry.path;
  const response = await request(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok)
    throw new Error(`Licence request failed for ${id}: ${response.status}`);
  const data = await response.bytes();
  if (createHash("sha256").update(data).digest("hex") !== entry.digest)
    throw new Error(`Licence checksum mismatch for ${id}`);
  return url + "\n" + new TextDecoder("utf-8", { fatal: true }).decode(data);
}

function rustPackages() {
  const target = "x86_64-pc-windows-msvc";
  const cargo = (...args) =>
    execFileSync("cargo", args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  const metadata = JSON.parse(
    cargo(
      "metadata",
      "--locked",
      "--format-version",
      "1",
      "--filter-platform",
      target,
    ),
  );
  const packages = new Map(
    metadata.packages.map((p) => [p.name + " v" + p.version, p]),
  );
  const tree = cargo(
    "tree",
    "--locked",
    "-p",
    "open-circuit-app",
    "--target",
    target,
    "-e",
    "normal",
    "--prefix",
    "none",
  );
  const names = new Set(
    tree
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(" ", 2).join(" ")),
  );
  const result = [];
  for (const name of names) {
    const pkg = packages.get(name);
    if (!pkg) throw new Error(`Missing metadata for ${name}`);
    if (!metadata.workspace_members.includes(pkg.id))
      result.push({ ...pkg, root: dirname(pkg.manifest_path) });
  }
  return result;
}

export function webPackages(project) {
  const found = new Map();
  function visit(parent) {
    for (const child of Object.values({
      ...parent.dependencies,
      ...parent.optionalDependencies,
    })) {
      if (!child.path) throw new Error("Missing installed dependency path");
      const pkg = JSON.parse(
        readFileSync(join(child.path, "package.json"), "utf8"),
      );
      if (pkg.version !== child.version)
        throw new Error("Installed JavaScript version mismatch");
      const id = pkg.name + "@" + pkg.version;
      found.set(id, { ...pkg, root: child.path });
      visit(child);
    }
  }
  visit(project);
  return [...found.values()];
}

export async function section(title, packages) {
  if (!packages.length) throw new Error("Empty " + title);
  const entries = [];
  const cache = new Map();
  for (const { name, version, license, root } of packages) {
    const id = name + "@" + version;
    if (!name || !version || typeof license !== "string" || !license.trim())
      throw new Error(`Missing licence metadata for ${id}`);
    const files = readdirSync(root, { withFileTypes: true })
      .filter(
        (f) =>
          f.isFile() &&
          /^(licen[cs]es?|copying|notice|copyright)([._-]|$)/i.test(f.name),
      )
      .map((f) => f.name)
      .sort();
    const texts = files.map((file) => {
      const text = readFileSync(join(root, file), "utf8").trim();
      if (!text) throw new Error(`Empty notice for ${id}`);
      return text;
    });
    if (!files.some((file) => /^(licen[cs]e|copying)/i.test(file))) {
      if (id === "selectors@0.38.0") {
        // This crate distributes the Mozilla licence notice in its source header.
        const header = readFileSync(join(root, "lib.rs"), "utf8").split(
          "*/",
          1,
        )[0];
        if (!header.includes("https://mozilla.org/MPL/2.0/"))
          throw new Error("Missing MPL notice");
        texts.push(header + "*/");
      } else if (bundledNotice(name, packages)) {
        texts.push(bundledNotice(name, packages));
      } else {
        const entry = supplements.find((item) => item.packages.includes(id));
        if (!cache.has(entry)) cache.set(entry, await supplement(id));
        texts.push(cache.get(entry));
      }
    }
    entries.push(
      [id + " (" + license + ")", ...texts]
        .join("\n\n")
        .replaceAll("\r\n", "\n"),
    );
  }
  return [title, ...entries.sort()].join("\n\n");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const projects = JSON.parse(readFileSync(0, "utf8"));
  const project = projects.find((item) => item.name === "open-circuit");
  if (!project) throw new Error("Missing web workspace");
  const rust = rustPackages();
  const web = webPackages(project);
  for (const name of Object.keys(
    JSON.parse(readFileSync("package.json", "utf8")).dependencies,
  )) {
    if (!project.dependencies?.[name])
      throw new Error(`Missing production dependency ${name}`);
  }
  const output = [
    await section("Rust dependencies", rust),
    await section("JavaScript dependencies", web),
  ].join("\n\n");
  mkdirSync("target", { recursive: true });
  writeFileSync("target/THIRD-PARTY-NOTICES.txt", output + "\n");
  console.log(
    `Collected notices for ${rust.length} Rust and ${web.length} JavaScript packages.`,
  );
}
