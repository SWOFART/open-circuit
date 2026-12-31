import type { ResultSnapshot } from "../generated/ResultSnapshot";
import type { DeviceState } from "../generated/DeviceState";

// The frame envelope is specified in docs/contracts/stage-4-components.md section 5 and encoded by
// crates/app/src/frame.rs. This decoder must accept and reject the same bytes; the shared
// golden fixture tests/golden/stage-1-frame.json is what keeps the two in agreement.

export const FIXED_HEADER_LENGTH = 60;
/** Revision tokens are opaque; the bridge bounds them so a frame stays small. */
export const MAX_REVISION_BYTES = 256;
/** Far above any Stage 1 layout; guards the length arithmetic and allocation. */
export const MAX_VALUE_COUNT = 65_536;
export const MAX_STATE_COUNT = 32_768;

const MAGIC = [0x4f, 0x43, 0x46, 0x32]; // "OCF2"

/** State-record kinds of the single-output time relays; value bits 0 to 2 are shared. */
const TIME_RELAY_KINDS = new Map<
  number,
  | "relayOnDelay"
  | "relayOffDelay"
  | "relayPulseOn"
  | "relayPulseOff"
  | "relayOnOffDelay"
  | "relayFlasher"
>([
  [6, "relayOnDelay"],
  [7, "relayOffDelay"],
  [22, "relayPulseOn"],
  [23, "relayPulseOff"],
  [24, "relayOnOffDelay"],
  [25, "relayFlasher"],
]);

export class FrameDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FrameDecodeError";
  }
}

/** Where the numeric payload starts: after the header and revision, 8-byte aligned. */
export function payloadOffset(revisionLength: number): number {
  return Math.ceil((FIXED_HEADER_LENGTH + revisionLength) / 8) * 8;
}

function formatRunId(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));

  return [
    hex.slice(0, 4).join(""),
    hex.slice(4, 6).join(""),
    hex.slice(6, 8).join(""),
    hex.slice(8, 10).join(""),
    hex.slice(10, 16).join(""),
  ].join("-");
}

/**
 * Decodes one binary frame. Throws `FrameDecodeError` for anything malformed, so a
 * corrupt frame can be discarded instead of being shown.
 */
export function decodeFrame(buffer: ArrayBuffer): ResultSnapshot {
  if (buffer.byteLength < FIXED_HEADER_LENGTH) {
    throw new FrameDecodeError(
      `A frame needs at least ${FIXED_HEADER_LENGTH} bytes, found ${buffer.byteLength}.`,
    );
  }

  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  if (!MAGIC.every((byte, index) => bytes[index] === byte)) {
    throw new FrameDecodeError("The frame does not start with the OCF2 magic.");
  }

  const valueCount = view.getUint32(48, true);
  const stateCount = view.getUint32(52, true);
  const revisionLength = view.getUint32(56, true);

  if (revisionLength > MAX_REVISION_BYTES) {
    throw new FrameDecodeError(
      `The document revision is ${revisionLength} bytes; the limit is ${MAX_REVISION_BYTES}.`,
    );
  }

  if (valueCount > MAX_VALUE_COUNT) {
    throw new FrameDecodeError(
      `The frame has ${valueCount} values; the limit is ${MAX_VALUE_COUNT}.`,
    );
  }
  if (stateCount > MAX_STATE_COUNT) {
    throw new FrameDecodeError(
      `The frame has ${stateCount} state records; the limit is ${MAX_STATE_COUNT}.`,
    );
  }

  const payloadStart = payloadOffset(revisionLength);
  const expectedLength = payloadStart + 8 * valueCount + 32 * stateCount;

  if (buffer.byteLength !== expectedLength) {
    throw new FrameDecodeError(
      `The frame is ${buffer.byteLength} bytes but its header describes ${expectedLength}.`,
    );
  }

  const revisionEnd = FIXED_HEADER_LENGTH + revisionLength;
  let documentRevision: string;

  try {
    // `ignoreBOM: true` keeps a leading U+FEFF as part of the string, as Rust does, so
    // both decoders return the same revision for the same bytes.
    documentRevision = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes.subarray(FIXED_HEADER_LENGTH, revisionEnd));
  } catch {
    throw new FrameDecodeError("The document revision is not valid UTF-8.");
  }

  for (let index = revisionEnd; index < payloadStart; index += 1) {
    if (bytes[index] !== 0) {
      throw new FrameDecodeError("The header padding is not zero.");
    }
  }

  const simulationTimeSeconds = view.getFloat64(24, true);

  if (!Number.isFinite(simulationTimeSeconds)) {
    throw new FrameDecodeError("The simulation time is not finite.");
  }

  // DataView reads little-endian on every platform; the 8-byte alignment of the payload
  // also lets a Float64Array view it in place where that is worth doing.
  const values: number[] = [];

  for (let index = 0; index < valueCount; index += 1) {
    const value = view.getFloat64(payloadStart + 8 * index, true);

    if (!Number.isFinite(value)) {
      throw new FrameDecodeError("A frame value is not finite.");
    }

    values.push(value);
  }

  const states: DeviceState[] = [];
  const stateStart = payloadStart + 8 * valueCount;
  let previousId: Uint8Array | null = null;
  for (let index = 0; index < stateCount; index += 1) {
    const offset = stateStart + 32 * index;
    const idBytes = bytes.slice(offset, offset + 16);
    if (previousId && compareBytes(previousId, idBytes) >= 0) {
      throw new FrameDecodeError(
        "Device-state records are duplicated or not ordered by UUID bytes.",
      );
    }
    previousId = idBytes;
    const kind = view.getUint8(offset + 16);
    const value = view.getUint8(offset + 17);
    const flags = view.getUint16(offset + 18, true);
    // Bit 0: a transition time is present. Bit 1: the contact conducts, defined only for
    // a switch (kind 3) and a push button (kind 4).
    const conducting = (flags & 2) !== 0;
    if ((flags & ~3) !== 0 || (conducting && kind !== 3 && kind !== 4)) {
      throw new FrameDecodeError(
        "A device-state record contains unknown flag bits.",
      );
    }
    if (bytes.subarray(offset + 20, offset + 24).some((byte) => byte !== 0)) {
      throw new FrameDecodeError("A device-state reserved field is not zero.");
    }
    const transitionTime = view.getFloat64(offset + 24, true);
    const hasTransitionTime = (flags & 1) !== 0;
    if (
      (hasTransitionTime &&
        (!Number.isFinite(transitionTime) ||
          transitionTime < 0 ||
          transitionTime > simulationTimeSeconds)) ||
      (!hasTransitionTime &&
        bytes.subarray(offset + 24, offset + 32).some((byte) => byte !== 0))
    ) {
      throw new FrameDecodeError(
        "A device-state transition time is invalid or in the future.",
      );
    }
    const common = {
      componentId: formatRunId(idBytes),
      ...(hasTransitionTime
        ? { lastTransitionTimeSeconds: transitionTime }
        : {}),
    };
    if (kind === 1 && (value === 0 || value === 1)) {
      states.push({
        ...common,
        kind: "relay",
        state: value === 0 ? "released" : "picked",
      });
    } else if (kind === 2 && (value === 0 || value === 1)) {
      states.push({
        ...common,
        kind: "fuse",
        state: value === 0 ? "intact" : "tripped",
      });
    } else if (kind === 3 && (value === 0 || value === 1)) {
      states.push({
        ...common,
        kind: "switch",
        position: value === 0 ? "open" : "closed",
        conducting,
      });
    } else if (kind === 4 && (value === 0 || value === 1)) {
      states.push({
        ...common,
        kind: "pushButton",
        position: value === 0 ? "released" : "pressed",
        conducting,
      });
    } else if (kind === 8 && value <= 1) {
      states.push({
        ...common,
        kind: "limitSwitch",
        position: value === 0 ? "released" : "pressed",
      });
    } else if (kind === 9 && value <= 1) {
      states.push({
        ...common,
        kind: "emergencyStop",
        position: value === 0 ? "armed" : "latched",
      });
    } else if (kind === 10 && value <= 2) {
      states.push({
        ...common,
        kind: "selectorSwitch",
        position: value === 0 ? "left" : value === 1 ? "center" : "right",
      });
    } else if (kind === 11 && value <= 1) {
      states.push({
        ...common,
        kind: "keySwitch",
        position: value === 0 ? "off" : "on",
      });
    } else if (TIME_RELAY_KINDS.has(kind) && value <= 7) {
      states.push({
        ...common,
        kind: TIME_RELAY_KINDS.get(kind)!,
        energized: (value & 1) !== 0,
        outputOn: (value & 2) !== 0,
        timing: (value & 4) !== 0,
      });
    } else if (kind === 26 && value <= 15 && (value & 0b1010) !== 0b1010) {
      states.push({
        ...common,
        kind: "relayStarDelta",
        energized: (value & 1) !== 0,
        starOn: (value & 2) !== 0,
        timing: (value & 4) !== 0,
        deltaOn: (value & 8) !== 0,
      });
    } else if ((kind === 27 || kind === 28) && value <= 15) {
      states.push({
        ...common,
        kind: kind === 27 ? "relayControlOffDelay" : "relayControlPulse",
        energized: (value & 1) !== 0,
        outputOn: (value & 2) !== 0,
        timing: (value & 4) !== 0,
        controlOn: (value & 8) !== 0,
      });
    } else if (kind >= 12 && kind <= 21) {
      // Kinds 12 to 21 have zero flags and no transition time (stage-14-more-parts.md).
      const state = stage14State(kind, value, common.componentId);
      if (state === undefined) {
        throw new FrameDecodeError(
          "A device-state record has an unknown kind or value.",
        );
      }
      if (flags !== 0) {
        throw new FrameDecodeError(
          "A device-state record contains unknown flag bits.",
        );
      }
      states.push(state);
    } else if (kind === 5 && (value === 0 || value === 1)) {
      states.push({
        ...common,
        kind: "contactor",
        state: value === 0 ? "released" : "picked",
      });
    } else {
      throw new FrameDecodeError(
        "A device-state record has an unknown kind or value.",
      );
    }
  }

  return {
    metadata: {
      runId: formatRunId(bytes.subarray(32, 48)),
      documentRevision,
      layoutVersion: view.getUint32(4, true),
      simulationStep: view.getBigUint64(16, true),
      simulationTimeSeconds,
      frameSequence: view.getBigUint64(8, true),
    },
    values,
    states,
  };
}

/** The state of a Stage 14 part (kinds 12 to 21), or nothing if the value is not in its table. */
function stage14State(
  kind: number,
  value: number,
  componentId: string,
): DeviceState | undefined {
  const on = value === 1;
  switch (kind) {
    case 12:
      return value <= 1 ? { componentId, kind: "lamp", lit: on } : undefined;
    case 13:
      return value <= 1
        ? { componentId, kind: "indicator", lit: on }
        : undefined;
    case 14:
      return value <= 1
        ? { componentId, kind: "solenoid", energized: on }
        : undefined;
    case 15:
      return value <= 1
        ? { componentId, kind: "valve", position: on ? "open" : "closed" }
        : undefined;
    case 16:
      return value <= 1
        ? { componentId, kind: "buzzer", active: on }
        : undefined;
    case 17:
      return value <= 1 ? { componentId, kind: "led", lit: on } : undefined;
    case 18:
      return value <= 1
        ? { componentId, kind: "zenerDiode", inBreakdown: on }
        : undefined;
    case 19:
      return value <= 1
        ? { componentId, kind: "mosfetN", conducting: on }
        : undefined;
    case 20:
      return value <= 2
        ? {
            componentId,
            kind: "operationalAmplifier",
            state: (["linear", "clippedLow", "clippedHigh"] as const)[value]!,
          }
        : undefined;
    case 21:
      return value <= 1
        ? { componentId, kind: "frequencyConverter", enabled: on }
        : undefined;
    default:
      return undefined;
  }
}

function compareBytes(left: Uint8Array, right: Uint8Array): number {
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return left[index]! - right[index]!;
  }
  return 0;
}
