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

export function linkedCoil(component: ComponentSpec): StableId | undefined {
  return component.typeId === "control_coil"
    ? component.id
    : "driverCoilId" in component
      ? component.driverCoilId
      : undefined;
}
