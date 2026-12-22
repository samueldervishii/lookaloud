// The 3D side of Lab: renders the engine over the camera, takes rotate, zoom and explode
// commands, and turns the view with the phone so the hologram stays put in the room.
import * as THREE from "./vendor/three/three.module.js";
import { visibleFov } from "./cover.js";
import { createEngine, depthFade, measure, setLineResolution } from "./engine.js";
import { createView, fitView } from "./view.js";

/** What the long side of the iPhone's main camera video spans, roughly, at 1x. */
const CAMERA_LONG_SIDE_DEGREES = 70;
/** In metres: the engine floats half a metre in front of the phone. */
const DISTANCE = 0.55;
const MODEL_SCALE = 0.05;
/** Taken apart it's much bigger, so it shrinks by this much to stay on screen. */
const EXPLODED_SCALE = 0.7;
const MAX_PIXEL_RATIO = 2;

/**
 * @param {HTMLCanvasElement} canvas
 * @param {HTMLElement} labelLayer where the names of the parts go
 */
export function createScene(canvas, labelLayer) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.01, 50);

  // Placed once in front of the phone. Only the camera moves when the phone turns.
  const anchor = new THREE.Group();
  anchor.position.set(0, 0, -DISTANCE);
  scene.add(anchor);
  const model = new THREE.Group();
  anchor.add(model);
  const engine = createEngine();
  engine.root.scale.setScalar(MODEL_SCALE);

  // Turns and zooms around the middle of the engine, so it's centred on screen.
  const { center, radius, halfHeight } = measure(engine);
  const bounds = { radius, halfHeight };
  engine.root.position.sub(center);
  model.add(engine.root);

  const labels = engine.parts.map((part) => {
    const element = document.createElement("div");
    element.className = "part-label";
    element.textContent = part.name;
    labelLayer.append(element);
    return { part, element, at: new THREE.Vector3(), width: 0 };
  });

  const view = createView();
  const turn = new THREE.Quaternion();
  const centerInView = new THREE.Vector3();
  let fit = 1;
  /** Until Start, it fits whatever the screen is. After that only Recenter fits it again. */
  let placed = false;
  let needsFit = true;
  let renderedAt = 0;
  let size = "";

  return {
    /** Call when the screen or the video changes size. */
    resize(width, height, video) {
      const key = `${width}x${height} ${video?.width}x${video?.height}`;
      if (key === size) return;
      size = key;
      renderer.setPixelRatio(Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1));
      renderer.setSize(width, height, false);
      setLineResolution(width, height);
      camera.aspect = width / height;
      // Matched to the camera, so the hologram moves like the desk when the phone turns.
      camera.fov = video?.width ? visibleFov(video, { width, height }, CAMERA_LONG_SIDE_DEGREES) : 60;
      camera.updateProjectionMatrix();
      if (!placed) needsFit = true;
    },

    rotateBy(dx, dy, width, height) {
      view.rotateBy(dx, dy, width, height, performance.now());
    },

    zoomBy(factor) {
      view.zoomBy(factor, performance.now());
    },

    setExploded(apart) {
      view.setExploded(apart, performance.now());
    },

    toggleExploded() {
      view.setExploded(view.goal.explode < 0.5, performance.now());
    },

    /** Puts it back together at the start position, centred and fitted to the screen. */
    recenter() {
      view.recenter(performance.now());
      placed = true;
      needsFit = true;
    },

    get zoom() {
      return view.shown.zoom;
    },

    /** How the phone turned since the hologram was placed, as [x, y, z, w], or null without motion. */
    setTurn(quaternion) {
      if (quaternion) turn.set(...quaternion);
      else turn.identity();
    },

    render(now) {
      const seconds = Math.min(0.1, (now - (renderedAt || now)) / 1000);
      renderedAt = now;
      if (needsFit) {
        const { scale, lift } = fitView(bounds, camera, DISTANCE);
        fit = scale;
        anchor.position.y = lift;
        needsFit = false;
      }
      view.step(seconds, now);
      const { shown } = view;

      // Yaw in the model's own frame, pitch in the viewer's: dragging up always tips it the same way.
      model.rotation.set(shown.pitch, shown.yaw, 0, "XYZ");
      const scale = fit * shown.zoom * (1 - (1 - EXPLODED_SCALE) * shown.explode);
      model.scale.setScalar(scale);
      engine.update(seconds, shown.explode);
      // A little smoothing hides the motion sensor's shake.
      camera.quaternion.slerp(turn, 1 - Math.exp(-seconds * 20));

      // Where the engine is, seen from the camera, for dimming its back.
      camera.updateMatrixWorld();
      anchor.getWorldPosition(centerInView).applyMatrix4(camera.matrixWorldInverse);
      depthFade(centerInView.z, Math.hypot(bounds.radius, bounds.halfHeight) * scale);

      renderer.render(scene, camera);
      placeLabels(shown.explode);
    },
  };

  function placeLabels(explode) {
    const opacity = Math.max(0, (explode - 0.6) / 0.4);
    const { clientWidth: width, clientHeight: height } = canvas;
    for (const label of labels) {
      const { part, element, at } = label;
      if (opacity === 0) {
        element.hidden = true;
        continue;
      }
      at.copy(part.label);
      part.group.localToWorld(at);
      at.project(camera);
      // Behind the camera.
      element.hidden = at.z > 1;
      label.width ||= element.offsetWidth;
      // Kept on screen. The part may reach past the edge, its name shouldn't.
      const x = Math.max(8, Math.min(width - label.width - 8, ((at.x + 1) / 2) * width));
      const y = Math.max(8, Math.min(height - 30, ((1 - at.y) / 2) * height));
      element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      element.style.opacity = String(opacity);
    }
  }
}
