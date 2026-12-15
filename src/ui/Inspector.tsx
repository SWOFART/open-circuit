import type { ParameterId } from "../generated/ParameterId";
import type { Schematic } from "../generated/Schematic";
import type { StableId } from "../generated/StableId";
import type { SimulationState } from "../store/simulation";
import {
  ComponentParameterFields,
  parameterSection,
  type ParameterSection,
} from "./ComponentParameterFields";
import { DesignatorField } from "./DesignatorField";
import { Panel } from "./Panel";

export interface InspectorProps {
  readonly state: SimulationState;
  readonly schematic: Schematic;
  readonly labels: ReadonlyMap<StableId, string>;
  readonly disabled?: boolean;
  /** Parts an assignment locks: their parameters are shown but cannot be edited. */
  readonly lockedComponents?: ReadonlySet<StableId>;
  readonly onCommit: (
    componentId: StableId,
    parameterId: ParameterId,
    value: number,
  ) => void;
  /** Stops storing an optional parameter, such as an initial condition. */
  readonly onClear?: (componentId: StableId, parameterId: ParameterId) => void;
  /** Stores a designator and returns why it was refused, or null; left out in an assignment. */
  readonly onSetDesignator?: (
    componentId: StableId,
    text: string,
  ) => string | null;
}

const SECTIONS: readonly ParameterSection[] = ["electrical", "mechanical"];

const SECTION_TITLES: Record<ParameterSection, string> = {
  electrical: "Electrical parameters",
  mechanical: "Mechanical parameters",
};

/**
 * Edits every parameter of every component, part by part, in sections: the identity (the
 * designator), the electrical and the mechanical parameters, each value with its unit. Names,
 * units, defaults and domains come from the Rust catalog.
 */
export function Inspector({
  state,
  schematic,
  labels,
  disabled = false,
  lockedComponents,
  onCommit,
  onClear = () => {},
  onSetDesignator,
}: InspectorProps) {
  const { catalog } = state;
  const editable = !disabled && catalog !== null && state.status !== "loading";
  const designators = new Map(
    schematic.documentation.designators.map((entry) => [
      entry.componentId,
      entry.designator,
    ]),
  );

  return (
    <Panel id="inspector" title="Inspector" headingId="inspector-heading">
      {lockedComponents !== undefined && lockedComponents.size > 0 && (
        <p className="parameter-hint">
          Parts locked by the assignment cannot be edited.
        </p>
      )}
      {catalog === null ? (
        <p className="panel-note">
          {state.status === "unavailable" || state.status === "failed"
            ? "The component catalog is unavailable."
            : "Waiting for the component catalog."}
        </p>
      ) : schematic.components.length === 0 ? (
        <p className="panel-note">
          No components yet. Choose one from the palette.
        </p>
      ) : (
        schematic.components.map((component) => {
          const label = labels.get(component.id) ?? component.typeId;
          const definitions =
            catalog.componentTypes.find(
              (entry) => entry.typeId === component.typeId,
            )?.parameters ?? [];
          const sections = SECTIONS.filter((section) =>
            definitions.some(
              (definition) => parameterSection(definition) === section,
            ),
          );
          return (
            <div key={component.id} className="inspector-part">
              <h3 className="inspector-part-title">{label}</h3>
              {onSetDesignator !== undefined && (
                <div className="inspector-section">
                  <h4>Identity</h4>
                  <DesignatorField
                    label={label}
                    committed={designators.get(component.id)}
                    others={[...designators]
                      .filter(([id]) => id !== component.id)
                      .map(([, name]) => name)}
                    disabled={!editable}
                    onCommit={(text) => onSetDesignator(component.id, text)}
                  />
                </div>
              )}
              {sections.map((section) => (
                <div key={section} className="inspector-section">
                  <h4>{SECTION_TITLES[section]}</h4>
                  <ComponentParameterFields
                    catalog={catalog}
                    component={component}
                    label={label}
                    section={section}
                    editable={
                      editable &&
                      !(lockedComponents?.has(component.id) ?? false)
                    }
                    onCommit={onCommit}
                    onClear={onClear}
                  />
                </div>
              ))}
            </div>
          );
        })
      )}
    </Panel>
  );
}
