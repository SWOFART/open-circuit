import type { StableId } from "../generated/StableId";

/**
 * How long a pressed push button stays pressed at least, in steps of the model (1 step is 1 ms).
 * A person presses a button for 100 ms or more. The model can run slower than the clock (a motor
 * on a modest machine), and then a click of 150 ms on the clock is only a few tens of model
 * milliseconds, too short for a coil to let go after Stop: the seal-in contact restores the
 * coil's current and the circuit never breaks. The release is therefore held back until the
 * model has been pressed for this long (issue 409).
 */
export const MIN_PRESS_STEPS = 100;

/** The longest the interface waits for the model to reach that time before it releases anyway. */
export const MAX_PRESS_HOLD_MILLISECONDS = 3000;

/**
 * The presses of the buttons of one run, and the releases that wait for the model. Pure state:
 * the caller reads the step of the frame on screen and sends the releases this returns.
 */
export class PressHold {
  private readonly pressedAt = new Map<StableId, number>();
  private readonly waiting = new Set<StableId>();

  /** A button was pressed at this step. A press during a waiting release keeps it held. */
  press(id: StableId, step: number): void {
    this.waiting.delete(id);
    if (!this.pressedAt.has(id)) {
      this.pressedAt.set(id, step);
    }
  }

  /** True when the release can be sent now, false when it waits for the model. */
  release(id: StableId, step: number): boolean {
    const at = this.pressedAt.get(id);
    if (at === undefined || step - at >= MIN_PRESS_STEPS) {
      this.pressedAt.delete(id);
      this.waiting.delete(id);
      return true;
    }
    this.waiting.add(id);
    return false;
  }

  /** The waiting releases the model has now reached; they are no longer waiting. */
  due(step: number): StableId[] {
    const ready = [...this.waiting].filter((id) => {
      const at = this.pressedAt.get(id);
      return at === undefined || step - at >= MIN_PRESS_STEPS;
    });
    for (const id of ready) {
      this.pressedAt.delete(id);
      this.waiting.delete(id);
    }
    return ready;
  }

  /** Every waiting release, whatever the step (the wait ran out). */
  flush(): StableId[] {
    const all = [...this.waiting];
    for (const id of all) {
      this.pressedAt.delete(id);
    }
    this.waiting.clear();
    return all;
  }

  hasWaiting(): boolean {
    return this.waiting.size > 0;
  }

  /** A new run starts every button released. */
  clear(): void {
    this.pressedAt.clear();
    this.waiting.clear();
  }
}

/**
 * The buttons this interface has pressed and not yet released, with the hold of their releases.
 * A release is always sent for one of them, even if the snapshot on screen no longer has the
 * device's state. `send` sends a release to the Engine.
 */
export class ButtonPresses {
  private readonly pressed = new Set<StableId>();
  private readonly hold = new PressHold();

  /** True while this interface holds the button (its release has not been sent). */
  has(id: StableId): boolean {
    return this.pressed.has(id);
  }

  press(id: StableId, step: number): void {
    this.pressed.add(id);
    this.hold.press(id, step);
  }

  /** Sends the release now, or keeps it until the model has been pressed long enough. */
  release(id: StableId, step: number, send: (id: StableId) => void): void {
    if (this.hold.release(id, step)) {
      this.pressed.delete(id);
      send(id);
    }
  }

  /** Called with the step of each new frame: sends the releases that have waited enough. */
  onStep(step: number, send: (id: StableId) => void): void {
    for (const id of this.hold.due(step)) {
      this.pressed.delete(id);
      send(id);
    }
  }

  /** Sends every waiting release (the wait ran out). */
  flush(send: (id: StableId) => void): void {
    for (const id of this.hold.flush()) {
      this.pressed.delete(id);
      send(id);
    }
  }

  hasWaiting(): boolean {
    return this.hold.hasWaiting();
  }

  /** A new run starts every button released. */
  clear(): void {
    this.pressed.clear();
    this.hold.clear();
  }
}
