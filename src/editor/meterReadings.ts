import type { ComponentTypeId } from "../generated/ComponentTypeId";
import type { ResultLayout } from "../generated/ResultLayout";
import type { StableId } from "../generated/StableId";
import type { Unit } from "../generated/Unit";
import { measurementValidityKey } from "../store/measurementValidity";
import { formatSi } from "../ui/units";

// What a measuring instrument shows above itself on the canvas: its reading with the unit while
// there is one, and the unit alone otherwise. The values are the Engine's; nothing is calculated.

const READING_DIGITS = 4;

interface Meter {
  readonly unit: string;
  /** The key of the slot that holds the instrument's own reading. */
  readonly key: (id: StableId) => string;
}

export const METERS: Partial<Record<ComponentTypeId, Meter>> = {
  voltmeter: { unit: "V", key: (id) => `${id}:voltage` },
  ammeter: { unit: "A", key: (id) => `${id}:current` },
  ac_voltmeter: { unit: "V", key: (id) => `${id}/rms_voltage` },
  ac_ammeter: { unit: "A", key: (id) => `${id}/rms_current` },
  wattmeter: { unit: "W", key: (id) => `${id}/real_power` },
};

/** The readings of the run on screen, by component ID. A meter without a valid one is absent. */
export function meterReadings(
  components: readonly {
    readonly id: StableId;
    readonly typeId: ComponentTypeId;
  }[],
  layout: ResultLayout,
  values: readonly number[],
): ReadonlyMap<StableId, string> {
  const slots = new Map(layout.slots.map((slot) => [slot.key, slot]));
  const valueOf = (key: string): number | undefined => {
    const slot = slots.get(key);
    return slot ? values[slot.offset] : undefined;
  };
  const readings = new Map<StableId, string>();

  for (const component of components) {
    const slot = slots.get(METERS[component.typeId]?.key(component.id) ?? "");
    if (!slot) continue;

    const value = values[slot.offset];
    const validity = measurementValidityKey(slot);
    if (value === undefined || (validity && valueOf(validity) !== 1)) continue;

    // Short enough to stand over the meter.
    readings.set(
      component.id,
      formatSi(Number(value.toPrecision(READING_DIGITS)), slot.unit as Unit),
    );
  }

  return readings;
}
