import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";

export type WorldController = {
  update: (dt: number, cameraPos: THREE.Vector3, camDist: number) => void;
  dispose: () => void;
};

function createRiverFlowTexture(brightTeal: boolean): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  const grad = ctx.createLinearGradient(0, 0, size, 0);
  if (brightTeal) {
    grad.addColorStop(0.0, "#38b4e3");
    grad.addColorStop(0.5, "#1b8bc0");
    grad.addColorStop(1.0, "#38b4e3");
  } else {
    grad.addColorStop(0.0, "#2aa2d6");
    grad.addColorStop(0.5, "#1476b0");
    grad.addColorStop(1.0, "#2aa2d6");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 95; i++) {
    const x = (i * 73) % size;
    const y = (i * 137) % size;
    const len = 34 + (i % 5) * 14;
    const w = 1.6 + (i % 3) * 1.1;
    const alpha = 0.22 + (i % 4) * 0.07;

    const drawStreak = (yy: number) => {
      const sg = ctx.createLinearGradient(x, yy, x, yy + len);
      sg.addColorStop(0.0, "rgba(205, 245, 255, 0)");
      sg.addColorStop(0.5, `rgba(205, 245, 255, ${alpha})`);
      sg.addColorStop(1.0, "rgba(205, 245, 255, 0)");
      ctx.fillStyle = sg;
      ctx.fillRect(x, yy, w, len);
    };
    drawStreak(y);
    if (y + len > size) drawStreak(y - size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWaterfallTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#6ad2f0";
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 120; i++) {
    const x = (i * 47) % size;
    const y = (i * 89) % size;
    const len = 46 + (i % 6) * 16;
    const w = 2.5 + (i % 4) * 1.4;
    const alpha = 0.3 + (i % 4) * 0.14;

    const drawFoam = (yy: number) => {
      const fg = ctx.createLinearGradient(x, yy, x, yy + len);
      fg.addColorStop(0.0, "rgba(245, 252, 255, 0)");
      fg.addColorStop(0.45, `rgba(245, 252, 255, ${alpha})`);
      fg.addColorStop(1.0, "rgba(245, 252, 255, 0)");
      ctx.fillStyle = fg;
      ctx.fillRect(x, yy, w, len);
    };
    drawFoam(y);
    if (y + len > size) drawFoam(y - size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSeamlessRippleBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = (y / size) * TAU;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * TAU;
      const h =
        0.5 +
        0.18 * Math.sin(u * 2 + v * 1) +
        0.14 * Math.cos(u * 3 - v * 2) +
        0.1 * Math.sin(u * 5 + v * 4) +
        0.06 * Math.cos(u * 7 - v * 6);
      const val = Math.max(0, Math.min(255, Math.round(h * 255)));
      const idx = (y * size + x) * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(34, 34);
  return tex;
}

export function loadJambudvipaWorld(
  scene: THREE.Scene,
  applyWorldShader: (mat: THREE.Material) => void,
  onProgress: (pct: number) => void,
  onLoaded: () => void
): WorldController {
  let disposed = false;

  const riverFlowTex = createRiverFlowTexture(false);
  const subRiverFlowTex = createRiverFlowTexture(true);
  const waterfallFlowTex = createWaterfallTexture();
  const oceanRippleTex = createSeamlessRippleBumpTexture();
  const lakeRippleTex = createSeamlessRippleBumpTexture();
  lakeRippleTex.repeat.set(6, 4);

  const subterraneanMeshes: THREE.Object3D[] = [];
  const microDetailMeshes: THREE.Object3D[] = [];
  let loadedRoot: THREE.Object3D | null = null;

  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath(
    "https://www.gstatic.com/draco/versioned/decoders/1.5.7/"
  );

  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(dracoLoader);

  gltfLoader.load(
    "/models/jambudvipa_v5_strict_1to1.glb",
    (gltf) => {
      if (disposed) return;

      const patchedMats = new Set<THREE.Material>();

      gltf.scene.traverse((child) => {
        if (!(child as THREE.Mesh).isMesh) return;
        const mesh = child as THREE.Mesh;
        const oName = mesh.name || "";

        if (
          oName.includes("Lavana_Samudra_Floor") ||
          oName.includes("Subterranean_Patalas")
        ) {
          subterraneanMeshes.push(mesh);
        } else if (
          oName.startsWith("Jinamandira_") ||
          oName.includes("Jambu_Vriksa") ||
          oName.includes("Salmali_Vriksa") ||
          oName.includes("Lavana_48_Kudvipas") ||
          oName.includes("Videha_SubRivers_64")
        ) {
          microDetailMeshes.push(mesh);
        }

        const mats = Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material];

        for (const rawMat of mats) {
          const mat = rawMat as THREE.MeshPhysicalMaterial;
          if (!mat) continue;
          const mName = mat.name || "";

          // Strip heavy clearcoat universally for locked 60 FPS
          if ("clearcoat" in mat) mat.clearcoat = 0.0;

          if (!patchedMats.has(mat)) {
            patchedMats.add(mat);
            applyWorldShader(mat);
          }

          if (
            oName.includes("Lavana_Samudra_Ocean") ||
            mName.includes("Lavana_Samudra")
          ) {
            mat.normalMap = null;
            mat.roughnessMap = null;
            mat.bumpMap = oceanRippleTex;
            mat.bumpScale = 0.08;
            mat.roughness = 0.62;
            mat.metalness = 0.0;
            mat.needsUpdate = true;
          } else if (
            oName.includes("Patala_Surface_Vortices") ||
            mName.includes("VortexRipple")
          ) {
            mat.transparent = true;
            mat.depthWrite = false;
            mat.polygonOffset = true;
            mat.polygonOffsetFactor = -1;
            mat.needsUpdate = true;
          } else if (mName === "Mat_Mahanadi_River") {
            mat.map = riverFlowTex;
            mat.emissiveMap = riverFlowTex;
            mat.color.setHex(0xffffff);
            mat.roughness = 0.18;
            mat.metalness = 0.04;
            mat.emissive.setHex(0x1f82b8);
            mat.emissiveIntensity = 0.36;
            mat.needsUpdate = true;
          } else if (mName === "Mat_Vijaya_SubRiver") {
            mat.map = subRiverFlowTex;
            mat.emissiveMap = subRiverFlowTex;
            mat.color.setHex(0xffffff);
            mat.roughness = 0.18;
            mat.metalness = 0.04;
            mat.emissive.setHex(0x2692c8);
            mat.emissiveIntensity = 0.34;
            mat.needsUpdate = true;
          } else if (mName === "Mat_Waterfall_Cascade") {
            mat.map = waterfallFlowTex;
            mat.color.setHex(0xffffff);
            mat.emissiveMap = waterfallFlowTex;
            mat.emissive.setHex(0x88dcff);
            mat.emissiveIntensity = 0.42;
            mat.roughness = 0.22;
            mat.needsUpdate = true;
          } else if (mName === "Mat_Summit_Lake_Water") {
            mat.bumpMap = lakeRippleTex;
            mat.bumpScale = 0.04;
            mat.roughness = 0.16;
            mat.emissive.setHex(0x0b4c73);
            mat.emissiveIntensity = 0.28;
            mat.needsUpdate = true;
          } else if (
            oName.includes("Meru_02_Middle_Golden_Shaft") ||
            oName.includes("Meru_03_Upper_Golden_Shaft")
          ) {
            mat.metalness = 0.45;
            mat.roughness = 0.32;
            mat.emissive.setHex(0x523508);
            mat.emissiveIntensity = 0.24;
            mat.needsUpdate = true;
          } else if (oName.includes("Meru_Culika_Vaidurya")) {
            mat.emissive.setHex(0x165ce0);
            mat.emissiveIntensity = 0.42;
            mat.needsUpdate = true;
          } else if (mat.metalness > 0.5) {
            mat.metalness = 0.45;
            mat.roughness = Math.max(0.3, mat.roughness);
            mat.needsUpdate = true;
          }
        }
      });

      loadedRoot = gltf.scene;
      scene.add(gltf.scene);
      onLoaded();
    },
    (xhr) => {
      if (!disposed && xhr.total > 0) {
        onProgress(Math.round((xhr.loaded / xhr.total) * 100));
      }
    },
    (err) => {
      console.error("Failed to load Jambudvipa GLB:", err);
    }
  );

  const update = (dt: number, cameraPos: THREE.Vector3, camDist: number) => {
    riverFlowTex.offset.y -= dt * 0.42;
    subRiverFlowTex.offset.y -= dt * 0.32;
    waterfallFlowTex.offset.y -= dt * 1.35;
    oceanRippleTex.offset.x += dt * 0.018;
    oceanRippleTex.offset.y += dt * 0.012;
    lakeRippleTex.offset.x -= dt * 0.025;
    lakeRippleTex.offset.y += dt * 0.02;

    // Altitude & distance culling
    const showSubterranean = cameraPos.y < 4.0;
    for (let i = 0; i < subterraneanMeshes.length; i++) {
      subterraneanMeshes[i].visible = showSubterranean;
    }
    const showMicroDetails = camDist < 135 || cameraPos.y < 20;
    for (let i = 0; i < microDetailMeshes.length; i++) {
      microDetailMeshes[i].visible = showMicroDetails;
    }
  };

  const dispose = () => {
    disposed = true;
    dracoLoader.dispose();
    riverFlowTex.dispose();
    subRiverFlowTex.dispose();
    waterfallFlowTex.dispose();
    oceanRippleTex.dispose();
    lakeRippleTex.dispose();
    if (loadedRoot) scene.remove(loadedRoot);
  };

  return { update, dispose };
}