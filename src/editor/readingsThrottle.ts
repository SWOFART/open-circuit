import type { StableId } from "../generated/StableId";

/** How often a changing meter reading is redrawn. */
export const READINGS_INTERVAL_MS = 250;

type Readings = ReadonlyMap<StableId, string>;

/**
 * Passes meter readings on at most once per interval, so a value can be read and a fast signal
 * does not rebuild the drawing every frame. An empty map, sent when the readings are gone,
 * passes at once: an old value must not stay on screen.
 */
export class ReadingsThrottle {
  private pending: Readings = new Map();
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** `apply` draws the readings and says whether anything changed. */
  constructor(private readonly apply: (readings: Readings) => boolean) {}

  push(readings: Readings): void {
    this.pending = readings;

    if (readings.size === 0) {
      this.dispose();
      this.apply(readings);
    } else if (this.timer === null) {
      this.run();
    }
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Applies what is pending; a change opens the next interval. */
  private run(): void {
    this.timer = null;
    if (this.apply(this.pending)) {
      this.timer = setTimeout(() => this.run(), READINGS_INTERVAL_MS);
    }
  }
}
