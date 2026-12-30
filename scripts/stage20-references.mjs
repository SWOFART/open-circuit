// Known-answer timing fixtures for the Stage 20 time relays.
//
// This is a second implementation of docs/contracts/stage-20-time-relays.md.
// It reads nothing from the Engine, so the Engine can be checked against it.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(
  new URL("../tests/golden/stage-20/", import.meta.url),
);
const file = directory + "time-relays.json";
const maxSameStepChanges = 16;

// Whole public steps of 1 ms; exact millisecond inputs stay exact.
function steps(seconds) {
  const nearest = Math.round(seconds * 1000);
  return seconds === nearest / 1000 ? nearest : Math.ceil(seconds * 1000);
}

// Each rule receives the sampled detectors: coil (the supply of a control
// relay) and signal (coil and B1 together). Detector edges are applied first,
// a due phase second.
const due = (relay, step, seconds) =>
  relay.since !== null && step - relay.since >= steps(seconds);

function release(relay) {
  for (const output of Object.keys(relay.outputs))
    relay.outputs[output] = false;
  relay.since = null;
  relay.phase = null;
}

const rules = {
  relay_pulse_on(relay, { rose, coil }, step, { pulseSeconds }) {
    if (!coil) return release(relay);
    if (rose) {
      relay.outputs.output = true;
      relay.since = step;
    }
    if (due(relay, step, pulseSeconds)) release(relay);
  },
  relay_pulse_off(relay, { fell, coil }, step, { pulseSeconds }) {
    if (coil) return release(relay);
    if (fell) {
      relay.outputs.output = true;
      relay.since = step;
    }
    if (due(relay, step, pulseSeconds)) release(relay);
  },
  relay_on_off_delay(relay, { coil }, step, settings) {
    if (coil === relay.outputs.output) {
      relay.since = null;
      return;
    }
    relay.since ??= step;
    const delay = coil ? settings.onDelaySeconds : settings.offDelaySeconds;
    if (due(relay, step, delay)) {
      relay.outputs.output = coil;
      relay.since = null;
    }
  },
  relay_flasher(relay, { rose, coil }, step, settings) {
    if (!coil) return release(relay);
    if (rose) {
      relay.outputs.output = settings.startWithPulse === 1;
      relay.since = step;
      return;
    }
    const phase = relay.outputs.output ? "onSeconds" : "offSeconds";
    if (due(relay, step, settings[phase])) {
      relay.outputs.output = !relay.outputs.output;
      relay.since = step;
    }
  },
  relay_star_delta(relay, { rose, coil }, step, settings) {
    if (!coil) return release(relay);
    if (rose) {
      relay.outputs.star = true;
      relay.phase = "star";
      relay.since = step;
    }
    if (relay.phase === "star" && due(relay, step, settings.starSeconds)) {
      relay.outputs.star = false;
      relay.phase = "changeover";
      relay.since = step;
    } else if (
      relay.phase === "changeover" &&
      due(relay, step, settings.changeoverSeconds)
    ) {
      relay.outputs.delta = true;
      relay.phase = null;
      relay.since = null;
    }
  },
  relay_control_off_delay(relay, { coil, signal }, step, { delaySeconds }) {
    if (!coil) return release(relay);
    if (signal) {
      relay.outputs.output = true;
      relay.since = null;
      return;
    }
    if (!relay.outputs.output) return;
    relay.since ??= step;
    if (due(relay, step, delaySeconds)) release(relay);
  },
  relay_control_pulse(relay, sample, step, { pulseSeconds }) {
    if (!sample.coil) return release(relay);
    if (due(relay, step, pulseSeconds)) release(relay);
    if (sample.signalRose && relay.since === null) {
      relay.outputs.output = true;
      relay.since = step;
    }
  },
};

const controlled = (type) => type.startsWith("relay_control_");

function level(changes, step) {
  let value = false;
  for (const [from, next] of changes) if (from <= step) value = next;
  return value;
}

// Runs one relay from compile. `feedback` puts the relay's own NC contact in
// series with the coil or with B1.
function simulate(type, settings, inputs, lastStep, feedback) {
  const relay = {
    coil: false,
    signal: false,
    outputs:
      type === "relay_star_delta"
        ? { star: false, delta: false }
        : { output: false },
    since: null,
    phase: null,
  };
  const changes = Object.fromEntries(
    Object.keys(relay.outputs).map((output) => [output, []]),
  );
  const phases = [];
  let running = null;
  const vector = () =>
    JSON.stringify([relay.outputs, relay.coil, relay.signal]);

  for (let step = 0; step <= lastStep; step += 1) {
    const seen = new Set([vector()]);
    for (let changed = 0; ; changed += 1) {
      const open = feedback !== undefined && relay.outputs.output;
      const coil = level(inputs.coil, step) && !(open && feedback === "coil");
      const signal =
        controlled(type) &&
        coil &&
        level(inputs.b1, step) &&
        !(open && feedback === "b1");
      const sample = {
        coil,
        signal,
        rose: coil && !relay.coil,
        fell: !coil && relay.coil,
        signalRose: signal && !relay.signal,
      };
      relay.coil = coil;
      relay.signal = signal;
      const before = { ...relay.outputs };
      rules[type](relay, sample, step, settings);
      const moved = Object.keys(before).filter(
        (output) => before[output] !== relay.outputs[output],
      );
      if (moved.length === 0) break;
      for (const output of moved)
        changes[output].push([step, relay.outputs[output]]);
      if (changed >= maxSameStepChanges || seen.has(vector()))
        return { error: { code: "EventChatter", step } };
      seen.add(vector());
    }
    if (running !== null && running[0] !== relay.since) {
      running[1] = step;
      running = null;
    }
    if (running === null && relay.since !== null) {
      running = [relay.since, null];
      phases.push(running);
    }
  }
  return { changes, phases };
}

const cases = {};

function add(id, type, settings, segments, feedback) {
  assert(!(id in cases), id);
  cases[id] = {
    type,
    settings,
    ...(feedback === undefined ? {} : { feedback }),
    segments: segments.map(({ lastStep, ...inputs }) => ({
      lastStep,
      inputs,
      expected: simulate(type, settings, inputs, lastStep, feedback),
    })),
  };
  return cases[id].segments[0].expected;
}

// "..##.." is one sampled level per public step.
function changesOf(diagram, scale = 1) {
  const changes = [];
  let value = false;
  [...diagram].forEach((mark, index) => {
    const next = mark === "#";
    if (next !== value) changes.push([index * scale, next]);
    value = next;
  });
  return changes;
}

// Section 4 of the contract, diagram for diagram. The flasher diagram uses
// durations below the 10 ms minimum, so each of its marks stands for 5 steps.
function diagram(id, type, settings, inputs, outputs, scale = 1) {
  const lines = { lastStep: Object.values(inputs)[0].length * scale - 1 };
  for (const [name, line] of Object.entries(inputs))
    lines[name] = changesOf(line, scale);
  const expected = add("diagram-" + id, type, settings, [lines]);
  for (const [output, line] of Object.entries(outputs))
    assert.deepEqual(
      expected.changes[output],
      changesOf(line, scale),
      id + "/" + output,
    );
}

diagram(
  "pulse-on",
  "relay_pulse_on",
  { pulseSeconds: 0.004 },
  { coil: "..##########....###....." },
  { output: "..####..........###....." },
);
diagram(
  "pulse-off",
  "relay_pulse_off",
  { pulseSeconds: 0.004 },
  { coil: "..####..........##..#..." },
  { output: "......####........##.###" },
);
diagram(
  "on-off-delay",
  "relay_on_off_delay",
  { onDelaySeconds: 0.003, offDelaySeconds: 0.005 },
  { coil: "..########......##......" },
  { output: ".....##########........." },
);
for (const [startWithPulse, output] of [
  [1, "..###..###..#...."],
  [0, "....###..###....."],
])
  diagram(
    "flasher-start-" + startWithPulse,
    "relay_flasher",
    { onSeconds: 0.015, offSeconds: 0.01, startWithPulse },
    { coil: "..###########...." },
    { output },
    5,
  );
diagram(
  "star-delta",
  "relay_star_delta",
  { starSeconds: 0.005, changeoverSeconds: 0.002 },
  { coil: "..############...." },
  { star: "..#####...........", delta: ".........#####...." },
);
diagram(
  "control-off-delay",
  "relay_control_off_delay",
  { delaySeconds: 0.003 },
  { coil: ".################..", b1: "...###....###...###" },
  { output: "...######.#######.." },
);
diagram(
  "control-pulse",
  "relay_control_pulse",
  { pulseSeconds: 0.004 },
  { coil: ".###############..", b1: "...#....######.#.." },
  { output: "...####.####...#.." },
);

// Deadlines. `at(n)` builds the inputs for a phase of n steps: an input change
// `offset` steps after the phase starts, followed by a fresh activation.
const on = (step) => [step, true];
const off = (step) => [step, false];
const both = (coil, b1) => ({ coil, b1 });

function deadlines(id, type, settingsFor, phaseSteps, at) {
  // A whole duration and one that rounds up: 3 and 3.5 ms where the range
  // allows it, 10 and 10.5 ms for the flasher.
  for (const [name, milliseconds] of [
    [phaseSteps + "ms", phaseSteps],
    [phaseSteps + "500us", phaseSteps + 0.5],
  ]) {
    const seconds = milliseconds / 1000;
    const n = steps(seconds);
    for (const [moment, offset] of [
      ["before", n - 1],
      ["at", n],
    ])
      add(id + "-" + name + "-" + moment, type, settingsFor(seconds), [
        { lastStep: 6 * n + 20, ...at(n, offset) },
      ]);
  }
}

deadlines(
  "pulse-on-release",
  "relay_pulse_on",
  (pulseSeconds) => ({ pulseSeconds }),
  3,
  (n, offset) => ({
    coil: [on(1), off(1 + offset), on(2 * n + 4)],
  }),
);
deadlines(
  "pulse-off-energize",
  "relay_pulse_off",
  (pulseSeconds) => ({ pulseSeconds }),
  3,
  (n, offset) => ({
    coil: [on(1), off(3), on(3 + offset), off(2 * n + 8)],
  }),
);
deadlines(
  "on-delay-release",
  "relay_on_off_delay",
  (onDelaySeconds) => ({ onDelaySeconds, offDelaySeconds: 0.003 }),
  3,
  (n, offset) => ({
    coil: [on(1), off(1 + offset), on(2 * n + 6)],
  }),
);
deadlines(
  "off-delay-energize",
  "relay_on_off_delay",
  (offDelaySeconds) => ({ onDelaySeconds: 0.003, offDelaySeconds }),
  3,
  (n, offset) => ({
    coil: [on(1), off(8), on(8 + offset), off(2 * n + 16)],
  }),
);
deadlines(
  "flasher-on-release",
  "relay_flasher",
  (onSeconds) => ({ onSeconds, offSeconds: 0.01, startWithPulse: 1 }),
  10,
  (n, offset) => ({
    coil: [on(1), off(1 + offset), on(2 * n + 4)],
  }),
);
deadlines(
  "flasher-off-release",
  "relay_flasher",
  (offSeconds) => ({ onSeconds: 0.01, offSeconds, startWithPulse: 0 }),
  10,
  (n, offset) => ({
    coil: [on(1), off(1 + offset), on(2 * n + 4)],
  }),
);
deadlines(
  "star-release",
  "relay_star_delta",
  (starSeconds) => ({ starSeconds, changeoverSeconds: 0.002 }),
  3,
  (n, offset) => ({
    coil: [on(1), off(1 + offset), on(2 * n + 6)],
  }),
);
deadlines(
  "changeover-release",
  "relay_star_delta",
  (changeoverSeconds) => ({ starSeconds: 0.002, changeoverSeconds }),
  3,
  (n, offset) => ({
    coil: [on(1), off(3 + offset), on(2 * n + 8)],
  }),
);
deadlines(
  "control-off-delay-signal",
  "relay_control_off_delay",
  (delaySeconds) => ({ delaySeconds }),
  3,
  (n, offset) => both([on(0)], [on(1), off(3), on(3 + offset), off(2 * n + 8)]),
);
deadlines(
  "control-off-delay-supply",
  "relay_control_off_delay",
  (delaySeconds) => ({ delaySeconds }),
  3,
  (n, offset) =>
    both(
      [on(0), off(3 + offset), on(2 * n + 8)],
      [on(1), off(3), on(2 * n + 10), off(2 * n + 12)],
    ),
);
deadlines(
  "control-pulse-retrigger",
  "relay_control_pulse",
  (pulseSeconds) => ({ pulseSeconds }),
  3,
  (n, offset) =>
    both([on(0)], [on(1), off(2), on(1 + offset), off(2 + offset)]),
);
deadlines(
  "control-pulse-supply",
  "relay_control_pulse",
  (pulseSeconds) => ({ pulseSeconds }),
  3,
  (n, offset) =>
    both(
      [on(0), off(1 + offset), on(2 * n + 6)],
      [on(1), off(2), on(2 * n + 8)],
    ),
);

// Zero delays act on the step of the edge, including step zero.
for (const [id, onDelaySeconds, offDelaySeconds] of [
  ["zero-on", 0, 0.003],
  ["zero-off", 0.003, 0],
  ["zero-both", 0, 0],
])
  for (const [name, first] of [
    ["", 2],
    ["-at-compile", 0],
  ])
    add(
      "on-off-delay-" + id + name,
      "relay_on_off_delay",
      { onDelaySeconds, offDelaySeconds },
      [{ lastStep: 20, coil: [on(first), off(8), on(14)] }],
    );
add("control-off-delay-zero", "relay_control_off_delay", { delaySeconds: 0 }, [
  { lastStep: 12, ...both([on(0)], [on(0), off(3), on(6), off(9)]) },
]);

// The coil is already energized when the run is compiled, and reset repeats
// compile: the second segment of a reset case starts again at step zero.
const starts = [
  ["pulse-on", "relay_pulse_on", { pulseSeconds: 0.003 }],
  ["pulse-off", "relay_pulse_off", { pulseSeconds: 0.003 }],
  [
    "on-off-delay",
    "relay_on_off_delay",
    { onDelaySeconds: 0.003, offDelaySeconds: 0.003 },
  ],
  [
    "flasher",
    "relay_flasher",
    { onSeconds: 0.01, offSeconds: 0.01, startWithPulse: 1 },
  ],
  [
    "star-delta",
    "relay_star_delta",
    { starSeconds: 0.003, changeoverSeconds: 0.002 },
  ],
  ["control-off-delay", "relay_control_off_delay", { delaySeconds: 0.003 }],
  ["control-pulse", "relay_control_pulse", { pulseSeconds: 0.003 }],
];
for (const [id, type, settings] of starts) {
  const energized = {
    lastStep: 30,
    coil: [on(0)],
    ...(controlled(type) ? { b1: [on(0)] } : {}),
  };
  add(id + "-energized-at-compile", type, settings, [energized]);
  // Reset in the middle of a phase. The pulse-off relay needs a release first.
  const busy =
    type === "relay_pulse_off"
      ? { lastStep: 3, coil: [on(0), off(2)] }
      : type === "relay_control_off_delay"
        ? { lastStep: 3, coil: [on(0)], b1: [on(0), off(2)] }
        : { ...energized, lastStep: 1 };
  add(id + "-reset", type, settings, [busy, energized]);
}
add("control-off-delay-supply-only", "relay_control_off_delay", starts[5][2], [
  { lastStep: 10, ...both([on(0)], []) },
]);
add("control-pulse-b1-before-supply", "relay_control_pulse", starts[6][2], [
  { lastStep: 12, ...both([on(4)], [on(0)]) },
]);
add(
  "control-off-delay-b1-before-supply",
  "relay_control_off_delay",
  {
    delaySeconds: 0.003,
  },
  [{ lastStep: 12, ...both([on(4)], [on(0)]) }],
);

// A hundred periods of an asymmetric flasher with a fractional duration.
const long = add(
  "flasher-100-periods",
  "relay_flasher",
  { onSeconds: 0.0105, offSeconds: 0.01, startWithPulse: 1 },
  [{ lastStep: 100 * 21, coil: [on(0)] }],
);
assert.equal(long.changes.output.length, 201);
long.changes.output.forEach(([step, value], index) => {
  assert.equal(step, Math.floor(index / 2) * 21 + (index % 2) * 11);
  assert.equal(value, index % 2 === 0);
});

// The own-contact feedback table of section 2. `period` is the number of steps
// after which the contract says the output repeats; null means EventChatter.
const feedback = [
  ["pulse-on", "relay_pulse_on", { pulseSeconds: 0.003 }, "coil", null],
  ["pulse-off", "relay_pulse_off", { pulseSeconds: 0.003 }, "coil", 0],
  ...[
    [0.003, 0.005],
    [0.003, 0],
    [0, 0.005],
    [0, 0],
  ].map(([onDelaySeconds, offDelaySeconds]) => [
    "on-off-delay-" +
      steps(onDelaySeconds) +
      "-" +
      steps(offDelaySeconds) +
      "ms",
    "relay_on_off_delay",
    { onDelaySeconds, offDelaySeconds },
    "coil",
    onDelaySeconds + offDelaySeconds === 0
      ? null
      : steps(onDelaySeconds) + steps(offDelaySeconds),
  ]),
  ...[1, 0].map((startWithPulse) => [
    "flasher-start-" + startWithPulse,
    "relay_flasher",
    { onSeconds: 0.01, offSeconds: 0.012, startWithPulse },
    "coil",
    startWithPulse === 1 ? null : 12,
  ]),
  [
    "control-off-delay-supply",
    "relay_control_off_delay",
    { delaySeconds: 0.003 },
    "coil",
    null,
  ],
  [
    "control-pulse-supply",
    "relay_control_pulse",
    { pulseSeconds: 0.003 },
    "coil",
    null,
  ],
  [
    "control-off-delay-b1",
    "relay_control_off_delay",
    { delaySeconds: 0.003 },
    "b1",
    3,
  ],
  [
    "control-off-delay-b1-zero",
    "relay_control_off_delay",
    { delaySeconds: 0 },
    "b1",
    null,
  ],
  ["control-pulse-b1", "relay_control_pulse", { pulseSeconds: 0.003 }, "b1", 3],
];
for (const [id, type, settings, input, period] of feedback) {
  const expected = add(
    "feedback-" + id,
    type,
    settings,
    [
      {
        lastStep: 48,
        coil: [on(0)],
        ...(controlled(type) ? { b1: [on(0)] } : {}),
      },
    ],
    input,
  );
  if (period === null) {
    assert.equal(expected.error?.code, "EventChatter", id);
  } else if (period === 0) {
    assert.deepEqual(expected.changes.output, [], id);
  } else {
    // Steps of the closing changes are evenly spaced.
    const closes = expected.changes.output
      .filter(([, value]) => value)
      .map(([step]) => step);
    assert(closes.length > 2, id);
    closes
      .slice(1)
      .forEach((step, index) => assert.equal(step - closes[index], period, id));
  }
}

// One line per step pair keeps the file reviewable.
const json =
  JSON.stringify({ stepSeconds: 0.001, cases }, null, 2).replace(
    /\[\s+(\d+),\s+(true|false|null|\d+)\s+\]/g,
    "[$1, $2]",
  ) + "\n";

const [mode, ...extra] = process.argv.slice(2);
assert(
  extra.length === 0 && ["--write", "--check"].includes(mode),
  "Use --write or --check",
);
if (mode === "--write") {
  mkdirSync(directory, { recursive: true });
  writeFileSync(file, json);
} else {
  assert.equal(
    readFileSync(file, "utf8").replace(/\r\n/g, "\n"),
    json,
    "time-relays.json is out of date",
  );
}
console.log(
  "Verified " + Object.keys(cases).length + " Stage 20 time relay cases.",
);
