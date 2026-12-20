import * as THREE from "three";
import {
  GRAHA_AUTO_REF_MAX_R,
  GRAHA_AUTO_REF_MIN_R,
  GRAHA_COUNT,
  GRAHA_DATA,
  MINOR_GRAHA_PAIR_COUNT,
  MINOR_GRAHA_TRUE_DIA,
  NAKSHATRA_TRUE_R,
  VITHI_INNER_R,
  VITHI_OUTER_R,
} from "./constants";
import { computeGrahaBaseY, lunarVithiToRadius } from "./simulationClock";

export type GrahaSystemController = {
  group: THREE.Group;
  update: (
    sun1Angle: number,
    grahaLeadRads: number[],
    minorGrahaLeadRad: number,
    camera: THREE.PerspectiveCamera,
    viewportHeightPx: number,
    pixelRatio: number,
    showGrahas: boolean,
    showOrbits: boolean,
    showMinorGrahas: boolean,
    trueDiscScale: boolean
  ) => void;
  dispose: () => void;
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createGlowTexture(bright: boolean): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, 1, c, c, c);
  if (bright) {
    grad.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
    grad.addColorStop(0.24, "rgba(255, 255, 255, 0.85)");
    grad.addColorStop(0.55, "rgba(255, 255, 255, 0.30)");
    grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
  } else {
    grad.addColorStop(0.0, "rgba(255, 255, 255, 0.92)");
    grad.addColorStop(0.24, "rgba(255, 255, 255, 0.60)");
    grad.addColorStop(0.52, "rgba(255, 255, 255, 0.18)");
    grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCircleLine(radius: number, color: number, opacity: number, segs = 4096): THREE.Line {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(new THREE.Vector3(radius * Math.cos(a), 0, radius * Math.sin(a)));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  return new THREE.Line(geo, mat);
}

export function createGrahaSystem(scene: THREE.Scene): GrahaSystemController {
  const group = new THREE.Group();
  group.name = "Jambudvipa_Graha_System_888_900Y";
  scene.add(group);

  // 1. 5 Individual 4096-segment orbit hairlines (stay flush in True 1:1)
  const orbitsGroup = new THREE.Group();
  group.add(orbitsGroup);
  const orbitLines: THREE.Line[] = [];
  const grahaRadii: number[] = [];

  for (let i = 0; i < GRAHA_COUNT; i++) {
    const g = GRAHA_DATA[i];
    const r = lunarVithiToRadius(g.placeholderVithi);
    grahaRadii.push(r);
    const line = makeCircleLine(r, g.colorHex, g.bright ? 0.34 : 0.24, 4096);
    orbitsGroup.add(line);
    orbitLines.push(line);
  }

  // 2. 10 Individual 64-bit Ardha-Golakara Vimanas (5 Mahagrahas x 2 synchronized 180-deg pairs)
  const domeGeo = new THREE.SphereGeometry(
    1.0,
    40,
    20,
    0,
    Math.PI * 2,
    Math.PI * 0.5,
    Math.PI * 0.5
  );
  const deckGeo = new THREE.CircleGeometry(1.0, 40);
  deckGeo.rotateX(-Math.PI * 0.5);
  const rimGeo = new THREE.TorusGeometry(0.98, 0.025, 8, 40);
  rimGeo.rotateX(Math.PI * 0.5);

  const softGlowTex = createGlowTexture(false);
  const brightGlowTex = createGlowTexture(true);

  const domeMats: THREE.MeshBasicMaterial[] = [];
  const deckMats: THREE.MeshBasicMaterial[] = [];
  const rimMats: THREE.MeshBasicMaterial[] = [];
  const holders: THREE.Group[] = [];
  const glows: THREE.Sprite[] = [];
  const glowMats: THREE.SpriteMaterial[] = [];

  for (let i = 0; i < GRAHA_COUNT; i++) {
    const g = GRAHA_DATA[i];
    domeMats.push(new THREE.MeshBasicMaterial({ color: g.colorHex }));
    deckMats.push(new THREE.MeshBasicMaterial({ color: g.deckHex }));
    rimMats.push(new THREE.MeshBasicMaterial({ color: g.rimHex }));
  }

  for (let pair = 0; pair < 2; pair++) {
    for (let i = 0; i < GRAHA_COUNT; i++) {
      const g = GRAHA_DATA[i];
      const holder = new THREE.Group();
      const dome = new THREE.Mesh(domeGeo, domeMats[i]);
      const deck = new THREE.Mesh(deckGeo, deckMats[i]);
      deck.position.y = 0.001;
      const rim = new THREE.Mesh(rimGeo, rimMats[i]);
      rim.position.y = 0.004;
      holder.add(dome, deck, rim);
      group.add(holder);
      holders.push(holder);

      const gMat = new THREE.SpriteMaterial({
        map: g.bright ? brightGlowTex : softGlowTex,
        color: g.colorHex,
        transparent: true,
        opacity: g.bright ? 0.68 : 0.42,
        blending: THREE.NormalBlending,
        depthWrite: false,
        depthTest: true,
      });
      const sprite = new THREE.Sprite(gMat);
      sprite.renderOrder = g.bright ? 3 : 2;
      group.add(sprite);
      glows.push(sprite);
      glowMats.push(gMat);
    }
  }

  // 3. Optional 83 x 2 = 166 Remaining Grahas (TP 7.101: 888-900 Y, 1/2 Kosa dia., same 510 48/61 Y belt)
  const minorTotal = MINOR_GRAHA_PAIR_COUNT * 2;
  const minorPos = new Float32Array(minorTotal * 3);
  const minorAltFrac = new Float32Array(minorTotal);
  const minorCol = new Float32Array(minorTotal * 3);
  const rng = mulberry32(10080888);
  const cTmp = new THREE.Color();

  for (let i = 0; i < MINOR_GRAHA_PAIR_COUNT; i++) {
    const r = VITHI_INNER_R + 0.015 + rng() * (VITHI_OUTER_R - VITHI_INNER_R - 0.03);
    const theta = rng() * Math.PI;
    const altFrac = rng();

    // Subtle varied mandakara tints (soft pearl, pale gold, rose, dusty blue, amber)
    const roll = rng();
    if (roll < 0.30) cTmp.setRGB(0.88, 0.85, 0.78);
    else if (roll < 0.55) cTmp.setRGB(0.92, 0.80, 0.64);
    else if (roll < 0.75) cTmp.setRGB(0.76, 0.84, 0.94);
    else if (roll < 0.90) cTmp.setRGB(0.92, 0.72, 0.72);
    else cTmp.setRGB(0.82, 0.90, 0.86);

    for (let pair = 0; pair < 2; pair++) {
      const idx = pair * MINOR_GRAHA_PAIR_COUNT + i;
      const a = theta + pair * Math.PI;
      minorPos[idx * 3] = r * Math.cos(a);
      minorPos[idx * 3 + 1] = 0;
      minorPos[idx * 3 + 2] = r * Math.sin(a);
      minorAltFrac[idx] = altFrac;
      minorCol[idx * 3] = cTmp.r;
      minorCol[idx * 3 + 1] = cTmp.g;
      minorCol[idx * 3 + 2] = cTmp.b;
    }
  }

  const minorGeo = new THREE.BufferGeometry();
  minorGeo.setAttribute("position", new THREE.BufferAttribute(minorPos, 3));
  minorGeo.setAttribute("aAltFrac", new THREE.BufferAttribute(minorAltFrac, 1));
  minorGeo.setAttribute("aColor", new THREE.BufferAttribute(minorCol, 3));
  minorGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.894, 0), VITHI_OUTER_R + 2.0);

  const minorUniforms = {
    uMinY: { value: 0.888 },
    uMaxY: { value: 0.9 },
    uProjScale: { value: 1000 },
    uPixelRatio: { value: 1 },
    uTrueScale: { value: 0 },
  };

  const minorMat = new THREE.ShaderMaterial({
    uniforms: minorUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    vertexShader: `
      attribute float aAltFrac;
      attribute vec3 aColor;
      uniform float uMinY;
      uniform float uMaxY;
      uniform float uProjScale;
      uniform float uPixelRatio;
      uniform float uTrueScale;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vec3 p = position;
        p.y = mix(uMinY, uMaxY, aAltFrac);
        vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPos;

        float dist = -mvPos.z;
        if (dist <= 0.0001) {
          gl_PointSize = 0.0;
          vAlpha = 0.0;
          return;
        }

        vColor = aColor;
        if (uTrueScale > 0.5) {
          float exactPx = (${MINOR_GRAHA_TRUE_DIA.toFixed(8)} * uProjScale) / dist;
          vAlpha = smoothstep(0.25, 0.9, exactPx) * 0.78;
          gl_PointSize = clamp(exactPx, 0.0, 28.0 * uPixelRatio);
        } else {
          float px = clamp(2.1 * (120.0 / max(dist, 12.0)), 1.5, 4.2) * uPixelRatio;
          vAlpha = 0.58;
          gl_PointSize = px;
        }
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        if (vAlpha < 0.01) discard;
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float core = 1.0 - smoothstep(0.0, 0.35, d);
        float alpha = (core * 0.8 + pow(1.0 - d * 2.0, 2.0) * 0.45) * vAlpha;
        gl_FragColor = vec4(mix(vColor, vec3(1.0), core * 0.4), clamp(alpha, 0.0, 1.0));
      }
    `,
  });

  const minorPoints = new THREE.Points(minorGeo, minorMat);
  minorPoints.frustumCulled = false;
  minorPoints.visible = false;
  group.add(minorPoints);

  const tmpPos = new THREE.Vector3();

  const update = (
    sun1Angle: number,
    grahaLeadRads: number[],
    minorGrahaLeadRad: number,
    camera: THREE.PerspectiveCamera,
    viewportHeightPx: number,
    pixelRatio: number,
    showGrahas: boolean,
    showOrbits: boolean,
    showMinorGrahas: boolean,
    trueDiscScale: boolean
  ) => {
    group.visible = showGrahas;
    if (!showGrahas) return;

    const camPos = camera.position;
    orbitsGroup.visible = showOrbits;

    for (let i = 0; i < GRAHA_COUNT; i++) {
      const g = GRAHA_DATA[i];
      const baseY = computeGrahaBaseY(g.altY, camPos.x, camPos.y, camPos.z, trueDiscScale);
      orbitLines[i].position.y = baseY;

      const r = grahaRadii[i];
      const sizeRatio = g.trueR / NAKSHATRA_TRUE_R;
      const baseAngle = sun1Angle + (grahaLeadRads[i] ?? 0) + g.initOffsetRad;

      for (let pair = 0; pair < 2; pair++) {
        const idx = pair * GRAHA_COUNT + i;
        const angle = baseAngle + pair * Math.PI;
        const x = r * Math.cos(angle);
        const z = r * Math.sin(angle);

        tmpPos.set(x, baseY, z);
        const dist = camPos.distanceTo(tmpPos);

        const refAuto = THREE.MathUtils.clamp(
          dist * 0.0016,
          GRAHA_AUTO_REF_MIN_R,
          GRAHA_AUTO_REF_MAX_R
        );
        const scale = trueDiscScale ? g.trueR : refAuto * sizeRatio;

        const holder = holders[idx];
        holder.position.set(x, baseY + scale, z);
        holder.scale.setScalar(scale);

        const glow = glows[idx];
        const gMat = glowMats[idx];
        if (trueDiscScale) {
          glow.visible = dist < (g.bright ? 6.0 : 3.5);
          glow.position.set(x, baseY + scale * 1.05, z);
          const gs = scale * (g.bright ? 5.2 : 3.8);
          glow.scale.set(gs, gs, 1);
          gMat.opacity = g.bright ? 0.62 : 0.36;
        } else {
          glow.visible = true;
          glow.position.set(x, baseY + scale * 1.15, z);
          const farPearl = THREE.MathUtils.clamp(
            dist * (g.bright ? 0.0145 : 0.0105),
            scale * 3.4,
            g.bright ? 3.2 : 2.3
          );
          glow.scale.set(farPearl, farPearl, 1);
          const farDim = 1.0 - THREE.MathUtils.smoothstep(dist, 100, 260) * 0.2;
          gMat.opacity = (g.bright ? 0.78 : 0.48) * farDim;
        }
      }
    }

    minorPoints.visible = showMinorGrahas;
    if (showMinorGrahas) {
      minorPoints.rotation.y = -(sun1Angle + minorGrahaLeadRad);
      const fovRad = THREE.MathUtils.degToRad(camera.fov);
      minorUniforms.uMinY.value = computeGrahaBaseY(888, camPos.x, camPos.y, camPos.z, trueDiscScale);
      minorUniforms.uMaxY.value = computeGrahaBaseY(900, camPos.x, camPos.y, camPos.z, trueDiscScale);
      minorUniforms.uProjScale.value = viewportHeightPx / (2.0 * Math.tan(fovRad * 0.5));
      minorUniforms.uPixelRatio.value = pixelRatio;
      minorUniforms.uTrueScale.value = trueDiscScale ? 1.0 : 0.0;
    }
  };

  const dispose = () => {
    for (const line of orbitLines) {
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    domeGeo.dispose();
    deckGeo.dispose();
    rimGeo.dispose();
    for (const m of domeMats) m.dispose();
    for (const m of deckMats) m.dispose();
    for (const m of rimMats) m.dispose();
    for (const m of glowMats) m.dispose();
    softGlowTex.dispose();
    brightGlowTex.dispose();
    minorGeo.dispose();
    minorMat.dispose();
    scene.remove(group);
  };

  return { group, update, dispose };
}