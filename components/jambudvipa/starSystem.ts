import * as THREE from "three";
import {
  KURU_GAJADANTA_CY,
  KURU_GAJADANTA_R,
  STAR_INNER_R,
  STAR_OUTER_R,
  STAR_REPRESENTATIVE_COUNT,
  STAR_TRUE_DIA_MAX,
  STAR_TRUE_DIA_MIN,
  STAR_Y,
} from "./constants";
import type { SolarKinematics } from "./types";

export type StarSystemController = {
  group: THREE.Group;
  update: (
    kin: SolarKinematics,
    starAngle: number,
    camera: THREE.PerspectiveCamera,
    viewportHeightPx: number,
    pixelRatio: number,
    dt: number,
    showStars: boolean,
    showBounds: boolean,
    sunsActive: boolean,
    fullBright: boolean,
    trueDiscScale: boolean
  ) => void;
  dispose: () => void;
};

// Deterministic Mulberry32 PRNG so the starfield layout stays identical across reloads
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

function makeCircleLine(
  radius: number,
  y: number,
  color: number,
  opacity: number,
  segs = 512
): THREE.Line {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(new THREE.Vector3(radius * Math.cos(a), y, radius * Math.sin(a)));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  return new THREE.Line(geo, mat);
}

export function createStarSystem(scene: THREE.Scene): StarSystemController {
  const group = new THREE.Group();
  group.name = "Jambudvipa_Star_System_790Y";
  scene.add(group);

  // 1. Optional 790 Y Boundary Guides (1,121 Y Meru clearance ring + 50.0 BU outer rim)
  const boundsGroup = new THREE.Group();
  group.add(boundsGroup);

  const innerClearRing = makeCircleLine(STAR_INNER_R, STAR_Y, 0xa5b4fc, 0.55, 256);
  const outerRimRing = makeCircleLine(STAR_OUTER_R, STAR_Y, 0x818cf8, 0.22, 512);
  boundsGroup.add(innerClearRing, outerRimRing);

  // 2. Deterministic 12,000-Star Representative Field (fixed circular paths, uniform by area)
  const count = STAR_REPRESENTATIVE_COUNT;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const trueDias = new Float32Array(count);
  const autoWeights = new Float32Array(count);
  const phases = new Float32Array(count);

  const rng = mulberry32(10080790);
  const rIn2 = STAR_INNER_R * STAR_INNER_R;
  const rOut2 = STAR_OUTER_R * STAR_OUTER_R;
  const tmpColor = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const r = Math.sqrt(rIn2 + rng() * (rOut2 - rIn2));
    const theta = rng() * Math.PI * 2;

    positions[i * 3] = r * Math.cos(theta);
    positions[i * 3 + 1] = 0.0; // Points mesh itself sits at y = STAR_Y (0.790 BU)
    positions[i * 3 + 2] = r * Math.sin(theta);

    // Canonical diameter between 1/4 Kosa (1/16 Y) and 1/2 Kosa (1/8 Y), weighted toward smaller stars
    const sizeBias = Math.pow(rng(), 2.2);
    trueDias[i] = STAR_TRUE_DIA_MIN + sizeBias * (STAR_TRUE_DIA_MAX - STAR_TRUE_DIA_MIN);
    autoWeights[i] = 0.28 + sizeBias * 1.35;
    phases[i] = rng() * Math.PI * 2;

    const tintRoll = rng();
    if (tintRoll < 0.52) {
      tmpColor.setRGB(0.86, 0.91, 0.98); // Soft silver-white
    } else if (tintRoll < 0.80) {
      tmpColor.setRGB(0.74, 0.85, 1.0); // Cool ice-blue
    } else if (tintRoll < 0.93) {
      tmpColor.setRGB(0.82, 0.80, 1.0); // Faint pale indigo-white
    } else {
      tmpColor.setRGB(0.98, 0.94, 0.86); // Subtle warm ivory
    }

    const lum = 0.14 + Math.pow(rng(), 2.8) * 0.86;
    colors[i * 3] = tmpColor.r * lum;
    colors[i * 3 + 1] = tmpColor.g * lum;
    colors[i * 3 + 2] = tmpColor.b * lum;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("aTrueDia", new THREE.BufferAttribute(trueDias, 1));
  geo.setAttribute("aAutoWeight", new THREE.BufferAttribute(autoWeights, 1));
  geo.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), STAR_OUTER_R + 1.0);

  const uniforms = {
    uTime: { value: 0 },
    uProjScale: { value: 1000 },
    uPixelRatio: { value: 1 },
    uTrueScale: { value: 0 },
    uSun1Dir: { value: new THREE.Vector2(0, 1) },
    uSun2Dir: { value: new THREE.Vector2(0, -1) },
    uHalfDayRad: { value: THREE.MathUtils.degToRad(54) },
    uSunActive: { value: 1 },
    uFullBright: { value: 0 },
    uCamPlaneDist: { value: 114 },
    uCanopyFade: { value: 0 },
    uBelowPlane: { value: 0 },
    uCamPos: { value: new THREE.Vector3() },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec3 aColor;
      attribute float aTrueDia;
      attribute float aAutoWeight;
      attribute float aPhase;

      uniform float uTime;
      uniform float uProjScale;
      uniform float uPixelRatio;
      uniform float uTrueScale;
      uniform vec2 uSun1Dir;
      uniform vec2 uSun2Dir;
      uniform float uHalfDayRad;
      uniform float uSunActive;
      uniform float uFullBright;
      uniform float uCamPlaneDist;
      uniform float uBelowPlane;

      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vec4 mvPos = viewMatrix * worldPos;
        gl_Position = projectionMatrix * mvPos;

        float dist = -mvPos.z;
        if (dist <= 0.0001) {
          gl_PointSize = 0.0;
          vAlpha = 0.0;
          return;
        }

        float rXZ = length(worldPos.xz);
        float ax = abs(worldPos.x);
        float az = abs(worldPos.z);

        // 1. Fade smoothly around the 4 Nabhigiri silver cylinders (1,000 Y dia = 0.5 BU radius, 1,000 Y tall)
        float dN1 = length(worldPos.xz - vec2(0.0, 37.8947));
        float dN2 = length(worldPos.xz - vec2(0.0, -37.8947));
        float dN3 = length(worldPos.xz - vec2(0.0, 47.3684));
        float dN4 = length(worldPos.xz - vec2(0.0, -47.3684));
        float minN = min(min(dN1, dN2), min(dN3, dN4));
        float nabhiClear = smoothstep(0.50, 0.72, minN);

        // 2. Solar daylight & eternal Bhogabhumi suppression (mandakara / faint light per TS 341)
        vec2 pDir = worldPos.xz / max(rXZ, 0.001);
        float ang1 = acos(clamp(dot(pDir, uSun1Dir), -1.0, 1.0));
        float ang2 = acos(clamp(dot(pDir, uSun2Dir), -1.0, 1.0));
        float minAng = min(ang1, ang2);

        float rFade = max(rXZ, 10.0);
        float angSoftIn = max(0.22, 4.0 / rFade);
        float angSoftOut = max(0.11, 2.0 / rFade);
        float rawDay = max(0.0, 1.0 - smoothstep(uHalfDayRad - angSoftIn, uHalfDayRad + angSoftOut, minAng));
        float sunLand = rawDay > 0.0 ? pow(rawDay, 1.45) * uSunActive : 0.0;

        float isBhogaNS = clamp(
          smoothstep(46.29, 46.35, az) * (1.0 - smoothstep(48.39, 48.45, az)) +
          smoothstep(33.65, 33.71, az) * (1.0 - smoothstep(42.07, 42.13, az)),
          0.0, 1.0
        );
        float distGajaArc = length(vec2(ax, ${KURU_GAJADANTA_CY.toFixed(2)} - az));
        float isKuru =
          (1.0 - smoothstep(16.81, 16.87, az)) *
          (1.0 - smoothstep(${(KURU_GAJADANTA_R - 0.28).toFixed(2)}, ${(KURU_GAJADANTA_R - 0.22).toFixed(2)}, distGajaArc));
        float isBhoga = clamp(isBhogaNS + isKuru, 0.0, 1.0);

        float closeInspect = 1.0 - smoothstep(0.35, 6.0, uCamPlaneDist);
        float dayFloor = mix(mix(0.04, 0.55, closeInspect), 0.14, uBelowPlane);
        float bhogaFloor = mix(mix(0.10, 0.60, closeInspect), 0.72, uBelowPlane);

        float vis = mix(1.0, dayFloor, sunLand);
        vis *= mix(1.0, bhogaFloor, isBhoga);
        vis = mix(vis, 0.42, uFullBright);

        // Gentle twinkle + softer far-orbit alpha to eliminate grainy static
        float twinkle = 0.82 + 0.18 * sin(uTime * (1.0 + aAutoWeight * 0.65) + aPhase);
        float farFade = smoothstep(30.0, 145.0, dist);
        vAlpha = vis * nabhiClear * twinkle * mix(0.88, 0.62, farFade);
        vColor = aColor;

        if (vAlpha < 0.015) {
          gl_PointSize = 0.0;
          return;
        }

        // 3. Point size: Auto Visible delicate pinpoints vs. True 1:1 perspective sizing
        if (uTrueScale > 0.5) {
          float exactPx = (aTrueDia * uProjScale) / dist;
          vAlpha *= smoothstep(0.25, 0.95, exactPx);
          gl_PointSize = clamp(exactPx, 0.0, 40.0 * uPixelRatio);
        } else {
          float distFactor = clamp(150.0 / max(dist, 8.0), 0.70, 1.80);
          float px = (0.72 + aAutoWeight * 1.35) * distFactor * uPixelRatio;
          float nearTame = smoothstep(0.015, 0.60, dist);
          gl_PointSize = clamp(px * mix(0.55, 1.0, nearTame), 1.0, 6.8 * uPixelRatio);
        }
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        if (vAlpha < 0.01) discard;
        vec2 uv = gl_PointCoord - vec2(0.5);
        float d = length(uv);
        if (d > 0.5) discard;

        float core = 1.0 - smoothstep(0.0, 0.24, d);
        float edge = max(1.0 - d * 2.0, 0.0);
        float halo = edge > 0.0 ? pow(edge, 2.2) * 0.65 : 0.0;
        float alpha = clamp(core + halo, 0.0, 1.0) * vAlpha;

        vec3 col = mix(vColor, vec3(0.98, 0.99, 1.0), core * 0.65);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.position.y = STAR_Y;
  points.frustumCulled = false;
  group.add(points);

  // 3. Procedural Rotating Star Canopy at exact 790 Y (fades in only near/below 790 Y for ground-POV sky density)
  const canopyGeo = new THREE.RingGeometry(STAR_INNER_R, STAR_OUTER_R, 256, 1);
  canopyGeo.rotateX(-Math.PI * 0.5);

  const canopyMat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 vLocalXZ;
      varying vec2 vWorldXZ;

      void main() {
        vLocalXZ = position.xz;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldXZ = wp.xz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uCanopyFade;
      uniform float uBelowPlane;
      uniform vec2 uSun1Dir;
      uniform vec2 uSun2Dir;
      uniform float uHalfDayRad;
      uniform float uSunActive;
      uniform float uFullBright;
      uniform vec3 uCamPos;

      varying vec2 vLocalXZ;
      varying vec2 vWorldXZ;

      vec2 hash22(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.xx + p3.yz) * p3.zy);
      }

      vec3 starLayer(vec2 xz, float scale, float density, float dist, float time, float seedOff) {
        vec2 gv = xz * scale;
        vec2 id = floor(gv);
        vec2 f = fract(gv) - 0.5;
        vec2 rnd = hash22(id + seedOff);
        if (rnd.x > density) return vec3(0.0);

        vec2 rnd2 = hash22(id + seedOff + 31.73);
        vec2 offset = (rnd2 - 0.5) * 0.60; // Leaves 0.20 margin so halos never clip cell edges
        float d = length(f - offset);

        float rndY = max(rnd.y, 1e-4);
        float baseR = mix(0.014, 0.044, pow(rndY, 2.3));
        float r = min(baseR * (0.55 + dist * scale * 0.012), 0.065);
        if (d > r * 3.0) return vec3(0.0);

        float core = 1.0 - smoothstep(0.0, r, d);
        float haloEdge = max(0.0, 1.0 - d / (r * 3.0));
        float halo = haloEdge > 0.0 ? pow(haloEdge, 2.6) * 0.36 : 0.0;
        float twinkle = 0.80 + 0.20 * sin(time * (0.9 + rnd.y * 1.5) + rnd2.x * 6.28318);
        float lum = 0.24 + pow(rndY, 1.8) * 0.76;

        // Smooth distance roll-off prevents grazing-angle aliasing near the horizon
        float cellFade = 1.0 - smoothstep(4.5, 14.5, dist * scale * 0.16);
        float intensity = (core + halo) * lum * twinkle * cellFade;

        float t = rnd2.y;
        vec3 tint = t < 0.52
          ? vec3(0.88, 0.92, 0.99)
          : t < 0.80
          ? vec3(0.74, 0.86, 1.0)
          : t < 0.93
          ? vec3(0.84, 0.82, 1.0)
          : vec3(0.99, 0.95, 0.87);

        return mix(tint, vec3(0.99, 0.99, 1.0), core * 0.55) * intensity;
      }

      void main() {
        if (uCanopyFade < 0.005) discard;

        float rLocal = length(vLocalXZ);
        float edgeFade =
          smoothstep(${STAR_INNER_R.toFixed(4)}, ${(STAR_INNER_R + 0.12).toFixed(4)}, rLocal) *
          (1.0 - smoothstep(${(STAR_OUTER_R - 0.12).toFixed(4)}, ${STAR_OUTER_R.toFixed(4)}, rLocal));
        if (edgeFade < 0.005) discard;

        // Exact Nabhigiri cutouts matching the Points layer
        float dN1 = length(vWorldXZ - vec2(0.0, 37.8947));
        float dN2 = length(vWorldXZ - vec2(0.0, -37.8947));
        float dN3 = length(vWorldXZ - vec2(0.0, 47.3684));
        float dN4 = length(vWorldXZ - vec2(0.0, -47.3684));
        float nabhiClear = smoothstep(0.50, 0.72, min(min(dN1, dN2), min(dN3, dN4)));
        if (nabhiClear < 0.005) discard;

        float dist = length(uCamPos - vec3(vWorldXZ.x, ${STAR_Y.toFixed(4)}, vWorldXZ.y));

        // 3 stacked octaves (bright sparse, medium dense, fine countless overhead)
        vec3 col =
          starLayer(vLocalXZ, 3.8, 0.62, dist, uTime, 0.0) * 1.15 +
          starLayer(vLocalXZ, 10.5, 0.72, dist, uTime, 113.2) * 0.82 +
          starLayer(vLocalXZ, 26.0, 0.82, dist, uTime, 271.9) * 0.58;

        if (max(col.r, max(col.g, col.b)) < 0.01) discard;

        float rXZ = max(length(vWorldXZ), 0.001);
        vec2 pDir = vWorldXZ / rXZ;
        float minAng = min(
          acos(clamp(dot(pDir, uSun1Dir), -1.0, 1.0)),
          acos(clamp(dot(pDir, uSun2Dir), -1.0, 1.0))
        );
        float rFade = max(rXZ, 10.0);
        float rawDay = max(0.0, 1.0 - smoothstep(uHalfDayRad - max(0.22, 4.0 / rFade), uHalfDayRad + max(0.11, 2.0 / rFade), minAng));
        float sunLand = rawDay > 0.0 ? pow(rawDay, 1.45) * uSunActive : 0.0;

        float ax = abs(vWorldXZ.x);
        float az = abs(vWorldXZ.y);
        float isBhogaNS = clamp(
          smoothstep(46.29, 46.35, az) * (1.0 - smoothstep(48.39, 48.45, az)) +
          smoothstep(33.65, 33.71, az) * (1.0 - smoothstep(42.07, 42.13, az)),
          0.0, 1.0
        );
        float distGajaArc = length(vec2(ax, ${KURU_GAJADANTA_CY.toFixed(2)} - az));
        float isKuru =
          (1.0 - smoothstep(16.81, 16.87, az)) *
          (1.0 - smoothstep(${(KURU_GAJADANTA_R - 0.28).toFixed(2)}, ${(KURU_GAJADANTA_R - 0.22).toFixed(2)}, distGajaArc));
        float isBhoga = clamp(isBhogaNS + isKuru, 0.0, 1.0);

        // Keep noon sky realistically dim when Suns are on; full countless sky at Night or Suns Off
        float dayFloor = mix(0.22, 0.09, uBelowPlane);
        float bhogaFloor = mix(0.45, 0.78, uBelowPlane);
        float vis = mix(1.0, dayFloor, sunLand) * mix(1.0, bhogaFloor, isBhoga);
        vis = mix(vis, 0.35, uFullBright);

        float alpha = uCanopyFade * edgeFade * nabhiClear * vis;
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
  });

  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.position.y = STAR_Y;
  canopy.frustumCulled = false;
  canopy.visible = false;
  group.add(canopy);

  let elapsed = 0;

  const update = (
    kin: SolarKinematics,
    starAngle: number,
    camera: THREE.PerspectiveCamera,
    viewportHeightPx: number,
    pixelRatio: number,
    dt: number,
    showStars: boolean,
    showBounds: boolean,
    sunsActive: boolean,
    fullBright: boolean,
    trueDiscScale: boolean
  ) => {
    elapsed += dt;
    points.visible = showStars;
    boundsGroup.visible = showStars && showBounds;
    if (!showStars) {
      canopy.visible = false;
      return;
    }

    // Negative Y rotation matches clockwise (pradaksina) motion from above
    points.rotation.y = -starAngle;
    canopy.rotation.y = -starAngle;

    // Fade out the world-space procedural canopy in narrow telescope FOVs so individual
    // 790 Y stars don't magnify into giant blurry orbs beside the Moon.
    const fovFade = THREE.MathUtils.smoothstep(camera.fov, 8.0, 20.0);
    const canopyFade = (1.0 - THREE.MathUtils.smoothstep(camera.position.y, 1.2, 5.5)) * fovFade;
    const belowPlane = 1.0 - THREE.MathUtils.smoothstep(camera.position.y, 0.65, 1.15);
    canopy.visible = canopyFade > 0.005;

    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    uniforms.uTime.value = elapsed;
    uniforms.uProjScale.value = viewportHeightPx / (2.0 * Math.tan(fovRad * 0.5));
    uniforms.uPixelRatio.value = pixelRatio;
    uniforms.uTrueScale.value = trueDiscScale ? 1.0 : 0.0;
    uniforms.uSun1Dir.value.set(Math.cos(kin.sun1Angle), Math.sin(kin.sun1Angle));
    uniforms.uSun2Dir.value.set(Math.cos(kin.sun2Angle), Math.sin(kin.sun2Angle));
    uniforms.uHalfDayRad.value = 2.0 * Math.asin(Math.min(1.0, kin.atapaR / 100.0));
    uniforms.uSunActive.value = sunsActive ? 1.0 : 0.0;
    uniforms.uCamPlaneDist.value = Math.abs(camera.position.y - STAR_Y);
    uniforms.uCanopyFade.value = canopyFade;
    uniforms.uBelowPlane.value = belowPlane;
    uniforms.uCamPos.value.copy(camera.position);

    const targetFullBright = fullBright ? 1.0 : 0.0;
    uniforms.uFullBright.value += (targetFullBright - uniforms.uFullBright.value) * 0.14;
  };

  const dispose = () => {
    geo.dispose();
    mat.dispose();
    canopyGeo.dispose();
    canopyMat.dispose();
    innerClearRing.geometry.dispose();
    (innerClearRing.material as THREE.Material).dispose();
    outerRimRing.geometry.dispose();
    (outerRimRing.material as THREE.Material).dispose();
    scene.remove(group);
  };

  return { group, update, dispose };
}