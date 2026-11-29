// Reference generators describe their circuits in the earlier shape. Normalize
// them to project schema v4 and add the Stage 12 documentation block so the
// committed fixtures use the same schematic as the Engine.

const emptyDocumentation = () => ({
  designators: [],
  wireNumbers: [],
  terminals: [],
  notes: [],
  titleBlock: {
    title: "",
    drawingNumber: "",
    revision: "",
    author: "",
    company: "",
    date: "",
  },
  sheets: [],
});

export function withDocumentation(value) {
  if (Array.isArray(value)) return value.map(withDocumentation);
  if (value === null || typeof value !== "object") return value;

  const isLiveSchematic =
    value.schemaVersion === 2 && "rails" in value && "components" in value;
  const result = {};

  for (const [key, child] of Object.entries(value)) {
    result[key] = withDocumentation(child);
    if (isLiveSchematic && key === "rails") {
      result.documentation = emptyDocumentation();
    }
  }
  if (isLiveSchematic) result.schemaVersion = 4;

  return result;
}

/** The inverse, for a generator that reads committed fixtures and describes them in the earlier shape. */
export function withoutDocumentation(value) {
  if (Array.isArray(value)) return value.map(withoutDocumentation);
  if (value === null || typeof value !== "object") return value;

  const isLiveSchematic =
    value.schemaVersion === 4 &&
    "documentation" in value &&
    "components" in value;
  const result = {};

  for (const [key, child] of Object.entries(value)) {
    if (isLiveSchematic && key === "documentation") continue;
    result[key] = withoutDocumentation(child);
  }
  if (isLiveSchematic) result.schemaVersion = 2;

  return result;
}
