import { expect, it } from 'vitest';
import { Vector2 } from 'three';
import { paperMoon } from '../src/towerMoon';

it.each([false, true])('keeps shadows aligned with the shafts after resizing (night=%s)', night => {
  const sky = paperMoon(.6);
  sky.setNight(night);
  for (const aspect of [.58, 1, 1.75, 2.4]) {
    const light = sky.update(80, aspect, 45);
    expect(light.length()).toBeCloseTo(1);
    const local = light.clone().applyQuaternion(sky.moon.quaternion.clone().invert());
    expect(local.z).toBeCloseTo(night ? -.3714 : .4886, 3);
    const shadow = new Vector2(-local.x, -local.y).normalize();
    expect(shadow.dot(sky.moon.material.uniforms.beamAxis.value)).toBeCloseTo(1);
    expect(shadow.x).toBeLessThan(0);
    expect(shadow.y).toBeLessThan(0);
  }
});
