import * as THREE from "three";
import {
  MOON_TO_SUN_RATIO,
  MOON_Y,
  NAKSHATRA_ACTIVE_VITHIS,
  NAKSHATRA_COUNT,
  NAKSHATRA_DATA,
  NAKSHATRA_TRUE_R,
  NAKSHATRA_Y,
  SUN_AUTO_MAX_R,
  SUN_AUTO_MIN_R,
  SUN_Y,
  TOTAL_GAGANA_KHANDAS,
} from "./constants";
import { lunarVithiToRadius } from "./simulationClock";
import type { NakshatraDef, NakshatraTier } from "./types";

export type NakshatraSystemController = {
  group: THREE.Group;
  update: (
    nakBaseAngle: number,
    activeMoonNak: NakshatraDef,
    activeSunNak: NakshatraDef,
    cameraPos: THREE.Vector3,
    dt: number,
    showNakshatras: boolean,
    showRing: boolean,
    showLabels: boolean,
    showMoons: boolean,
    showSuns: boolean,
    trueDiscScale: boolean
  ) => void;
  dispose: () => void;
};

const TIER_COLORS: Record<NakshatraTier, number> = {
  A: 0xe879f9, // Abhijit (630 khandas) — pearl-violet
  J: 0x93c5fd, // Jaghanya (1,005 khandas / 15M) — soft ice-blue
  M: 0x5eead4, // Madhyama (2,010 khandas / 30M) — delicate teal-mint
  U: 0xfde68a, // Utkṛṣṭa (3,015 khandas / 45M) — pale gold-mint
};

// Soft pearl aura (NormalBlending prevents greenish-white blowout when crossing Suns/Moons)
function createGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, 1, c, c, c);
  grad.addColorStop(0.0, "rgba(255, 255, 255, 0.96)");
  grad.addColorStop(0.22, "rgba(255, 255, 255, 0.72)");
  grad.addColorStop(0.50, "rgba(255, 255, 255, 0.22)");
  grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLabelTexture(name: string, tier: NakshatraTier): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 52;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "rgba(4, 10, 24, 0.76)";
  ctx.strokeStyle =
    tier === "A"
      ? "rgba(232, 121, 249, 0.65)"
      : tier === "U"
      ? "rgba(253, 230, 138, 0.55)"
      : tier === "J"
      ? "rgba(147, 197, 253, 0.55)"
      : "rgba(94, 234, 212, 0.55)";
  ctx.lineWidth = 2;

  ctx.beginPath();
  ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, 13);
  ctx.fill();
  ctx.stroke();

  ctx.font = "600 20px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f0fdfa";
  ctx.fillText(name, canvas.width / 2, canvas.height / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createArcLine(segs: number, color: number, opacity: number): THREE.Line {
  const positions = new Float32Array((segs + 1) * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  return new THREE.Line(geo, mat);
}

function updateArcLine(
  line: THREE.Line,
  radius: number,
  y: number,
  startAngle: number,
  endAngle: number,
  segs: number
) {
  const attr = line.geometry.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i <= segs; i++) {
    const a = startAngle + (endAngle - startAngle) * (i / segs);
    attr.setXYZ(i, radius * Math.cos(a), y, radius * Math.sin(a));
  }
  attr.needsUpdate = true;
}

export function createNakshatraSystem(scene: THREE.Scene): NakshatraSystemController {
  const group = new THREE.Group();
  group.name = "Jambudvipa_Nakshatra_System_884Y";
  scene.add(group);

  const innerBandR = lunarVithiToRadius(1);
  const midRingR = lunarVithiToRadius(8);
  const outerBandR = lunarVithiToRadius(15);

  // 1. Optional Sector Ring & 8 Verified Lane Hairlines (positioned at sharedBaseY)
  const ringGroup = new THREE.Group();
  group.add(ringGroup);

  const laneLines: THREE.Line[] = [];
  const ringSegs = 8192;
  for (const v of NAKSHATRA_ACTIVE_VITHIS) {
    const r = lunarVithiToRadius(v);
    const isEdge = v === 1 || v === 15;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= ringSegs; i++) {
      const a = (i / ringSegs) * Math.PI * 2;
      pts.push(new THREE.Vector3(r * Math.cos(a), 0, r * Math.sin(a)));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: isEdge ? 0.22 : 0.11,
    });
    const line = new THREE.Line(geo, mat);
    ringGroup.add(line);
    laneLines.push(line);
  }

  // Full-band boundary divider ticks marking exact 630 / 1,005 / 2,010 / 3,015 gagana-khanda spans
  const tickPts: number[] = [];
  for (let pair = 0; pair < 2; pair++) {
    const baseOff = pair * Math.PI;
    for (let i = 0; i < NAKSHATRA_COUNT; i++) {
      const nak = NAKSHATRA_DATA[i];
      const a = -(baseOff + (nak.startKhanda / TOTAL_GAGANA_KHANDAS) * Math.PI);
      const pad = nak.tier === "A" ? 0.22 : 0.08;
      const r0 = innerBandR - pad;
      const r1 = outerBandR + pad;
      tickPts.push(
        r0 * Math.cos(a),
        0,
        r0 * Math.sin(a),
        r1 * Math.cos(a),
        0,
        r1 * Math.sin(a)
      );
    }
  }
  const tickGeo = new THREE.BufferGeometry();
  tickGeo.setAttribute("position", new THREE.Float32BufferAttribute(tickPts, 3));
  const tickMat = new THREE.LineBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.34 });
  const ticks = new THREE.LineSegments(tickGeo, tickMat);
  ringGroup.add(ticks);

  // Dynamic active-sector highlight arcs (drawn along the active Nakshatra's exact lane)
  const arcSegs = 128;
  const moonArc1 = createArcLine(arcSegs, 0x38bdf8, 0.82);
  const moonArc2 = createArcLine(arcSegs, 0x38bdf8, 0.82);
  const sunArc1 = createArcLine(arcSegs, 0xfbbf24, 0.78);
  const sunArc2 = createArcLine(arcSegs, 0xfbbf24, 0.78);
  ringGroup.add(moonArc1, moonArc2, sunArc1, sunArc2);

  // 2. 56 Individual Shared-Geometry Ardha-Golakara Vimanas (40 segs, seamless 1.0 rim).
  // Individual THREE.Groups let Three.js compute modelViewMatrix in float64 on the CPU,
  // eliminating the float32 InstancedMesh quantization jitter in True 1:1 (r = 0.000125 BU at 50 BU).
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

  const whiteObj = new THREE.Color(0xffffff);
  const domeMats = {} as Record<NakshatraTier, THREE.MeshBasicMaterial>;
  const deckMats = {} as Record<NakshatraTier, THREE.MeshBasicMaterial>;
  (["A", "J", "M", "U"] as NakshatraTier[]).forEach((tier) => {
    domeMats[tier] = new THREE.MeshBasicMaterial({ color: TIER_COLORS[tier] });
    const deckColor = new THREE.Color(TIER_COLORS[tier]).lerp(whiteObj, 0.45);
    deckMats[tier] = new THREE.MeshBasicMaterial({ color: deckColor });
  });

  // 3. Holders, Delicate Pearl Glow Sprites (NormalBlending) & Name Labels (56 each)
  const glowTex = createGlowTexture();
  const labelTextures: THREE.CanvasTexture[] = NAKSHATRA_DATA.map((n) =>
    createLabelTexture(n.name, n.tier)
  );

  const holders: THREE.Group[] = [];
  const glows: THREE.Sprite[] = [];
  const glowMats: THREE.SpriteMaterial[] = [];
  const labels: THREE.Sprite[] = [];
  const labelMats: THREE.SpriteMaterial[] = [];

  for (let pair = 0; pair < 2; pair++) {
    for (let i = 0; i < NAKSHATRA_COUNT; i++) {
      const nak = NAKSHATRA_DATA[i];
      const holder = new THREE.Group();
      const dome = new THREE.Mesh(domeGeo, domeMats[nak.tier]);
      const deck = new THREE.Mesh(deckGeo, deckMats[nak.tier]);
      holder.add(dome, deck);
      group.add(holder);
      holders.push(holder);

      const gMat = new THREE.SpriteMaterial({
        map: glowTex,
        color: TIER_COLORS[nak.tier],
        transparent: true,
        opacity: 0.36,
        blending: THREE.NormalBlending,
        depthWrite: false,
        depthTest: true,
      });
      const gSprite = new THREE.Sprite(gMat);
      gSprite.renderOrder = 1;
      group.add(gSprite);
      glows.push(gSprite);
      glowMats.push(gMat);

      const lMat = new THREE.SpriteMaterial({
        map: labelTextures[i],
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        depthTest: true,
      });
      const lSprite = new THREE.Sprite(lMat);
      lSprite.renderOrder = 2;
      lSprite.visible = false;
      group.add(lSprite);
      labels.push(lSprite);
      labelMats.push(lMat);
    }
  }

  // Smoothed per-Nakshatra highlight weights eliminate instant popping on boundary crossings
  const moonWeights = new Float32Array(NAKSHATRA_COUNT);
  const sunWeights = new Float32Array(NAKSHATRA_COUNT);
  let weightsInitialized = false;

  const tmpPos = new THREE.Vector3();
  let lastMoonIdx = -1;
  let lastSunIdx = -1;
  let lastShowMoons = false;
  let lastShowSuns = false;
  let moonArcAlpha = 0.82;
  let sunArcAlpha = 0.78;

  const update = (
    nakBaseAngle: number,
    activeMoonNak: NakshatraDef,
    activeSunNak: NakshatraDef,
    cameraPos: THREE.Vector3,
    dt: number,
    showNakshatras: boolean,
    showRing: boolean,
    showLabels: boolean,
    showMoons: boolean,
    showSuns: boolean,
    trueDiscScale: boolean
  ) => {
    group.visible = showNakshatras;
    if (!showNakshatras) return;

    const smooth = 1.0 - Math.exp(-Math.max(dt, 0.001) * 7.5);
    if (!weightsInitialized) {
      if (showMoons) moonWeights[activeMoonNak.index] = 1.0;
      if (showSuns) sunWeights[activeSunNak.index] = 1.0;
      weightsInitialized = true;
    } else {
      for (let i = 0; i < NAKSHATRA_COUNT; i++) {
        const tm = showMoons && i === activeMoonNak.index ? 1.0 : 0.0;
        const ts = showSuns && i === activeSunNak.index ? 1.0 : 0.0;
        moonWeights[i] += (tm - moonWeights[i]) * smooth;
        sunWeights[i] += (ts - sunWeights[i]) * smooth;
      }
    }

    // One shared altitude for the ring and all 56 pearls so beads sit flush on their lane lines.
    // Close-up stays pinned at exact 884 Y; Auto-mode lift fades in only when zoomed out past 2.5 BU.
    const camR = Math.hypot(cameraPos.x, cameraPos.z);
    const ringDist = Math.hypot(camR - midRingR, cameraPos.y - NAKSHATRA_Y);
    const ringSunAuto = THREE.MathUtils.clamp(ringDist * 0.0046, SUN_AUTO_MIN_R, SUN_AUTO_MAX_R);
    const ringMoonAuto = ringSunAuto * MOON_TO_SUN_RATIO;
    const ringMoonBaseY = Math.max(MOON_Y, SUN_Y + ringSunAuto * 0.59 + 0.04 + ringSunAuto * 0.12);
    const ringMoonSpireTop = ringMoonBaseY + ringMoonAuto * 1.59;
    const farLift = THREE.MathUtils.smoothstep(ringDist, 2.5, 14.0);
    const liftedY = Math.max(NAKSHATRA_Y, ringMoonSpireTop + 0.025);
    const sharedBaseY = trueDiscScale ? NAKSHATRA_Y : THREE.MathUtils.lerp(NAKSHATRA_Y, liftedY, farLift);

    ringGroup.visible = showRing;
    ringGroup.position.y = sharedBaseY;
    ringGroup.rotation.y = -nakBaseAngle;

    if (showRing) {
      const arcsChanged =
        activeMoonNak.index !== lastMoonIdx ||
        activeSunNak.index !== lastSunIdx ||
        showMoons !== lastShowMoons ||
        showSuns !== lastShowSuns;

      if (arcsChanged) {
        if (activeMoonNak.index !== lastMoonIdx) moonArcAlpha = 0.18;
        if (activeSunNak.index !== lastSunIdx) sunArcAlpha = 0.18;
        lastMoonIdx = activeMoonNak.index;
        lastSunIdx = activeSunNak.index;
        lastShowMoons = showMoons;
        lastShowSuns = showSuns;

        const sameSector = showMoons && showSuns && activeMoonNak.index === activeSunNak.index;

        if (showMoons) {
          const rM = lunarVithiToRadius(activeMoonNak.lunarVithi) + (sameSector ? 0.018 : 0.0);
          const a0 = -(activeMoonNak.startKhanda / TOTAL_GAGANA_KHANDAS) * Math.PI;
          const a1 = -(activeMoonNak.endKhanda / TOTAL_GAGANA_KHANDAS) * Math.PI;
          updateArcLine(moonArc1, rM, 0, a0, a1, arcSegs);
          updateArcLine(moonArc2, rM, 0, a0 - Math.PI, a1 - Math.PI, arcSegs);
        }

        if (showSuns) {
          const rS = lunarVithiToRadius(activeSunNak.lunarVithi) - (sameSector ? 0.018 : 0.0);
          const a0 = -(activeSunNak.startKhanda / TOTAL_GAGANA_KHANDAS) * Math.PI;
          const a1 = -(activeSunNak.endKhanda / TOTAL_GAGANA_KHANDAS) * Math.PI;
          updateArcLine(sunArc1, rS, 0, a0, a1, arcSegs);
          updateArcLine(sunArc2, rS, 0, a0 - Math.PI, a1 - Math.PI, arcSegs);
        }
      }

      // Scale vertical separation so arcs never z-fight in Auto or float above the bowl in True 1:1
      const arcY = trueDiscScale ? 0.000008 : 0.0004;
      moonArc1.position.y = arcY;
      moonArc2.position.y = arcY;
      sunArc1.position.y = arcY;
      sunArc2.position.y = arcY;

      moonArcAlpha += (0.82 - moonArcAlpha) * smooth;
      sunArcAlpha += (0.78 - sunArcAlpha) * smooth;
      moonArc1.visible = showMoons;
      moonArc2.visible = showMoons;
      (moonArc1.material as THREE.LineBasicMaterial).opacity = moonArcAlpha;
      (moonArc2.material as THREE.LineBasicMaterial).opacity = moonArcAlpha;

      sunArc1.visible = showSuns;
      sunArc2.visible = showSuns;
      (sunArc1.material as THREE.LineBasicMaterial).opacity = sunArcAlpha;
      (sunArc2.material as THREE.LineBasicMaterial).opacity = sunArcAlpha;
    }

    for (let pair = 0; pair < 2; pair++) {
      const pairOff = pair * Math.PI;
      for (let i = 0; i < NAKSHATRA_COUNT; i++) {
        const idx = pair * NAKSHATRA_COUNT + i;
        const nak = NAKSHATRA_DATA[i];
        const r = lunarVithiToRadius(nak.lunarVithi);
        const angle = nakBaseAngle - (pairOff + (nak.midKhanda / TOTAL_GAGANA_KHANDAS) * Math.PI);
        const x = r * Math.cos(angle);
        const z = r * Math.sin(angle);

        tmpPos.set(x, sharedBaseY, z);
        const dist = cameraPos.distanceTo(tmpPos);

        const mw = moonWeights[i];
        const sw = sunWeights[i];
        const activeBoost = Math.max(mw, sw * 0.75);
        const isAbhijit = nak.tier === "A";

        // Delicate 1-Kosa pearl sizing (stays clearly subordinate to Suns & Moons from orbit)
        const baseAuto = THREE.MathUtils.clamp(dist * 0.00135, 0.006, 0.19);
        const scale = trueDiscScale
          ? NAKSHATRA_TRUE_R
          : baseAuto * (1.0 + activeBoost * 0.14 + (isAbhijit ? 0.08 : 0.0));

        // Convex bottom sits strictly on sharedBaseY (flat deck at sharedBaseY + scale)
        const holder = holders[idx];
        holder.position.set(x, sharedBaseY + scale, z);
        holder.scale.setScalar(scale);

        const glow = glows[idx];
        const gMat = glowMats[idx];
        if (trueDiscScale) {
          glow.visible = dist < 3.5;
          glow.position.set(x, sharedBaseY + scale * 1.05, z);
          const gs = scale * 4.0;
          glow.scale.set(gs, gs, 1);
          gMat.opacity = 0.42;
        } else {
          glow.visible = true;
          glow.position.set(x, sharedBaseY + scale * 1.15, z);
          const farPearl = THREE.MathUtils.clamp(dist * 0.0085, scale * 3.0, 1.9);
          const gs = farPearl * (1.0 + activeBoost * 0.18 + (isAbhijit ? 0.12 : 0.0));
          glow.scale.set(gs, gs, 1);
          const farDim = 1.0 - THREE.MathUtils.smoothstep(dist, 90, 240) * 0.25;
          gMat.opacity = (0.30 + activeBoost * 0.22 + (isAbhijit ? 0.08 : 0.0)) * farDim;
        }

        const label = labels[idx];
        const lMat = labelMats[idx];
        if (showLabels && !trueDiscScale) {
          const baseFade = 1.0 - THREE.MathUtils.smoothstep(dist, 70, 145);
          const activeFade = (1.0 - THREE.MathUtils.smoothstep(dist, 140, 235)) * Math.max(mw, sw);
          const nearFade = THREE.MathUtils.smoothstep(dist, 0.015, 0.045);
          const opacity = Math.max(baseFade, activeFade) * nearFade;
          if (opacity > 0.03) {
            label.visible = true;
            const lh =
              THREE.MathUtils.clamp(dist * 0.028, 0.0014, 2.6) * (0.94 + activeBoost * 0.12);
            const lw = lh * (256 / 52);
            label.position.set(x, sharedBaseY + scale * 2.1 + lh * 0.55, z);
            label.scale.set(lw, lh, 1);
            lMat.opacity = opacity * 0.90;
          } else {
            label.visible = false;
          }
        } else {
          label.visible = false;
        }
      }
    }
  };

  const dispose = () => {
    for (const line of laneLines) {
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    tickGeo.dispose();
    tickMat.dispose();
    for (const arc of [moonArc1, moonArc2, sunArc1, sunArc2]) {
      arc.geometry.dispose();
      (arc.material as THREE.Material).dispose();
    }
    domeGeo.dispose();
    deckGeo.dispose();
    (["A", "J", "M", "U"] as NakshatraTier[]).forEach((tier) => {
      domeMats[tier].dispose();
      deckMats[tier].dispose();
    });
    glowTex.dispose();
    for (const tex of labelTextures) tex.dispose();
    for (const m of glowMats) m.dispose();
    for (const m of labelMats) m.dispose();
    scene.remove(group);
  };

  return { group, update, dispose };
}