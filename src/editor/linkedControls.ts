import type { ComponentSpec } from "../generated/ComponentSpec";
import type { ComponentTypeId } from "../generated/ComponentTypeId";
import type { StableId } from "../generated/StableId";

type DrivenContactType =
  "driven_contact_no" | "driven_contact_nc" | "driven_contact_changeover";

export function isDrivenContact(
  typeId: ComponentTypeId,
): typeId is DrivenContactType {
  return (
    typeId === "driven_contact_no" ||
    typeId === "driven_contact_nc" ||
    typeId === "driven_contact_changeover"
  );
}

/** The time relays with one output, which can drive a separately drawn contact. */
const TIME_RELAY_DRIVERS: ReadonlySet<ComponentTypeId> = new Set([
  "relay_on_delay",
  "relay_off_delay",
  "relay_pulse_on",
  "relay_pulse_off",
  "relay_on_off_delay",
  "relay_flasher",
  "relay_control_off_delay",
  "relay_control_pulse",
]);

/** Whether a driven contact may name a part of this type (Stage 20 contract section 6). */
export function isContactDriver(typeId: ComponentTypeId): boolean {
  return (
    typeId === "control_coil" ||
    typeId === "time_relay_coil" ||
    TIME_RELAY_DRIVERS.has(typeId)
  );
}

export function linkedCoil(component: ComponentSpec): StableId | undefined {
  return isContactDriver(component.typeId)
    ? component.id
    : "driverCoilId" in component
      ? component.driverCoilId
      : undefined;
}
