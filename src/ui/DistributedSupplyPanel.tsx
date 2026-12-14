import { useState, type FormEvent } from "react";
import { resolvePinPositions } from "../editor/geometry";
import type { ComponentSpec } from "../generated/ComponentSpec";
import type { DistributedSourceTerminals } from "../generated/DistributedSourceTerminals";
import type { SchematicDocumentStore } from "../store/document";
import { symbols } from "../symbols";
import { Panel } from "./Panel";

type Supply = Extract<
  ComponentSpec,
  {
    typeId: "three_phase_source_star" | "three_phase_source_delta";
  }
>;

export function DistributedSupplyPanel({
  source,
  store,
  disabled,
}: {
  source: Supply;
  store: SchematicDocumentStore;
  disabled: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const pins = resolvePinPositions(source, symbols);
  const distributed = source.distributedTerminals !== undefined;

  function apply(event: FormEvent<HTMLFormElement>, withRails: boolean) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const read = (pin: string) => ({
      x: Number(data.get(`${pin}-x`)),
      y: Number(data.get(`${pin}-y`)),
    });
    const terminals: DistributedSourceTerminals = {
      l1: read("l1"),
      l2: read("l2"),
      l3: read("l3"),
      ...(source.typeId === "three_phase_source_star" ? { n: read("n") } : {}),
    };
    try {
      store.transact(() => {
        store.setSourceTerminals(source.id, terminals);
        if (!withRails) return;
        const points = Object.entries(terminals);
        if (
          new Set(points.map(([, point]) => point.x)).size !== points.length
        ) {
          throw new Error("Give each rail a different X coordinate.");
        }
        const top = Math.min(...points.map(([, point]) => point.y));
        const bottom = Math.max(...points.map(([, point]) => point.y)) + 4;
        const peX = Math.max(...points.map(([, point]) => point.x)) + 2;
        for (const [pin, point] of points) {
          store.addRail({ name: pin.toUpperCase(), x: point.x, top, bottom });
        }
        store.addRail({ name: "PE", x: peX, top, bottom });
      });
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }

  return (
    <Panel
      id="supply-drawing"
      title="Three-phase supply drawing"
      headingId="supply-drawing-heading"
    >
      <form
        key={JSON.stringify(pins)}
        onSubmit={(event) => {
          const button = (event.nativeEvent as SubmitEvent).submitter;
          apply(event, button?.getAttribute("value") === "rails");
        }}
      >
        <fieldset disabled={disabled}>
          <legend>Terminal positions</legend>
          {pins.map(({ pinId, position }) => (
            <div key={pinId} className="parameter-row">
              {(["x", "y"] as const).map((axis) => (
                <label key={axis}>
                  {pinId.toUpperCase()} {axis.toUpperCase()}
                  <input
                    name={`${pinId}-${axis}`}
                    type="number"
                    required
                    step="1"
                    min={-2147483648}
                    max={2147483647}
                    defaultValue={position[axis]}
                  />
                </label>
              ))}
            </div>
          ))}
          <button type="submit">Save distributed terminals</button>
          <button type="submit" value="rails">
            Save and create rails
          </button>
          {distributed && (
            <button
              type="button"
              onClick={() => {
                try {
                  store.setSourceTerminals(source.id, undefined);
                  setError(null);
                } catch (failure) {
                  setError(
                    failure instanceof Error
                      ? failure.message
                      : String(failure),
                  );
                }
              }}
            >
              Use compact symbol
            </button>
          )}
        </fieldset>
      </form>
      <p className="panel-note">
        Wires stay in place when you edit terminal coordinates. Connect PE to an
        earth electrode.
      </p>
      {error && <p role="alert">{error}</p>}
    </Panel>
  );
}
