import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { energizedWireIds } from "../editor/wireEnergy";
import type { ResultLayout } from "../generated/ResultLayout";
import type { ResultSnapshot } from "../generated/ResultSnapshot";
import type { Schematic } from "../generated/Schematic";
import type { StableId } from "../generated/StableId";
import { decodeFrame } from "./frameCodec";
import { isLayoutCoherent, isSnapshotCurrent } from "./simulation";

interface Recording {
  schematic: Schematic;
  runId: StableId;
  layout: ResultLayout;
  frames: { hex: string; revision: string; step: number }[];
}

const recordingPath = fileURLToPath(
  new URL("../../target/tmp/bundled-example-frames.json", import.meta.url),
);
const recorded = existsSync(recordingPath);
if (!recorded && process.env.CI) {
  throw new Error(
    "Run cargo test -p open-circuit-app --test example_library before Vitest.",
  );
}
const examples = (
  recorded ? JSON.parse(readFileSync(recordingPath, "utf8")) : {}
) as Record<string, Recording>;

describe.skipIf(!recorded)(
  "bundled example frames from the simulation bridge",
  () => {
    it("includes each bundled relay and contactor drawing", () => {
      expect(Object.keys(examples)).toEqual(
        expect.arrayContaining([
          "relay-latch",
          "linked-start-stop",
          "three-phase-starter",
          "direct-on-line-start",
          "flashing-lamp",
          "pulse-control",
          "star-delta-relay",
          "time-relay-bench",
        ]),
      );
    });

    it("lights the held branch and clears it after Stop using decoded frames", () => {
      const { frames, layout } = examples["linked-start-stop"]!;
      const before = "00000000-0000-4000-8000-000000000009";
      const behind = "00000000-0000-4000-8000-00000000000a";
      const neutral = "00000000-0000-4000-8000-000000000008";
      const energizedAt = (step: number) => {
        const { hex } = frames.find((entry) => entry.step === step)!;
        const frame = decodeFrame(
          Uint8Array.from(Buffer.from(hex, "hex")).buffer,
        );
        return energizedWireIds(layout, frame.values);
      };
      expect(energizedAt(5)).toContain(before);
      expect(energizedAt(5)).not.toContain(behind);
      expect(energizedAt(40)).toContain(behind);
      expect(energizedAt(40)).not.toContain(neutral);
      expect(energizedAt(frames.at(-1)!.step)).not.toContain(behind);
    });

    for (const [name, example] of Object.entries(examples)) {
      it(`accepts every frame of ${name} and rejects stale frames`, () => {
        const { frames, layout, runId, schematic } = example;
        expect(frames.length).toBeGreaterThan(1);
        expect(isLayoutCoherent(layout)).toBe(true);
        expect(
          layout.slots
            .filter(({ quantity }) => quantity === "rmsPotential")
            .map(({ componentId }) => componentId)
            .sort(),
        ).toEqual(schematic.wires.map(({ id }) => id).sort());
        let last: ResultSnapshot | null = null;
        for (const { hex, revision, step } of frames) {
          const bytes = Uint8Array.from(Buffer.from(hex, "hex"));
          const frame = decodeFrame(bytes.buffer);
          const run = { runId, layout, documentRevision: revision };
          expect(frame.metadata.simulationStep).toBe(BigInt(step));
          expect(isSnapshotCurrent(run, last, frame, schematic)).toBe(true);
          expect(isSnapshotCurrent(run, frame, frame, schematic)).toBe(false);
          if (last && last.metadata.documentRevision !== revision) {
            expect(isSnapshotCurrent(run, null, last, schematic)).toBe(false);
          }
          last = frame;
        }
      });
    }
  },
);
