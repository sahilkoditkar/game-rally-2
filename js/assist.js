// Auto accelerate: holds the throttle and eases off before tight corners.
// It only changes the inputs, exactly as a driver would. The physics never
// knows it is there.

import { safeSpeed } from './car.js';
import { clamp01, lerp } from './util.js';

export function autoAccelerate(car, input) {
  if (input.brake > 0.05) {
    input.throttle = 0;
    return input;
  }
  // Steady rather than quick: with only the steering to think about, a clean
  // run should be within anyone's reach. Beating gold takes your own right foot.
  const wide = Math.max(0, Math.abs(car.ground.lat) - car.ground.hw + 1);
  const slippery = Math.max(0, (car.track.slide ?? 1) - 1.15) * 0.25; // snow needs more room
  const limit = safeSpeed(car, 0.88 - slippery - Math.min(0.3, wide * 0.08), 0.35);
  const over = car.speed - limit;
  // Never a full lift: that would start a slide the driver did not ask for.
  input.throttle = car.speed < 7 ? 1 : lerp(1, 0.2, clamp01((over + 1.5) / 2));
  if (over > 0.8 && car.speed > 7) input.brake = clamp01((over - 0.8) * 0.3);
  return input;
}
