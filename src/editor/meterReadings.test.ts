import { describe, expect, it } from "vitest";
import type { ResultLayout } from "../generated/ResultLayout";
import type { Schematic } from "../generated/Schematic";
import { dividerSchematic } from "../store/fixtures";
import { symbols } from "../symbols";
import { METERS, meterReadings } from "./meterReadings";
import { buildScene, type SceneShape } from "./scene";

const ID = "00000000-0000-4000-8000-000000000002";

const TYPES = [
  "voltmeter",
  "ammeter",
  "ac_voltmeter",
  "ac_ammeter",
  "wattmeter",
] as const;

const layout = (...slots: [string, string, string][]): ResultLayout =>
  ({
    slots: slots.map(([key, quantity, unit], offset) => ({
      key,
      componentId: ID,
      quantity,
      unit,
      signConvention: "none",
      offset,
    })),
  }) as unknown as ResultLayout;

const meter = (typeId: (typeof TYPES)[number]) => [{ id: ID, typeId }];

describe("meter readings", () => {
  it("formats the instrument's own quantity with its unit", () => {
    expect(
      meterReadings(
        meter("voltmeter"),
        layout([`${ID}:voltage`, "voltage", "volt"]),
        [12],
      ).get(ID),
    ).toBe("12 V");
    expect(
      meterReadings(
        meter("ammeter"),
        layout([`${ID}:current`, "current", "amp"]),
        [0.5],
      ).get(ID),
    ).toBe("500 mA");
  });

  it("keeps a reading to four digits", () => {
    expect(
      meterReadings(
        meter("ac_voltmeter"),
        layout(
          [`${ID}/rms_voltage`, "rmsVoltage", "volt"],
          [`${ID}/valid`, "flag", "dimensionless"],
        ),
        [229.983456, 1],
      ).get(ID),
    ).toBe("230 V");
    expect(
      meterReadings(
        meter("ac_ammeter"),
        layout(
          [`${ID}/rms_current`, "rmsCurrent", "amp"],
          [`${ID}/valid`, "flag", "dimensionless"],
        ),
        [0.012345678, 1],
      ).get(ID),
    ).toBe("12.35 mA");
  });

  it("leaves out an AC reading until the Engine says it is valid", () => {
    const slots = layout(
      [`${ID}/real_power`, "realPower", "watt"],
      [`${ID}/valid`, "flag", "dimensionless"],
    );

    expect(meterReadings(meter("wattmeter"), slots, [0, 0]).has(ID)).toBe(
      false,
    );
    expect(meterReadings(meter("wattmeter"), slots, [60, 1]).get(ID)).toBe(
      "60 W",
    );
  });
});

describe("what stands above a meter", () => {
  const schematic = (
    typeId: string,
    rotationDeg: number,
    mirrored: boolean,
  ): Schematic => ({
    ...dividerSchematic,
    components: dividerSchematic.components.map((component) =>
      component.id === ID
        ? ({
            ...component,
            typeId,
            rotationDeg,
            mirrored,
          } as typeof component)
        : component,
    ),
  });

  const box = (shape: SceneShape) => {
    if (shape.kind === "label") {
      const halfWidth = shape.halfWidth ?? 0.8;
      const halfHeight = shape.halfHeight ?? 0.3;
      const { x, y } = shape.position;
      return [x - halfWidth, x + halfWidth, y - halfHeight, y + halfHeight];
    }
    if (shape.kind === "circle") {
      const { center, radius } = shape;
      return [
        center.x - radius,
        center.x + radius,
        center.y - radius,
        center.y + radius,
      ];
    }
    if (shape.kind !== "polyline") return null;
    const xs = shape.points.map((point) => point.x);
    const ys = shape.points.map((point) => point.y);
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  };

  const texts = (
    typeId: string,
    readings?: ReadonlyMap<string, string>,
  ): string[] =>
    buildScene(schematic(typeId, 0, false), symbols, { readings })
      .shapes.filter((shape) => shape.owner.id === ID)
      .flatMap((shape) => (shape.kind === "label" ? [shape.text] : []));

  it("is the unit without a reading, the reading with one, and nothing off the canvas", () => {
    for (const typeId of TYPES) {
      expect(texts(typeId, new Map())).toContain(METERS[typeId]!.unit);
      expect(texts(typeId, new Map([[ID, "1.5 kV"]]))).toContain("1.5 kV");
      expect(texts(typeId)).toEqual([]);
    }
    expect(texts("resistor", new Map())).toEqual([]);
  });

  it.each(TYPES)(
    "a %s keeps it clear of its drawing, pins and name in every orientation",
    (typeId) => {
      for (const rotationDeg of [0, 90, 180, 270]) {
        for (const mirrored of [false, true]) {
          const own = buildScene(
            schematic(typeId, rotationDeg, mirrored),
            symbols,
            {
              labels: new Map([[ID, "PV1"]]),
              readings: new Map([[ID, "233.4 V"]]),
            },
          ).shapes.filter((shape) => shape.owner.id === ID);
          const labels = own.filter((shape) => shape.kind === "label");
          expect(labels).toHaveLength(2);

          for (const label of labels) {
            const [left, right, top, bottom] = box(label)!;
            for (const other of own) {
              const taken = other === label ? null : box(other);
              const overlaps =
                taken !== null &&
                taken[0]! < right! &&
                taken[1]! > left! &&
                taken[2]! < bottom! &&
                taken[3]! > top!;
              expect(
                overlaps,
                `${rotationDeg} ${String(mirrored)} ${label.kind === "label" ? label.text : ""} ${other.kind}`,
              ).toBe(false);
            }
          }
        }
      }
    },
  );
});
