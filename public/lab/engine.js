// A made-up inline four-cylinder engine, built from simple shapes and drawn as a cyan hologram:
// glowing edges over faint, rim-lit faces. One unit is about 5 cm.
import * as THREE from "./vendor/three/three.module.js";
import { LineMaterial } from "./vendor/three/LineMaterial.js";
import { LineSegments2 } from "./vendor/three/LineSegments2.js";
import { LineSegmentsGeometry } from "./vendor/three/LineSegmentsGeometry.js";
import { GLOW } from "./config.js";

const CYAN = 0x5ce1ff;
const CYLINDERS = [-1.5, -0.5, 0.5, 1.5];
/** Crank throws: the outer pistons go up while the inner ones go down. */
const THROW = [0, Math.PI, Math.PI, 0];
/** Where each cylinder is in the 720° cycle, for the firing order 1-3-4-2. */
const CYCLE = [0, 540, 180, 360].map((degrees) => (degrees * Math.PI) / 180);
const CRANK_Y = -1.2;
const CRANK_RADIUS = 0.38;
const ROD_LENGTH = 1.25;
const BORE = 0.42;
const VALVE_LIFT = 0.12;
const IDLE_SPEED = 2.2; // radians of crank per second

/**
 * Dims the back of the engine. Shared by every material, and set each frame by depthFade().
 * Distances are along the view: the engine's centre, and how far it reaches from there.
 */
const DEPTH = {
  labCenterZ: { value: -1 },
  labRadius: { value: 1 },
  labBackDim: { value: GLOW.backDim },
};
const DEPTH_GLSL = /* glsl */ `
  uniform float labCenterZ;
  uniform float labRadius;
  uniform float labBackDim;
  varying float vLabDepth;
  float labFade() {
    // 0 at the back of the engine, 1 at its front. View space looks down -z.
    float front = clamp((vLabDepth - labCenterZ) / (2.0 * labRadius) + 0.5, 0.0, 1.0);
    return mix(labBackDim, 1.0, front);
  }`;

/**
 * Overlapping lines would add up to white where the engine is dense. With the max blend the
 * brightest one wins instead. Colours are premultiplied, which max needs over a see-through canvas.
 */
const NO_BUILDUP = {
  transparent: true,
  premultipliedAlpha: true,
  blending: THREE.CustomBlending,
  blendEquation: THREE.MaxEquation,
  depthTest: false,
  depthWrite: false,
};

// A sharp core and a soft halo around it.
const LINE_PASSES = [GLOW.core, GLOW.halo].map(({ width, opacity }) => {
  const material = new LineMaterial({ color: CYAN, linewidth: width, opacity, ...NO_BUILDUP });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, DEPTH);
    shader.vertexShader = `varying float vLabDepth;\n${shader.vertexShader}`.replace(
      "vec4 end = modelViewMatrix * vec4( instanceEnd, 1.0 );",
      "vec4 end = modelViewMatrix * vec4( instanceEnd, 1.0 );\nvLabDepth = position.y < 0.5 ? start.z : end.z;",
    );
    shader.fragmentShader = `${DEPTH_GLSL}\n${shader.fragmentShader}`.replace(
      "gl_FragColor = vec4( diffuseColor.rgb, alpha );",
      "gl_FragColor = vec4( diffuseColor.rgb, alpha * labFade() );",
    );
  };
  return material;
});

/** Faint where a surface faces you, brighter at its outline, like light caught in glass. */
const FACES = new THREE.ShaderMaterial({
  uniforms: { color: { value: new THREE.Color(CYAN) }, opacity: { value: GLOW.faces }, ...DEPTH },
  vertexShader: /* glsl */ `
    varying vec3 vNormal;
    varying vec3 vView;
    varying float vLabDepth;
    void main() {
      vec4 position = modelViewMatrix * vec4(position, 1.0);
      vView = -position.xyz;
      vLabDepth = position.z;
      vNormal = normalMatrix * normal;
      gl_Position = projectionMatrix * position;
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    uniform float opacity;
    varying vec3 vNormal;
    varying vec3 vView;
    ${DEPTH_GLSL}
    void main() {
      float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
      gl_FragColor = vec4(color, opacity * (0.25 + 0.75 * rim * rim) * labFade());
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a;
    }`,
  ...NO_BUILDUP,
  side: THREE.DoubleSide,
});

/** Where the engine is along the view, and how far it reaches, so its back can be dimmed. */
export function depthFade(centerZ, radius) {
  DEPTH.labCenterZ.value = centerZ;
  DEPTH.labRadius.value = Math.max(radius, 1e-3);
}

/** Fat lines are sized in screen pixels, so they need to know the screen. */
export function setLineResolution(width, height) {
  for (const material of LINE_PASSES) material.resolution.set(width, height);
}

// ---------- Shapes ----------

const box = (width, height, depth, x = 0, y = 0, z = 0) =>
  new THREE.BoxGeometry(width, height, depth).translate(x, y, z);

/** A cylinder lying along the x axis, like everything that turns with the crank. */
const shaft = (radius, length, x = 0, y = 0, z = 0, segments = 28) =>
  new THREE.CylinderGeometry(radius, radius, length, segments).rotateZ(Math.PI / 2).translate(x, y, z);

/** A standing cylinder. */
const post = (radius, height, x = 0, y = 0, z = 0, segments = 24) =>
  new THREE.CylinderGeometry(radius, radius, height, segments).translate(x, y, z);

/** Line segments of a circle around the y axis, or the x axis with `alongX`. */
function circle(radius, { x = 0, y = 0, z = 0, alongX = false, segments = 32 } = {}) {
  const points = [];
  for (let i = 0; i < segments; i++) {
    for (const j of [i, i + 1]) {
      const angle = (j / segments) * Math.PI * 2;
      const [a, b] = [Math.cos(angle) * radius, Math.sin(angle) * radius];
      points.push(...(alongX ? [x, y + a, z + b] : [x + a, y, z + b]));
    }
  }
  return points;
}

/**
 * One piece of the engine: faint faces plus glowing edges, in a group that can move.
 * @param {THREE.BufferGeometry[]} shapes
 * @param {number[]} extraLines more line segments, as x, y, z of both ends
 */
function piece(shapes, extraLines = []) {
  const group = new THREE.Group();
  const lines = [...extraLines];
  for (const shape of shapes) {
    group.add(new THREE.Mesh(shape, FACES));
    // Only creases sharper than 25° become edges, so cylinders show their rims and not every facet.
    lines.push(...new THREE.EdgesGeometry(shape, 25).attributes.position.array);
  }
  const geometry = new LineSegmentsGeometry().setPositions(lines);
  for (const material of LINE_PASSES) group.add(new LineSegments2(geometry, material));
  return group;
}

// ---------- The engine ----------

export function createEngine() {
  const root = new THREE.Group();
  /** @type {{name: string, group: THREE.Group, home: THREE.Vector3, apart: THREE.Vector3, label: THREE.Vector3}[]} */
  const parts = [];

  function addPart(name, group, apart, label) {
    root.add(group);
    parts.push({
      name,
      group,
      home: group.position.clone(),
      apart: new THREE.Vector3(...apart),
      label: new THREE.Vector3(...label),
    });
    return group;
  }

  // The block, with its four bores and cooling ribs.
  const bores = CYLINDERS.flatMap((x) => [...circle(BORE, { x, y: 0.9 }), ...circle(BORE, { x, y: -0.35 })]);
  const ribs = [-0.3, 0.3].flatMap((y) => [-2.1, y, 0.76, 2.1, y, 0.76, -2.1, y, -0.76, 2.1, y, -0.76]);
  addPart("Engine block", piece([box(4.2, 2.1, 1.5, 0, -0.15, 0)], [...bores, ...ribs]), [0, 0, 0], [2.1, -0.2, 0.75]);

  // The head on top, with its cam cover.
  addPart(
    "Cylinder head",
    piece(
      [box(4.2, 0.6, 1.45, 0, 1.25, 0), box(3.9, 0.3, 1, 0, 1.7, 0)],
      CYLINDERS.flatMap((x) => circle(0.16, { x, y: 1.85 })),
    ),
    [0, 1.6, 0],
    [2.1, 1.6, 0.6],
  );

  // Two valves per cylinder, which open in turn.
  const valves = new THREE.Group();
  const valveStems = [];
  CYLINDERS.forEach((x, cylinder) => {
    for (const side of [-1, 1]) {
      const valve = piece(
        [post(0.035, 0.8, 0, 0.42, 0, 8), post(0.14, 0.04, 0, 0, 0, 20)],
        circle(0.07, { y: 0.7, segments: 12 }),
      );
      valve.position.set(x + side * 0.17, 0.95, 0);
      valves.add(valve);
      // Intake opens in the first stroke of the cycle, exhaust in the last.
      valveStems.push({ valve, cylinder, intake: side < 0 });
    }
  });
  addPart("Valves", valves, [0, 2.9, 0], [1.9, 1.6, 0]);

  // Pistons, with their rings.
  const pistons = new THREE.Group();
  const pistonParts = CYLINDERS.map((x) => {
    const rings = [0.28, 0.2, 0.12].flatMap((y) => circle(0.385, { y, segments: 28 }));
    const piston = piece([post(0.38, 0.55, 0, 0.125, 0, 28), shaft(0.07, 0.6)], rings);
    piston.position.x = x;
    pistons.add(piston);
    return piston;
  });
  addPart("Pistons", pistons, [0, 1.15, 0], [1.9, 0.6, 0]);

  // Connecting rods, from the crank to the pistons. Their angles change all the time.
  const rods = new THREE.Group();
  const rodParts = CYLINDERS.map((x) => {
    const rod = piece([
      shaft(0.21, 0.18, 0, 0, 0, 20),
      box(0.1, ROD_LENGTH - 0.35, 0.16, 0, ROD_LENGTH / 2, 0),
      shaft(0.12, 0.16, 0, ROD_LENGTH, 0, 16),
    ]);
    rod.position.x = x;
    rods.add(rod);
    return rod;
  });
  addPart("Connecting rods", rods, [0, -0.2, 1.5], [1.9, -0.6, 0]);

  // The crankshaft: main journals between the cylinders, pins on webs, a pulley at the front.
  const crankShapes = [-2, -1, 0, 1, 2].map((x) => shaft(0.2, 0.3, x));
  CYLINDERS.forEach((x, i) => {
    const up = Math.cos(THROW[i]);
    crankShapes.push(shaft(0.17, 0.32, x, up * CRANK_RADIUS));
    for (const side of [-1, 1]) {
      crankShapes.push(box(0.12, CRANK_RADIUS + 0.45, 0.5, x + side * 0.22, (up * CRANK_RADIUS) / 2, 0));
    }
  });
  crankShapes.push(shaft(0.3, 0.2, 2.35), shaft(0.12, 0.5, 2.1));
  const crank = piece(crankShapes);
  crank.position.y = CRANK_Y;
  addPart("Crankshaft", crank, [0, -1.4, 0.4], [2.4, 0, 0]);

  // Oil pan.
  addPart("Oil pan", piece([box(4, 0.75, 1.4, 0, -1.6, 0)]), [0, -2.6, 0], [2, -1.7, 0.7]);

  // The flywheel, with spokes and teeth, turning with the crank.
  const teeth = [];
  for (let i = 0; i < 60; i++) {
    const angle = (i / 60) * Math.PI * 2;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    teeth.push(0, c * 1.05, s * 1.05, 0, c * 1.15, s * 1.15);
  }
  const spokes = [];
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    spokes.push(
      0.09,
      Math.cos(angle) * 0.3,
      Math.sin(angle) * 0.3,
      0.09,
      Math.cos(angle) * 0.85,
      Math.sin(angle) * 0.85,
    );
  }
  const flywheel = piece(
    [shaft(1.05, 0.16, 0, 0, 0, 48), shaft(0.3, 0.3, 0, 0, 0, 20)],
    [...teeth, ...spokes, ...circle(0.85, { x: 0.09, alongX: true, segments: 40 })],
  );
  flywheel.position.set(-2.4, CRANK_Y, 0);
  addPart("Flywheel", flywheel, [-1.2, 0, 0], [0, 1.1, 0]);

  let angle = 0;
  let apart = 0;

  return {
    root,

    /** The labelled parts. Each label sits at `label`, in the part's own space. */
    parts,

    /**
     * @param {number} seconds since the last frame
     * @param {number} explode 0 put together, 1 fully apart
     */
    update(seconds, explode) {
      angle += seconds * IDLE_SPEED;
      apart = explode;
      crank.rotation.x = angle;
      flywheel.rotation.x = angle;

      CYLINDERS.forEach((_, i) => {
        const turn = angle + THROW[i];
        const pinY = CRANK_RADIUS * Math.cos(turn);
        const pinZ = CRANK_RADIUS * Math.sin(turn);
        // The piston pin stays on the cylinder's axis, one rod length from the crank pin.
        const pistonY = CRANK_Y + pinY + Math.sqrt(ROD_LENGTH ** 2 - pinZ ** 2);
        pistonParts[i].position.y = pistonY;
        rodParts[i].position.set(rodParts[i].position.x, CRANK_Y + pinY, pinZ);
        rodParts[i].rotation.x = Math.atan2(-pinZ, pistonY - (CRANK_Y + pinY));
      });

      for (const { valve, cylinder, intake } of valveStems) {
        // The cam turns at half the crank's speed: one opening per two turns.
        const cycle = (((angle + CYCLE[cylinder]) % (Math.PI * 4)) + Math.PI * 4) % (Math.PI * 4);
        const [from, to] = intake ? [0, Math.PI] : [Math.PI * 3, Math.PI * 4];
        const open = cycle > from && cycle < to ? Math.sin(((cycle - from) / (to - from)) * Math.PI) : 0;
        valve.position.y = 0.95 - open * VALVE_LIFT;
      }

      // Pieces start and stop gently.
      for (const part of parts) {
        part.group.position.copy(part.home).addScaledVector(part.apart, smooth(apart));
      }
    },
  };
}

const smooth = (t) => t * t * (3 - 2 * t);

/**
 * The engine's size, put together, in its parent's units: its centre, how far it reaches from
 * the vertical axis through that centre, and from the centre up or down.
 * Call before placing it in the scene, so it's measured in its own space.
 */
export function measure(engine) {
  engine.update(0, 0);
  const box = new THREE.Box3().setFromObject(engine.root);
  const center = box.getCenter(new THREE.Vector3());
  const [min, max] = [box.min.clone().sub(center), box.max.clone().sub(center)];
  return {
    center,
    radius: Math.max(...[min.x, max.x].flatMap((x) => [min.z, max.z].map((z) => Math.hypot(x, z)))),
    halfHeight: Math.max(-min.y, max.y),
    halfWidth: Math.max(-min.x, max.x),
    halfDepth: Math.max(-min.z, max.z),
  };
}
