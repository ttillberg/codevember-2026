import { boltLeg } from './legs';
import { glance, strideFor } from './motion';
import { shadow } from './stage';
import * as T from 'three';
import {
  group,
  eye,
  fastener,
  throughBolt,
  nut,
  tab,
  wrench,
  screw,
  wire,
  iron,
  tin,
  zinc,
  tau,
} from './parts';

const { sin, cos, PI } = Math;
type Kind = 'captain' | 'dog' | 'punk' | 'rabbit';
const sides = [-1, 1];
export function walker(scene: T.Scene, kind: Kind, x: number, size: number, offset: number) {
  const stride = strideFor(kind);
  const dog = kind === 'dog',
    cap = kind === 'captain',
    rabbit = kind === 'rabbit';
  const root = group(scene, x, 0, dog ? 0.14 : 0);
  root.name = kind;
  root.scale.setScalar(size);
  shadow(root, dog ? 2.45 : 1.88, 1.24, 0.65);
  const hip = dog ? 0.405 : 0.52;
  const body = group(root);
  // The head and hex turn together about the shank, independent of the collar.
  const neck = rabbit ? group(body, 0, 0.79) : null;
  if (neck) {
    const washer = group(body, 0, 0.8);
    washer.rotation.x = -PI / 2;
    nut(washer, 0.23, 0.031, 0.14, iron, 36);
    screw(group(neck, 0, -0.07), 0.134, 0.29, 5);
    const boltHead = group(neck, 0, 0.218);
    boltHead.rotation.x = -PI / 2;
    nut(boltHead, 0.245, 0.122, 0, zinc);
  }
  const skull = neck
    ? group(neck, 0, 0.509, 0.062)
    : group(body, dog ? 0.39 : 0.065, dog ? 0.752 : cap ? 1.26 : 1.17, dog ? 0.119 : 0.065);
  for (const sign of sides) eye(group(skull, sign * 0.258, 0, 0), !cap);
  // Back the eyes with one yoke so the neck stays seated as the head turns.
  nut(group(skull, 0, -0.157, -0.105), 0.124, 0.115, 0, iron);
  const ears: T.Group[] = [];
  const tail = group(body, -0.45, 0.19);
  const torso = group(body);
  if (dog) {
    // The dog's spine is a horizontal bolt. Its top flat carries the neck.
    const spine = group(body, -0.47, 0.15);
    screw(spine, 0.275, 0.714, 10).rotation.z = -PI / 2;
    const hex = group(spine, 0.845);
    hex.rotation.y = PI / 2;
    nut(hex, 0.366, 0.303, 0, zinc);
    screw(group(body, 0.375, 0.447, 0.038), 0.106, 0.188, 3);
    fastener(group(body, -0.46, 0.19, 0.253), 0.064, 0.28);
    screw(tail, 0.07, 0.39, 6);
    nut(group(tail, 0, 0.4), 0.102, 0.1, 0, zinc);
    for (const sign of sides) {
      const ear = group(skull, sign * 0.33, 0.14, -0.07);
      fastener(group(ear, sign * 0.06, 0.024, 0.237), 0.051, 0.26);
      ears.push(ear);
      wire(
        ear,
        [
          [0, 0, 0],
          [0.15 * sign, 0.169, 0],
          [0.34 * sign, 0.035, 0],
          [0.44 * sign, -0.249, 0],
        ],
        0.096,
        tin,
      ).scale.z = 0.38;
    }
    nut(group(skull, 0, -0.17, 0.145), 0.079, 0.088, 0, iron);
  } else {
    torso.rotation.y = cap ? 0.39 : 0.98;
    if (cap) {
      nut(group(torso, 0, 0.405), 0.532, 0.39, 0.244);
      screw(group(body, 0, 0.84), 0.14, 0.31, 5);
      const hat = group(skull, 0, 0.322, -0.025);
      hat.rotation.z = 0.25;
      const brim = group(hat);
      nut(brim, 0.544, 0.047, 0.115, tin, 48);
      brim.rotation.x = -PI / 2;
      screw(group(skull, 0, 0.065, -0.025), 0.103, 0.265, 5);
      fastener(group(hat, 0, 0.052, 0.03), 0.055, 0.12);
      tab(hat, 0.215, 0.44);
      hat.rotation.x = -0.04;
    } else {
      const head = group(torso, 0, 0.063);
      head.rotation.x = -PI / 2;
      nut(head, 0.304, 0.184, 0, zinc);
      screw(group(body, 0, 0.145), 0.211, rabbit ? 0.569 : 0.849, rabbit ? 8 : 12);
      const collar = group(torso, 0, 0.69);
      nut(collar, 0.379, 0.209, 0.198, zinc);
      collar.rotation.x = -PI / 2;
      for (const i of rabbit ? sides : [-2, -1, 0, 1, 2]) {
        const ear = group(skull, i * 0.102, 0.159, -0.084);
        tab(ear, rabbit ? 0.173 : 0.044, rabbit ? 0.751 : 0.38 - 0.034 * Math.abs(i), rabbit);
        ear.rotation.z = -i * (rabbit ? 0.62 : 0.46);
        if (rabbit) ears.push(ear);
      }
    }
  }

  const arms = dog
    ? []
    : sides.map((sign) => {
        // Centre the shoulder on the sloping hex facet. Keep the pivot
        // fixed to the body while the wire swings in the walking plane.
        const arm = group(body, 0, 0.692, sign * 0.353);
        if (cap) {
          arm.scale.set(0.9, 0.9, 1);
          const normal = new T.Vector3(-sign * Math.cos(PI / 6), 0.5, 0);
          const pin = group(torso);
          pin.position.copy(normal).multiplyScalar(0.532 * Math.cos(PI / 6));
          pin.position.y += 0.405;
          pin.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), normal);
          fastener(pin, 0.087, 0.15);
          arm.position.copy(pin.position).addScaledVector(normal, 0.035).applyQuaternion(torso.quaternion);
        } else {
          const pin = group(arm, 0, 0, sign * 0.056);
          if (sign < 0) pin.rotation.y = PI;
          fastener(pin, 0.087, 0.19);
        }
        wire(
          arm,
          [
            [0, 0, 0],
            [cap ? -sign * 0.046 : 0, -0.12, sign * (cap ? 0.19 : 0.045)],
            [0.065, -0.35, sign * (cap ? 0.28 : 0.11)],
            [0.195, -0.49, sign * (cap ? 0.31 : 0.149)],
          ],
          0.052,
        );
        const hand = group(arm, 0.247, -0.568, sign * (cap ? 0.31 : 0.15));
        hand.rotation.z = 3.78;
        if (sign === 1) wrench(hand);
        else nut(hand, 0.119, 0.076, 0.056, tin, 32);
        return arm;
      });
  const footRadius = dog ? 0.119 : 0.198;
  const legs = (dog ? [-0.318, 0.39] : [0]).flatMap((dx) => {
    const mount = group(body, dx, dog ? 0.026 : 0.064);
    mount.rotation.y = dog && dx > 0 ? -0.09 : -0.24;
    const span = dog ? (dx > 0 ? 0.342 : 0.253) : 0.302;
    throughBolt(mount, span, dog ? 0.057 : 0.077);
    return sides.map((sign) => {
      const z = sign * (dog ? (dx > 0 ? 0.233 : 0.155) : 0.187);
      const leg = boltLeg(root, kind, z, footRadius, dog ? 0.105 : 0.147);
      const contact = shadow(root, dog ? 0.52 : 0.83, dog ? 0.48 : 0.73, 0.9);
      return { leg, z, dx, sign, contact, mount };
    });
  });
  const axis = new T.Vector3();
  const joints = neck ? [neck, ...arms].map((part) => ({ part, turn: 0 })) : [];
  const move = (distance: number, time: number, stop: number, cameraX: number, lean: number) => {
    const phase = distance / stride + (offset < 0.5 ? 0 : 0.5),
      a = phase * tau,
      walk = 1 - stop;
    const bob = (1 - cos(a * 2)) * (rabbit ? 0.051 : dog ? 0.019 : 0.031) * walk;
    body.position.y = hip + bob + 0.006 * sin(time * 3 + offset * 9);
    body.rotation.z = lean - 0.048 + cos(a) * 0.045 * walk;
    if (dog) skull.position.x = 0.39 - 0.071 * stop;
    skull.rotation.order = 'YXZ';
    const yaw = T.MathUtils.lerp(
      0.6 + (0.088 * sin(a) + glance(time, offset)) * walk,
      Math.atan2(cameraX - root.position.x, 10),
      stop,
    );
    if (neck) neck.rotation.y = yaw + joints[0].turn;
    else skull.rotation.y = yaw;
    skull.rotation.x = 0.008 + (0.055 * sin(2 * a - 0.4) + 0.22 * glance(time - 0.1, offset)) * walk;
    skull.rotation.z = sin(a + 0.35) * 0.093 * walk + stop * (dog ? 0.235 : cap ? -0.13 : 0.16);
    tail.rotation.z = 0.85 + 0.39 * sin(time * 13);
    ears.forEach(
      (ear, i) =>
        (ear.rotation.z = sides[i] * ((dog ? 0.06 : -0.62) + 0.105 * sin(2 * a + i) * walk + 0.11 * stop)),
    );
    arms.forEach((arm, i) => {
      const turn = joints[i + 1]?.turn ?? 0;
      arm.rotation.y = sides[i] * 0.22 * glance(time - 0.18, offset) * walk;
      const swing = -sides[i] * (cap ? 0.53 : 0.81) * cos(a) * walk;
      // A posed arm settles into the quarter turn instead of swinging past it.
      arm.rotation.z =
        kind === 'punk' && i === 1
          ? 1.44 + 0.18 * sin(time * 5)
          : -0.38 + stop * sides[i] * 0.48 + turn + swing * (1 - Math.abs(turn) / (PI / 2));
    });
    for (const { leg, z, dx, sign, contact, mount } of legs) {
      // The planted half travels back at exactly the speed of the concrete.
      const t = (phase + (sign < 0 ? 0.5 : 0) + (dx > 0 ? 0.5 : 0)) % 1;
      const u = Math.max(0, 2 * t - 1);
      const reach =
        (((0.25 - t + u * u * (3 - 2 * u)) * stride) / size) * walk + sign * stop * (dog ? 0.053 : 0.145);
      const lift = sin(PI * u) ** 2 * (dog ? 0.115 : rabbit ? 0.228 : 0.174) * walk;
      contact.position.x = dx + reach;
      contact.position.z = z;
      contact.material.uniforms.strength.value = 0.88 * Math.exp(-lift * 14);
      axis
        .set(z * Math.tan(mount.rotation.y), 0, 0)
        .add(mount.position)
        .applyQuaternion(body.quaternion)
        .add(body.position);
      leg.pose(dx + reach, lift, axis);
    }
    return phase;
  };
  return { move, joints, root, width: 1 };
}
