import { expect, it } from "vitest";
import { timedContactMark } from "./timedContact";

it("marks a contact only when a time relay drives it", () => {
  expect(timedContactMark("driven_contact_no", undefined)).toEqual([]);
  expect(timedContactMark("driven_contact_no", "control_coil")).toEqual([]);
  expect(timedContactMark("resistor", "relay_on_delay")).toEqual([]);
});

it("tells the delay directions and the other functions apart", () => {
  const drivers = [
    "relay_on_delay",
    "relay_off_delay",
    "relay_on_off_delay",
    "relay_pulse_on",
    "relay_pulse_off",
    "relay_flasher",
  ] as const;
  const marks = drivers.map((driver) =>
    JSON.stringify(timedContactMark("driven_contact_no", driver)),
  );
  expect(new Set(marks).size).toBe(drivers.length);
  // The wiping barbs point to opposite sides, and a flasher contact is a plain one.
  expect(timedContactMark("driven_contact_no", "relay_flasher")).toEqual([]);
  expect(timedContactMark("driven_contact_nc", "relay_pulse_on")).toEqual([]);
  // A break contact moves the other way, so its arc turns round.
  expect(timedContactMark("driven_contact_nc", "relay_on_delay")).toEqual(
    timedContactMark("driven_contact_no", "relay_off_delay"),
  );
});
