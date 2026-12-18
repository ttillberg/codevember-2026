import * as THREE from 'three';

type Point = [number, number, number];

// Separate vertices along the creases give each fold its own flat normal.
function foldedPaper(faces: Point[][]) {
  const vertices: number[] = [];
  for (const face of faces) {
    for (let i = 2; i < face.length; i++) vertices.push(...face[0], ...face[i - 1], ...face[i]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function boatHull() {
  const faces: Point[][] = [];
  const bow: Point = [.98, .36, 0], stern: Point = [-.98, .36, 0];
  const peak: Point = [0, .72, 0];
  for (const s of [-1, 1]) {
    const a: Point = [-.59, -.035, s*.12], b: Point = [.59, -.035, s*.12];
    const rim: Point = [0, .21, s*.37];
    faces.push([stern, a, rim], [a, b, rim], [rim, b, bow]);
    if (s > 0) faces.push([bow, b, [.59, -.035, -s*.12]], [stern, a, [-.59, -.035, -s*.12]]);
    const crease: Point = [0, .09, s*.29];
    faces.push([[-.55, .08, 0], crease, peak], [peak, crease, [.55, .08, 0]]);
  }
  return foldedPaper(faces);
}

function glider() {
  const faces: Point[][] = [];
  const nose: Point = [1.32, 0, 0];
  for (const s of [-1, 1]) {
    const spine: Point = [-.77, .04, s*.105], tip: Point = [-1.04, .2, s*.89];
    faces.push([nose, spine, [-.74, -.33, 0]], [nose, tip, spine],
      [tip, [-1.08, .31, s*.91], nose]);
  }
  return foldedPaper(faces);
}

export function paperCraft(tower: THREE.Group, halfRadius: boolean, cameraYaw: number, spin: number) {
  const paper = new THREE.MeshStandardMaterial({ color: 0xfffdfa, side: THREE.DoubleSide });
  const hull = boatHull();
  const boats = [new THREE.Mesh(hull, paper), new THREE.Mesh(hull, paper)];
  boats[0].scale.setScalar(.78);
  boats[1].scale.setScalar(.61);
  // Paint the windows directly on the two faces below the wing folds.
  const cabin = paper.clone();
  const cabinLight = { value: 0 };
  cabin.onBeforeCompile = shader => {
    shader.uniforms.cabinLight = cabinLight;
    shader.vertexShader = 'varying vec2 cabinXY;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n cabinXY = position.xy;');
    shader.fragmentShader = 'varying vec2 cabinXY; uniform float cabinLight;\n' +
      shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (cabinLight > 0. && cabinXY.y < 0.) {
          // Follow the taper of the paper toward the nose.
          float x = clamp(floor(cabinXY.x / .24 + .5), -2., 2.) * .24;
          vec2 offset = cabinXY - vec2(x, -.10 + .062 * x);
          float r = length(offset / vec2(.052, .065));
          float aa = clamp(.5 * fwidth(r), .01, .95);
          float pane = 1. - smoothstep(1. - aa, 1. + aa, r);
          float glow = .18 * exp(-.72 * r * r);
          totalEmissiveRadiance += vec3(1.3, .64, .19) * (pane + glow) * cabinLight;
        }`);
  };
  const plane = new THREE.Mesh(glider(), cabin);
  const flight = new THREE.Group();
  flight.add(plane);
  tower.add(...boats, flight);
  let currentPass = -1;
  const radius = halfRadius ? 10.8 : 19.5;

  const throws = new Set<{ frame: THREE.Group; sheet: THREE.Mesh; path: THREE.CubicBezierCurve3; age: number; duration: number }>();
  const tangent = new THREE.Vector3();
  function launch(view: THREE.PerspectiveCamera, x: number, y: number, distance: number) {
    // Capture the click ray once. The path then stays in town coordinates.
    const frame = new THREE.Group();
    view.updateWorldMatrix(true, false);
    tower.updateWorldMatrix(true, false);
    frame.matrixAutoUpdate = false;
    frame.matrix.copy(tower.matrixWorld).invert().multiply(view.matrixWorld);
    const sheet = plane.clone();
    frame.add(sheet);
    tower.add(frame);
    const k = Math.tan(THREE.MathUtils.degToRad(view.fov / 2)) / view.zoom;
    const point = (u: number, v: number, depth: number) =>
      new THREE.Vector3(u * k * view.aspect, v * k, -1).multiplyScalar(depth);
    const side = x > 0 ? -1 : 1;
    const start = Math.min(20, distance * .36);
    const reach = distance * .56;
    sheet.scale.setScalar(Math.min(1, start / 26));
    const crest = Math.min(.95, y + .95);
    const path = new THREE.CubicBezierCurve3(
      point(x, y, start),
      point(x + side * .24, crest, start * 1.24),
      point(side * .48, crest + .12, reach),
      point(side * 1.65, crest - .46, reach * .91),
    );
    throws.add({ frame, sheet, path, age: 0, duration: 2.4 + Math.abs(x) * 1.2 });
    advanceThrows(0);
    frame.updateWorldMatrix(false, true);
  }
  function advanceThrows(dt: number) {
    for (const item of throws) {
      const { frame, sheet, path, duration } = item;
      item.age += dt;
      const t = item.age / duration;
      if (t >= 1) {
        frame.removeFromParent();
        throws.delete(item);
        continue;
      }
      path.getPoint(t, sheet.position);
      path.getTangent(t, tangent);
      const bank = Math.sign(tangent.x) * .52 * Math.sin(t * Math.PI);
      sheet.rotation.set(bank, Math.atan2(-tangent.z, tangent.x), Math.asin(tangent.y), 'YZX');
    }
  }

  function update(time: number, water: boolean, heightAt: (radius: number) => number, centerY: number,
    halfHeight: number, aspect: number, dusk: number) {
    // Cloned planes share this material even between scheduled flybys.
    cabinLight.value = THREE.MathUtils.smoothstep(dusk, .3, .9);
    boats.forEach((boat, i) => {
      boat.visible = water;
      if (!water) return;
      const r = (halfRadius ? 11 : 20) + i * 1.8;
      const angle = i ? 1.47 - time * .033 : -.94 + time * .024;
      const swell = time * 1.65 + i * 2;
      boat.position.set(r * Math.sin(angle), heightAt(r) + .018 * Math.sin(swell), r * Math.cos(angle));
      boat.rotation.set(.07 * Math.cos(swell), angle, .035 * Math.sin(swell * .73), 'YXZ');
    });

    const elapsed = time - 18;
    const pass = Math.floor(elapsed / 42);
    const age = elapsed - pass * 42;
    const duration = [13, 8, 11, 14, 9][pass % 5] ?? 13;
    flight.visible = elapsed >= 0 && age < duration;
    if (!flight.visible) return;
    if (pass !== currentPass) {
      // Choose the route once in tower space. Dragging still turns the plane
      // along with the town, and the automatic turn is predictable at exit.
      flight.rotation.y = cameraYaw - tower.rotation.y + spin * (duration * .8 - age);
      currentPass = pass;
    }
    const direction = pass % 2 ? -1 : 1;
    const t = age / duration;
    const arc = 2 * Math.PI + .96;
    const turn = Math.min(t / .8, 1);
    const angle = arc * turn - .96;
    // Leave the circle along its tangent. Maintain speed across the join,
    // then accelerate into open sky on wide views.
    const exit = Math.max(0, (t - .8) / .2);
    const run = radius * arc * .25;
    const extra = Math.max(0, halfHeight * aspect * 1.3 + 4 - run);
    const x = radius * Math.sin(angle) + run * exit + extra * exit * exit;
    const z = radius * Math.cos(angle);
    const drop = halfHeight + 3;
    const y = centerY + 2.4 + drop * (1 - t) ** 2 + 1.3 * t;
    plane.position.set(direction * x, y, z);
    // Point the nose down the tangent and roll out of the bank on exit.
    const speed = radius * arc / .8 + 10 * extra * exit;
    const pitch = Math.atan2(1.3 - 2 * drop * (1 - t), speed);
    const bank = (.48 + .13 * Math.sin(angle * 2)) * (1 - THREE.MathUtils.smoothstep(t, .71, .86));
    plane.rotation.set(-direction * bank, Math.atan2(Math.sin(angle), direction * Math.cos(angle)), pitch, 'YZX');
  }
  return { launch, advanceThrows, update };
}
