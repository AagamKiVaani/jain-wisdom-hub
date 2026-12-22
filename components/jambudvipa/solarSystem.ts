import * as THREE from "three";
import { SUN_TRUE_R, SUN_Y, VITHI_INNER_R, VITHI_OUTER_R } from "./constants";
import { computeSunAutoScale } from "./simulationClock";
import type { SolarKinematics } from "./types";

export type SolarSystemController = {
  group: THREE.Group;
  update: (
    kin: SolarKinematics,
    cameraPos: THREE.Vector3,
    dt: number,
    showSuns: boolean,
    showOrbits: boolean,
    trueDiscScale: boolean,
    visMul?: number,
    groundRealSky?: boolean
  ) => void;
  dispose: () => void;
};

// Warm amber-orange corona balanced so additive blending over deep blue Lavana Samudra stays gold (never mint-green)
function createSolarCoronaTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, 2, c, c, c);
  grad.addColorStop(0.0, "rgba(255, 246, 218, 0.98)");
  grad.addColorStop(0.16, "rgba(255, 206, 98, 0.88)");
  grad.addColorStop(0.36, "rgba(255, 140, 26, 0.48)");
  grad.addColorStop(0.62, "rgba(235, 82, 8, 0.16)");
  grad.addColorStop(1.0, "rgba(190, 42, 0, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Tight blazing white-gold core flare for high-altitude & top-down orbital readability
function createSolarBeaconTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, 1, c, c, c);
  grad.addColorStop(0.0, "rgba(255, 255, 248, 1.0)");
  grad.addColorStop(0.26, "rgba(255, 248, 205, 0.98)");
  grad.addColorStop(0.52, "rgba(255, 198, 72, 0.62)");
  grad.addColorStop(1.0, "rgba(255, 128, 12, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Incandescent lower hemisphere (atapa-radiating ardha-golakara shell)
function createSolarShellMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vec3 p = normalize(vLocalPos);
        float wave1 = sin(p.x * 9.0 + uTime * 0.9) * cos(p.z * 9.0 - uTime * 0.7);
        float wave2 = sin(p.y * 14.0 - uTime * 1.1) * cos((p.x - p.z) * 11.0 + uTime * 0.6);
        float grain = 0.5 + 0.25 * wave1 + 0.25 * wave2;

        float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
        float rim = pow(max(1.0 - ndotv, 1e-4), 1.65);

        float bottomHeat = smoothstep(0.0, -0.85, p.y);
        vec3 deepAmber = vec3(0.98, 0.48, 0.05);
        vec3 brightGold = vec3(1.00, 0.80, 0.28);
        vec3 whiteCore = vec3(1.00, 0.97, 0.84);

        vec3 col = mix(brightGold, whiteCore, clamp(bottomHeat * 0.65 + ndotv * 0.45 + grain * 0.14, 0.0, 1.0));
        col = mix(col, deepAmber, rim * 0.72);
        col *= 1.0 + 0.18 * ndotv;

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

function makeCircleLine(
  radius: number,
  y: number,
  color: number,
  opacity: number,
  segs = 4096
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

export function createSolarSystem(scene: THREE.Scene): SolarSystemController {
  const group = new THREE.Group();
  group.name = "Jambudvipa_Solar_System";
  scene.add(group);

  // 1. Hairline Orbit Guides (Inner edge 49,820 Y, Outer edge 50,330 48/61 Y, Active Vithi center)
  const orbitsGroup = new THREE.Group();
  group.add(orbitsGroup);

  const innerBoundRing = makeCircleLine(VITHI_INNER_R, SUN_Y, 0xffb84d, 0.16);
  const outerBoundRing = makeCircleLine(VITHI_OUTER_R, SUN_Y, 0xffb84d, 0.16);
  const activeVithiRing = makeCircleLine(1.0, SUN_Y, 0xffe07a, 0.45);
  orbitsGroup.add(innerBoundRing, outerBoundRing, activeVithiRing);

  // 2. True Ardha-Golakara Hemisphere (radius = 1.0, height = 1.0 -> EXACT 1:2 thickness-to-diameter)
  // High tessellation (128x64) keeps the solar limb smooth against Ketu under tight telescope zoom.
  const domeGeo = new THREE.SphereGeometry(
    1.0,
    128,
    64,
    0,
    Math.PI * 2,
    Math.PI * 0.5,
    Math.PI * 0.5
  );
  const deckGeo = new THREE.CircleGeometry(0.992, 128);
  const rimRingGeo = new THREE.TorusGeometry(0.985, 0.028, 12, 128);
  const innerInlayGeo = new THREE.RingGeometry(0.46, 0.52, 64);

  // Stylized Jeweled Upper-Deck Vimana Crown (Prakara, 4 Gopuras, 4 Dhvajas, Central Prasada/Jinamandira)
  const prakaraGeo = new THREE.CylinderGeometry(0.91, 0.93, 0.085, 96, 1, true);
  const prakaraCapGeo = new THREE.TorusGeometry(0.91, 0.018, 8, 96);
  const gopuraGeo = new THREE.BoxGeometry(0.16, 0.18, 0.10);
  const gopuraRoofGeo = new THREE.ConeGeometry(0.105, 0.10, 4);
  const dhvajaPoleGeo = new THREE.CylinderGeometry(0.008, 0.011, 0.28, 6);
  const dhvajaTipGeo = new THREE.ConeGeometry(0.032, 0.07, 4);

  const plinthGeo = new THREE.CylinderGeometry(0.36, 0.42, 0.09, 8);
  const tier1Geo = new THREE.CylinderGeometry(0.25, 0.30, 0.13, 8);
  const shikharaGeo = new THREE.ConeGeometry(0.21, 0.30, 8);
  const kalashaGeo = new THREE.SphereGeometry(0.042, 10, 10);

  const shellMat = createSolarShellMaterial();
  const deckMat = new THREE.MeshStandardMaterial({
    color: 0xe8b84b,
    emissive: 0x9c6210,
    emissiveIntensity: 0.55,
    roughness: 0.36,
    metalness: 0.45,
  });
  const goldTrimMat = new THREE.MeshStandardMaterial({
    color: 0xffd266,
    emissive: 0xc27a14,
    emissiveIntensity: 0.62,
    roughness: 0.28,
    metalness: 0.65,
    side: THREE.DoubleSide,
  });
  const jewelPalaceMat = new THREE.MeshStandardMaterial({
    color: 0xfff0c4,
    emissive: 0xd99b26,
    emissiveIntensity: 0.65,
    roughness: 0.25,
    metalness: 0.4,
  });

  const coronaTex = createSolarCoronaTexture();
  const beaconTex = createSolarBeaconTexture();

  const buildSunVimana = () => {
    const holder = new THREE.Group();

    // Opaque incandescent dome; Ketu sits closer to ground observers and cleanly occludes via depth buffer
    const dome = new THREE.Mesh(domeGeo, shellMat);
    dome.renderOrder = 2;
    holder.add(dome);

    // Upper-deck palace crown (hidden from ground observers in Real Sky POV)
    const crownGroup = new THREE.Group();
    holder.add(crownGroup);

    const deck = new THREE.Mesh(deckGeo, deckMat);
    deck.rotation.x = -Math.PI * 0.5;
    deck.position.y = 0.002;
    crownGroup.add(deck);

    const rimRing = new THREE.Mesh(rimRingGeo, goldTrimMat);
    rimRing.rotation.x = Math.PI * 0.5;
    rimRing.position.y = 0.006;
    crownGroup.add(rimRing);

    const inlay = new THREE.Mesh(innerInlayGeo, jewelPalaceMat);
    inlay.rotation.x = -Math.PI * 0.5;
    inlay.position.y = 0.005;
    crownGroup.add(inlay);

    const prakara = new THREE.Mesh(prakaraGeo, goldTrimMat);
    prakara.position.y = 0.045;
    const prakaraCap = new THREE.Mesh(prakaraCapGeo, jewelPalaceMat);
    prakaraCap.rotation.x = Math.PI * 0.5;
    prakaraCap.position.y = 0.09;
    crownGroup.add(prakara, prakaraCap);

    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const gx = Math.cos(a) * 0.90;
      const gz = Math.sin(a) * 0.90;

      const gopura = new THREE.Mesh(gopuraGeo, jewelPalaceMat);
      gopura.position.set(gx, 0.09, gz);
      gopura.rotation.y = -a + Math.PI * 0.5;
      const roof = new THREE.Mesh(gopuraRoofGeo, goldTrimMat);
      roof.position.set(gx, 0.23, gz);
      roof.rotation.y = -a + Math.PI * 0.25;
      crownGroup.add(gopura, roof);

      const da = a + Math.PI * 0.25;
      const dx = Math.cos(da) * 0.68;
      const dz = Math.sin(da) * 0.68;
      const pole = new THREE.Mesh(dhvajaPoleGeo, goldTrimMat);
      pole.position.set(dx, 0.14, dz);
      const tip = new THREE.Mesh(dhvajaTipGeo, jewelPalaceMat);
      tip.position.set(dx, 0.30, dz);
      crownGroup.add(pole, tip);
    }

    const plinth = new THREE.Mesh(plinthGeo, goldTrimMat);
    plinth.position.y = 0.045;
    const tier1 = new THREE.Mesh(tier1Geo, jewelPalaceMat);
    tier1.position.y = 0.155;
    const shikhara = new THREE.Mesh(shikharaGeo, goldTrimMat);
    shikhara.position.y = 0.37;
    const kalasha = new THREE.Mesh(kalashaGeo, jewelPalaceMat);
    kalasha.position.y = 0.54;
    crownGroup.add(plinth, tier1, shikhara, kalasha);

    // Per-Sun outer corona sprite (depthTest stays true so Meru & Ketu naturally occlude it)
    const coronaMat = new THREE.SpriteMaterial({
      map: coronaTex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    const corona = new THREE.Sprite(coronaMat);
    corona.position.set(0, -0.35, 0);
    corona.scale.set(4.8, 4.8, 1);
    corona.renderOrder = 3;
    holder.add(corona);

    // Per-Sun orbital top-down core flare (fades in only when far away in Observatory/Orbital views)
    const beaconMat = new THREE.SpriteMaterial({
      map: beaconTex,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    const beacon = new THREE.Sprite(beaconMat);
    beacon.position.set(0, 0.66, 0);
    beacon.renderOrder = 3;
    beacon.visible = false;
    holder.add(beacon);

    return { holder, crownGroup, corona, coronaMat, beacon, beaconMat };
  };

  const sunsGroup = new THREE.Group();
  group.add(sunsGroup);

  const sun1 = buildSunVimana();
  const sun2 = buildSunVimana();
  sunsGroup.add(sun1.holder, sun2.holder);

  let elapsed = 0;

  const update = (
    kin: SolarKinematics,
    cameraPos: THREE.Vector3,
    dt: number,
    showSuns: boolean,
    showOrbits: boolean,
    trueDiscScale: boolean,
    visMul = 1.0,
    groundRealSky = false
  ) => {
    elapsed += dt;
    shellMat.uniforms.uTime.value = elapsed;

    sunsGroup.visible = showSuns;
    orbitsGroup.visible = showSuns && showOrbits;

    const vis = THREE.MathUtils.clamp(visMul, 0, 1);
    const closeGlowMul = 0.16 + 0.84 * vis;
    const farGlowMul = 0.12 + 0.88 * vis;

    // Scale active Vithi ring in XZ while keeping Y locked at exact 0.800 BU (800 Y)
    activeVithiRing.scale.set(kin.solarR, 1.0, kin.solarR);

    const updateOne = (sun: typeof sun1, pos: THREE.Vector3, angle: number) => {
      const dist = cameraPos.distanceTo(pos);
      const sunAutoScale = computeSunAutoScale(dist, groundRealSky);
      const scale = trueDiscScale ? SUN_TRUE_R : sunAutoScale;

      const closeMask = 1.0 - THREE.MathUtils.smoothstep(sunAutoScale, 0.022, 0.055);
      const yOffset = trueDiscScale ? scale : scale * closeMask;
      const deckY = pos.y + yOffset;

      sun.holder.visible = true;
      sun.holder.position.set(pos.x, deckY, pos.z);
      // Orbit-locked facing: leading side forward along clockwise pradaksina path
      sun.holder.rotation.y = -angle;
      sun.holder.scale.setScalar(scale);

      const belowInRealSky = groundRealSky && cameraPos.y < deckY;
      sun.crownGroup.visible = !belowInRealSky;

      if (belowInRealSky) {
        // Keep daytime corona tight and faint so hidden Ketu never carves a grey hole during partial phases;
        // bloom the luminous outer corona ring only as the eclipse approaches deep totality (> 80%).
        const cover = 1.0 - vis;
        const totalityBoost = THREE.MathUtils.smoothstep(cover, 0.80, 0.99);
        const coronaScale = THREE.MathUtils.lerp(2.1, 5.2, totalityBoost);
        sun.beacon.visible = false;
        sun.corona.position.y = -0.35;
        sun.corona.scale.set(coronaScale, coronaScale, 1);
        sun.coronaMat.opacity = THREE.MathUtils.lerp(0.18 * vis, 0.78, totalityBoost);
        return;
      }

      if (trueDiscScale) {
        sun.corona.position.y = -0.35;
        sun.corona.scale.set(3.2, 3.2, 1);
        sun.coronaMat.opacity = 0.65 * closeGlowMul;
        sun.beacon.visible = false;
        return;
      }

      const closeRatio = THREE.MathUtils.smoothstep(dist / scale, 6.0, 50.0);
      const farRatio = THREE.MathUtils.smoothstep(dist, 24.0, 175.0);

      sun.corona.position.y = THREE.MathUtils.lerp(-0.35, 0.32, farRatio);

      const nearWorldCorona = THREE.MathUtils.lerp(2.5, 4.8, closeRatio) * scale;
      const farWorldCorona = THREE.MathUtils.clamp(dist * 0.048, 3.2, 14.0);
      const localCorona = THREE.MathUtils.lerp(nearWorldCorona, farWorldCorona, farRatio) / scale;
      sun.corona.scale.set(localCorona, localCorona, 1);
      sun.coronaMat.opacity = THREE.MathUtils.lerp(
        THREE.MathUtils.lerp(0.28, 0.82, closeRatio) * closeGlowMul,
        0.96 * farGlowMul,
        farRatio
      );

      if (farRatio > 0.01) {
        const worldBeacon = THREE.MathUtils.clamp(dist * 0.016, 0.9, 4.8) * farRatio;
        const localBeacon = worldBeacon / scale;
        sun.beacon.visible = true;
        sun.beacon.scale.set(localBeacon, localBeacon, 1);
        sun.beaconMat.opacity = farRatio * 0.95 * farGlowMul;
      } else {
        sun.beacon.visible = false;
      }
    };

    updateOne(sun1, kin.sun1Pos, kin.sun1Angle);
    updateOne(sun2, kin.sun2Pos, kin.sun2Angle);
  };

  const dispose = () => {
    domeGeo.dispose();
    deckGeo.dispose();
    rimRingGeo.dispose();
    innerInlayGeo.dispose();
    prakaraGeo.dispose();
    prakaraCapGeo.dispose();
    gopuraGeo.dispose();
    gopuraRoofGeo.dispose();
    dhvajaPoleGeo.dispose();
    dhvajaTipGeo.dispose();
    plinthGeo.dispose();
    tier1Geo.dispose();
    shikharaGeo.dispose();
    kalashaGeo.dispose();
    shellMat.dispose();
    deckMat.dispose();
    goldTrimMat.dispose();
    jewelPalaceMat.dispose();
    sun1.coronaMat.dispose();
    sun2.coronaMat.dispose();
    sun1.beaconMat.dispose();
    sun2.beaconMat.dispose();
    coronaTex.dispose();
    beaconTex.dispose();
    innerBoundRing.geometry.dispose();
    (innerBoundRing.material as THREE.Material).dispose();
    outerBoundRing.geometry.dispose();
    (outerBoundRing.material as THREE.Material).dispose();
    activeVithiRing.geometry.dispose();
    (activeVithiRing.material as THREE.Material).dispose();
    scene.remove(group);
  };

  return { group, update, dispose };
}