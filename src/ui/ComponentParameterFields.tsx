import type { ComponentCatalog } from "../generated/ComponentCatalog";
import type { ComponentSpec } from "../generated/ComponentSpec";
import type { ComponentTypeId } from "../generated/ComponentTypeId";
import type { ParameterDefinition } from "../generated/ParameterDefinition";
import type { Unit } from "../generated/Unit";
import type { ParameterId } from "../generated/ParameterId";
import type { StableId } from "../generated/StableId";
import { TIME_RELAY_FUNCTIONS, functionTypeOf } from "../symbols/timeRelayCoil";
import { ChoiceParameterField } from "./ChoiceParameterField";
import { message } from "./messages";
import { OptionalParameterField } from "./OptionalParameterField";
import { ParameterField } from "./ParameterField";
import { TimingDiagram } from "./TimingDiagram";
import { parameterNote } from "./parameterHints";

export interface ComponentParameterFieldsProps {
  readonly catalog: ComponentCatalog;
  readonly component: ComponentSpec;
  /** The part's label, such as R1. */
  readonly label: string;
  /** False when the fields cannot be edited at all (a locked part, a pending operation). */
  readonly editable: boolean;
  readonly onCommit: (
    componentId: StableId,
    parameterId: ParameterId,
    value: number,
  ) => void;
  readonly onClear: (componentId: StableId, parameterId: ParameterId) => void;
  /** Only the parameters of this section of the Inspector; all of them when left out. */
  readonly section?: ParameterSection;
}

/** The sections of the Inspector that hold a part's parameters (Stage 19 contract, issue 457). */
export type ParameterSection = "electrical" | "mechanical";

const MECHANICAL_UNITS: ReadonlySet<Unit> = new Set<Unit>([
  "kilogram_meter_squared",
  "newton_meter",
  "newton_meter_per_amp",
  "newton_meter_second_per_radian",
  "radian_per_second",
]);

/** The section a parameter belongs to, by the quantity its unit measures. */
export function parameterSection(
  definition: ParameterDefinition,
): ParameterSection {
  return MECHANICAL_UNITS.has(definition.unit) ? "mechanical" : "electrical";
}

/** What the two times of a time relay coil mean in each function that uses them. */
const TIME_KEYS: Partial<Record<ComponentTypeId, readonly [string, string?]>> =
  {
    relay_on_delay: ["onDelay"],
    relay_off_delay: ["offDelay"],
    relay_on_off_delay: ["onDelay", "offDelay"],
    relay_pulse_on: ["pulse"],
    relay_pulse_off: ["pulse"],
    relay_flasher: ["onPhase", "offPhase"],
    relay_star_delta: ["star", "changeover"],
  };

/** The parameters the chosen function uses, each time named for what it does there. */
function timeRelayFields(
  definitions: readonly ParameterDefinition[],
  functionType: ComponentTypeId,
): readonly ParameterDefinition[] {
  const [first, second] = TIME_KEYS[functionType] ?? ["time"];
  const named = (definition: ParameterDefinition, name: string) => ({
    ...definition,
    descriptionKey: `component.timeRelay.${name}`,
  });

  return definitions.flatMap((definition) => {
    switch (definition.id) {
      case "timeSeconds":
        return [named(definition, first)];
      case "secondTimeSeconds":
        return second ? [named(definition, second)] : [];
      case "startWithPulse":
        return functionType === "relay_flasher" ? [definition] : [];
      default:
        return [definition];
    }
  });
}

/**
 * The parameter widgets of one component, from the catalog's metadata. The Inspector and the
 * double-click editor both render exactly this, and both report through the same callbacks, so
 * a value goes through one validation, one SI conversion and one command path.
 */
export function ComponentParameterFields({
  catalog,
  component,
  label,
  editable,
  onCommit,
  onClear,
  section,
}: ComponentParameterFieldsProps) {
  const entry = catalog.componentTypes.find(
    (candidate) => candidate.typeId === component.typeId,
  );
  const values = component.parameters as Record<string, number>;
  const functionType = functionTypeOf(component);

  return (
    <>
      {section !== "mechanical" && <TimingDiagram typeId={functionType} />}
      {(component.typeId === "time_relay_coil"
        ? timeRelayFields(entry?.parameters ?? [], functionType)
        : (entry?.parameters ?? [])
      )
        .filter(
          (definition) =>
            section === undefined || parameterSection(definition) === section,
        )
        .map((definition) => {
          const value = values[definition.id];
          const key = `${component.id}:${definition.id}`;

          if (definition.id === "function") {
            return (
              <label key={key} className="parameter-field">
                {label} {message(definition.descriptionKey).toLowerCase()}
                <select
                  value={value}
                  disabled={!editable}
                  onChange={(event) =>
                    onCommit(
                      component.id,
                      definition.id,
                      Number(event.currentTarget.value),
                    )
                  }
                >
                  {TIME_RELAY_FUNCTIONS.map(({ typeId, name }, index) => (
                    <option key={typeId} value={index + 1}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            );
          }

          if (
            definition.domain === "zero_or_one" ||
            definition.domain === "zero_one_or_two"
          ) {
            return (
              <ChoiceParameterField
                key={key}
                label={label}
                definition={definition}
                committedValue={value}
                disabled={!editable}
                onCommit={(next) => onCommit(component.id, definition.id, next)}
                onClear={() => onClear(component.id, definition.id)}
              />
            );
          }

          if (definition.optional) {
            return (
              <OptionalParameterField
                key={key}
                label={label}
                definition={definition}
                committedValue={value}
                disabled={!editable}
                onCommit={(next) => onCommit(component.id, definition.id, next)}
                onClear={() => onClear(component.id, definition.id)}
              />
            );
          }

          return value === undefined ? null : (
            <ParameterField
              key={key}
              label={label}
              definition={definition}
              committedValue={value}
              disabled={!editable}
              note={parameterNote(definition)}
              onCommit={(next) => onCommit(component.id, definition.id, next)}
            />
          );
        })}
    </>
  );
}
