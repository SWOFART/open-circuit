import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("checks committed Stage 20 time relay references", () => {
  const script = fileURLToPath(
    new URL("./stage20-references.mjs", import.meta.url),
  );
  const output = execFileSync(process.execPath, [script, "--check"], {
    encoding: "utf8",
  });
  expect(output).toMatch(/Verified 94 Stage 20 time relay cases/);
});
