import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { section, supplement, webPackages } from "./release-notices.mjs";

const roots = [];
function fixture(name, files = { LICENSE: "Licence text" }) {
  const root = mkdtempSync(join(tmpdir(), "oc-notices-"));
  roots.push(root);
  const pkg = { name, version: "1.0.0", license: "MIT" };
  writeFileSync(join(root, "package.json"), JSON.stringify(pkg));
  for (const [file, text] of Object.entries(files))
    writeFileSync(join(root, file), text);
  return { ...pkg, root };
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("release notices", () => {
  it("includes transitive packages once and sorts notices independently of tree order", async () => {
    const a = fixture("alpha", {
      "LICENSE-MIT": "MIT terms",
      "NOTICE.txt": "Attribution",
      "README.md": "Excluded",
    });
    const b = fixture("beta");
    const shared = { path: a.root, version: a.version };
    const tree = {
      dependencies: {
        beta: {
          path: b.root,
          version: b.version,
          dependencies: { alpha: shared },
        },
        alpha: shared,
      },
    };
    const packages = webPackages(tree);
    expect(packages).toHaveLength(2);
    const text = await section("JavaScript dependencies", packages);
    expect(text).toBe(await section("JavaScript dependencies", [a, b]));
    expect(text).toContain("alpha@1.0.0 (MIT)\n\nMIT terms\n\nAttribution");
    expect(text).not.toContain("Excluded");
  });

  it("rejects incomplete or mismatched package trees", async () => {
    const pkg = fixture("missing", { NOTICE: "Does not replace the licence" });
    expect(() => webPackages({ dependencies: { missing: {} } })).toThrow(
      /path/,
    );
    expect(() =>
      webPackages({
        dependencies: { missing: { path: pkg.root, version: "2.0.0" } },
      }),
    ).toThrow(/version/);
    await expect(section("Rust dependencies", [])).rejects.toThrow(/Empty/);
    await expect(section("Rust dependencies", [pkg])).rejects.toThrow(
      /No licence/,
    );
    await expect(
      section("Rust dependencies", [fixture("empty", { LICENSE: " " })]),
    ).rejects.toThrow(/Empty notice/);
  });

  it("takes the mimalloc licence from the copy libmimalloc-sys carries", async () => {
    const wrapper = fixture("mimalloc", {});
    const sys = fixture("libmimalloc-sys", {});
    mkdirSync(join(sys.root, "mimalloc"));
    writeFileSync(join(sys.root, "mimalloc", "LICENSE"), "Bundled terms");
    const text = await section("Rust dependencies", [wrapper, sys]);
    expect(text).toContain("mimalloc@1.0.0 (MIT)\n\nBundled terms");
    expect(text).toContain("libmimalloc-sys@1.0.0 (MIT)\n\nBundled terms");
  });

  it("stops on upstream errors or unexpected licence bytes", async () => {
    await expect(
      supplement(
        "alloc-stdlib@0.3.0",
        async () => new Response(null, { status: 404 }),
      ),
    ).rejects.toThrow(/404/);
    await expect(
      supplement("alloc-stdlib@0.3.0", async () => new Response("changed")),
    ).rejects.toThrow(/checksum/);
  });
});
