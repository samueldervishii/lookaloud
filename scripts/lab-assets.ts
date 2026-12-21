// Puts the files Lab mode needs into public/lab/vendor/, so the phone loads them from this server.
// Run it after npm ci: npm run lab:setup
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const vendor = `${root}public/lab/vendor/`;
const modules = `${root}node_modules/`;

/** Version 1 of the float16 model. The URL never changes, and the hash proves it didn't. */
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const MODEL_SHA256 = "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1";

/** From node_modules, at the versions package.json pins. */
const COPIES: [from: string, to: string][] = [
  ["three/build/three.module.js", "three/three.module.js"],
  ["three/build/three.core.js", "three/three.core.js"],
  ["three/examples/jsm/lines/LineSegments2.js", "three/LineSegments2.js"],
  ["three/examples/jsm/lines/LineSegmentsGeometry.js", "three/LineSegmentsGeometry.js"],
  ["three/examples/jsm/lines/LineMaterial.js", "three/LineMaterial.js"],
  ["three/LICENSE", "three/LICENSE"],
  ["@mediapipe/tasks-vision/vision_bundle.mjs", "mediapipe/vision_bundle.mjs"],
  ["@mediapipe/tasks-vision/wasm/vision_wasm_internal.js", "mediapipe/wasm/vision_wasm_internal.js"],
  ["@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm", "mediapipe/wasm/vision_wasm_internal.wasm"],
  // The build that loads in a module worker, where tracking runs.
  ["@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.js", "mediapipe/wasm/vision_wasm_module_internal.js"],
  ["@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.wasm", "mediapipe/wasm/vision_wasm_module_internal.wasm"],
  ["@mediapipe/tasks-vision/LICENSE", "mediapipe/LICENSE"],
];

/** Files that every Lab page needs. The server warns at startup if one is missing. */
export const LAB_FILES = [...COPIES.map(([, to]) => to), "hand_landmarker.task"];

function place(to: string, data: string | Uint8Array) {
  mkdirSync(dirname(vendor + to), { recursive: true });
  writeFileSync(vendor + to, data);
}

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

async function main() {
  for (const [from, to] of COPIES) {
    if (to.endsWith(".js") && from.includes("examples/jsm")) {
      // The add-ons import "three", which a browser can't find without an import map.
      // An import map would need an inline script, which the page's CSP forbids.
      const code = readFileSync(modules + from, "utf8").replaceAll(/from 'three';/g, "from './three.module.js';");
      if (code.includes("from 'three'")) throw new Error(`Couldn't rewrite the imports of ${from}.`);
      place(to, code);
    } else {
      mkdirSync(dirname(vendor + to), { recursive: true });
      copyFileSync(modules + from, vendor + to);
    }
  }

  const model = vendor + "hand_landmarker.task";
  if (existsSync(model) && sha256(readFileSync(model)) === MODEL_SHA256) {
    console.log("The hand model is already there.");
  } else {
    console.log("Downloading the hand model (8 MB) once…");
    const response = await fetch(MODEL_URL, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`The download failed with status ${response.status}.`);
    const data = new Uint8Array(await response.arrayBuffer());
    if (sha256(data) !== MODEL_SHA256) throw new Error("The downloaded model isn't the expected file.");
    // Written whole or not at all, so an interrupted run can't leave half a model.
    place("hand_landmarker.task.part", data);
    renameSync(`${model}.part`, model);
  }
  console.log(`Lab files are ready in public/lab/vendor/.`);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`lab:setup failed: ${error.message}`);
    process.exit(1);
  });
}
