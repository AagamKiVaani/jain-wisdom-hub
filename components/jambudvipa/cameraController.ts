import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  CAMERA_PRESETS,
  GRAHA_AUTO_REF_MAX_R,
  GRAHA_AUTO_REF_MIN_R,
  GRAHA_DATA,
  KETU_INIT_LEAD_RAD,
  KETU_TRUE_R,
  MOON_TO_SUN_RATIO,
  MOON_TRUE_R,
  MOON_Y,
  NAKSHATRA_DATA,
  NAKSHATRA_TRUE_R,
  NAKSHATRA_Y,
  PARVA_RAHU_INIT_LEAD_RAD,
  RAHU_TRUE_R,
  SUN_AUTO_MAX_R,
  SUN_AUTO_MIN_R,
  SUN_TRUE_R,
  SUN_Y,
  TOTAL_GAGANA_KHANDAS,
} from "./constants";
import {
  computeGrahaBaseY,
  computeRahuKetuPlacement,
  lunarVithiToRadius,
} from "./simulationClock";
import type {
  CameraPreset,
  LunarKinematics,
  MoonPair,
  RahuKetuKind,
  RahuKetuPlacement,
  SolarKinematics,
  TrackTarget,
} from "./types";

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const GRAHA_APPARENT_RATIO = GRAHA_AUTO_REF_MIN_R / 0.068; // ~0.1103 -> matches Auto <-> True 1:1 size

export type CameraController = {
  controls: OrbitControls;
  goToPreset: (preset: CameraPreset) => void;
  getNearestPair: (
    kind: "nak" | "graha",
    index: number,
    sun1Angle: number,
    nakBaseAngle: number,
    grahaLeadRads: number[]
  ) => MoonPair;
  getNearestRahuKetuPair: (
    rk: RahuKetuKind,
    sun1Angle: number,
    unwrappedTithi: number,
    parvaRahuLeadRad: number,
    ketuLeadRad: number
  ) => MoonPair;
  update: (
    kin: SolarKinematics,
    lunarKin: LunarKinematics,
    trackTarget: TrackTarget,
    trueDiscScale: boolean,
    nakBaseAngle?: number,
    dt?: number,
    grahaLeadRads?: number[],
    unwrappedTithi?: number,
    parvaRahuLeadRad?: number,
    ketuLeadRad?: number
  ) => number;
  dispose: () => void;
};

// Single source of truth for an orbit body's exact rotating frame.
// localAngle is strictly constant inside refAngle so even 30x + Year Sim flights land dead-center.
// pair 0 = Moon 1's hemisphere at Yuga start; pair 1 = Moon 2's hemisphere (180 deg opposite).
function getOrbitBodyFrame(
  kind: "nak" | "graha",
  index: number,
  pair: MoonPair,
  sun1Angle: number,
  nakBaseAngle: number,
  grahaLeadRads: number[]
): { refAngle: number; localAngle: number; r: number; altY: number } {
  if (kind === "nak") {
    const nak = NAKSHATRA_DATA[index];
    const cBase = -(nak.midKhanda / TOTAL_GAGANA_KHANDAS) * Math.PI;
    return {
      refAngle: nakBaseAngle,
      localAngle: pair === 0 ? cBase - Math.PI : cBase,
      r: lunarVithiToRadius(nak.lunarVithi),
      altY: 884,
    };
  }
  const g = GRAHA_DATA[index];
  return {
    refAngle: sun1Angle + (grahaLeadRads[index] ?? 0),
    localAngle: pair === 0 ? g.initOffsetRad + Math.PI : g.initOffsetRad,
    r: lunarVithiToRadius(g.placeholderVithi),
    altY: g.altY,
  };
}

function getOrbitBodyCloseOffY(kind: "nak" | "graha", index: number, trueScale: boolean): number {
  if (kind === "nak") {
    return (trueScale ? NAKSHATRA_TRUE_R : 0.006) * 0.6;
  }
  const g = GRAHA_DATA[index];
  const r = trueScale ? g.trueR : GRAHA_AUTO_REF_MIN_R * (g.trueR / NAKSHATRA_TRUE_R);
  return r * 0.6;
}

function getRahuKetuAnchor(
  rk: RahuKetuKind,
  pair: MoonPair,
  kin: SolarKinematics,
  lunarKin: LunarKinematics,
  parvaRahuLeadRad: number,
  ketuLeadRad: number
): { x: number; y: number; z: number } {
  if (rk === "dinaRahu") {
    const p = pair === 0 ? lunarKin.moon1Pos : lunarKin.moon2Pos;
    return { x: p.x, y: p.y, z: p.z };
  }
  const isKetu = rk === "ketu";
  const r = isKetu ? kin.solarR : lunarKin.lunarR;
  const a =
    (isKetu ? kin.sun1Angle + ketuLeadRad : lunarKin.moon1Angle + parvaRahuLeadRad) +
    pair * Math.PI;
  return { x: r * Math.cos(a), y: isKetu ? SUN_Y : MOON_Y, z: r * Math.sin(a) };
}

function makeEmptyRkPlacement(): RahuKetuPlacement {
  return { x: 0, topY: 0, centerY: 0, z: 0, scale: 0, hostAngle: 0, cover: 0 };
}

export function createCameraController(
  camera: THREE.PerspectiveCamera,
  domElement: HTMLElement,
  onUserInterrupt: () => void
): CameraController {
  camera.position.set(...CAMERA_PRESETS[0].pos);

  const controls = new OrbitControls(camera, domElement);
  controls.target.set(...CAMERA_PRESETS[0].target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.zoomToCursor = true;
  controls.screenSpacePanning = true;
  controls.minDistance = 0.0008;
  controls.maxDistance = 850;
  controls.maxPolarAngle = Math.PI * 0.96;
  controls.update();

  const midRingR = lunarVithiToRadius(8);

  const transition = {
    active: false,
    pos: new THREE.Vector3(),
    target: new THREE.Vector3(),
  };

  let activeTrack: TrackTarget = "none";
  let prevTrackTrueScale = false;
  let approaching = false;
  let hasPrevBody = false;
  let prevBodyAngle = 0;

  const prevBodyPos = new THREE.Vector3();
  const curBodyPos = new THREE.Vector3();
  const relVec = new THREE.Vector3();
  const desiredCam = new THREE.Vector3();
  const desiredTarget = new THREE.Vector3();
  const startTargetOff = new THREE.Vector3();
  const tmpRk = makeEmptyRkPlacement();
  const tmpRkLand = makeEmptyRkPlacement();

  const orbitTravel = {
    active: false,
    elapsed: 0,
    duration: 1.4,
    startLocal: 0,
    deltaLocal: 0,
    curLocal: 0,
    lastRefAngle: 0,
    startR: 50,
    endR: 50,
    curR: 50,
    startAltY: 884,
    endAltY: 884,
    curAltY: 884,
    startCenterOffY: 0,
    endCenterOffY: 0,
    curCenterOffY: 0,
    dir: 1, // +1 = clockwise (increasing angle), -1 = counter-clockwise
    startOffRad: 0,
    startOffTan: 0,
    startOffUp: 0,
  };

  const onStart = () => {
    transition.active = false;
    approaching = false;
    orbitTravel.active = false;
    if (activeTrack === "none") {
      onUserInterrupt();
    }
  };
  controls.addEventListener("start", onStart);

  const goToPreset = (preset: CameraPreset) => {
    orbitTravel.active = false;
    approaching = false;
    hasPrevBody = false;
    activeTrack = "none";
    controls.zoomToCursor = true;
    controls.minDistance = 0.0008;
    transition.active = true;
    transition.pos.set(...preset.pos);
    transition.target.set(...preset.target);
  };

  const getNearestPair = (
    kind: "nak" | "graha",
    index: number,
    sun1Angle: number,
    nakBaseAngle: number,
    grahaLeadRads: number[]
  ): MoonPair => {
    const f0 = getOrbitBodyFrame(kind, index, 0, sun1Angle, nakBaseAngle, grahaLeadRads);
    const f1 = getOrbitBodyFrame(kind, index, 1, sun1Angle, nakBaseAngle, grahaLeadRads);
    const a0 = f0.refAngle + f0.localAngle;
    const a1 = f1.refAngle + f1.localAngle;
    const d0 =
      (f0.r * Math.cos(a0) - camera.position.x) ** 2 +
      (f0.r * Math.sin(a0) - camera.position.z) ** 2;
    const d1 =
      (f1.r * Math.cos(a1) - camera.position.x) ** 2 +
      (f1.r * Math.sin(a1) - camera.position.z) ** 2;
    return d0 <= d1 ? 0 : 1;
  };

  const getNearestRahuKetuPair = (
    rk: RahuKetuKind,
    sun1Angle: number,
    unwrappedTithi: number,
    parvaRahuLeadRad: number,
    ketuLeadRad: number
  ): MoonPair => {
    const moon1Angle = sun1Angle - (unwrappedTithi / 30) * Math.PI;
    const a0 =
      rk === "dinaRahu"
        ? moon1Angle
        : rk === "parvaRahu"
        ? moon1Angle + parvaRahuLeadRad
        : sun1Angle + ketuLeadRad;
    const a1 = a0 + Math.PI;
    const d0 =
      (midRingR * Math.cos(a0) - camera.position.x) ** 2 +
      (midRingR * Math.sin(a0) - camera.position.z) ** 2;
    const d1 =
      (midRingR * Math.cos(a1) - camera.position.x) ** 2 +
      (midRingR * Math.sin(a1) - camera.position.z) ** 2;
    return d0 <= d1 ? 0 : 1;
  };

  const isSameTrack = (a: TrackTarget, b: TrackTarget): boolean => {
    if (a === b) return true;
    if (typeof a === "object" && typeof b === "object") {
      if (a.kind !== b.kind || a.pair !== b.pair) return false;
      if (a.kind === "rahuKetu" && b.kind === "rahuKetu") return a.rk === b.rk;
      if (a.kind === "nak" && b.kind === "nak") return a.index === b.index;
      if (a.kind === "graha" && b.kind === "graha") return a.index === b.index;
    }
    return false;
  };

  const wrapAnglePi = (a: number): number =>
    ((((a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;

  const getBaseDist = (target: TrackTarget, trueScale: boolean): number => {
    if (typeof target === "object" && target.kind === "nak") {
      return trueScale ? 0.00115 : 0.055;
    }
    if (typeof target === "object" && target.kind === "graha") {
      const g = GRAHA_DATA[target.index];
      const sizeRatio = g.trueR / NAKSHATRA_TRUE_R;
      return trueScale ? g.trueR / GRAHA_APPARENT_RATIO : 0.068 * sizeRatio;
    }
    if (typeof target === "object" && target.kind === "rahuKetu") {
      const isKetu = target.rk === "ketu";
      const ratio = isKetu
        ? 0.16 / SUN_AUTO_MIN_R
        : 0.185 / (SUN_AUTO_MIN_R * MOON_TO_SUN_RATIO);
      const trueR = isKetu ? KETU_TRUE_R : RAHU_TRUE_R;
      const autoR = isKetu
        ? SUN_AUTO_MIN_R * (KETU_TRUE_R / SUN_TRUE_R)
        : SUN_AUTO_MIN_R * MOON_TO_SUN_RATIO * (RAHU_TRUE_R / MOON_TRUE_R);
      // Frame the full ardha-golakara hemisphere and nearby host cleanly with Auto <-> True 1:1 parity
      return (trueScale ? trueR : autoR) * ratio * 1.18;
    }
    if (target === "moon1" || target === "moon2") {
      return trueScale ? 0.00331 : 0.185;
    }
    return trueScale ? 0.00286 : 0.16;
  };

  const getSunCenterY = (dist: number, by: number, trueScale: boolean): number => {
    if (trueScale) return by + SUN_TRUE_R * 0.75;
    const scale = THREE.MathUtils.clamp(dist * 0.0046, SUN_AUTO_MIN_R, SUN_AUTO_MAX_R);
    const closeMask = 1.0 - THREE.MathUtils.smoothstep(scale, 0.022, 0.055);
    const yOffset = scale * closeMask;
    return by + yOffset - scale * 0.25;
  };

  const getMoonCenterY = (dist: number, by: number, trueScale: boolean): number => {
    if (trueScale) return by + MOON_TRUE_R * 0.75;
    const sunAuto = THREE.MathUtils.clamp(dist * 0.0046, SUN_AUTO_MIN_R, SUN_AUTO_MAX_R);
    const moonScale = sunAuto * MOON_TO_SUN_RATIO;
    const baseY = Math.max(MOON_Y, SUN_Y + sunAuto * 0.59 + 0.04 + sunAuto * 0.12);
    return baseY + moonScale * 0.75;
  };

  const getNakCenterY = (
    bx: number,
    bz: number,
    camX: number,
    camY: number,
    camZ: number,
    trueScale: boolean
  ): number => {
    if (trueScale) return NAKSHATRA_Y + NAKSHATRA_TRUE_R * 0.6;
    const camR = Math.hypot(camX, camZ);
    const ringDist = Math.hypot(camR - midRingR, camY - NAKSHATRA_Y);
    const ringSunAuto = THREE.MathUtils.clamp(ringDist * 0.0046, SUN_AUTO_MIN_R, SUN_AUTO_MAX_R);
    const ringMoonAuto = ringSunAuto * MOON_TO_SUN_RATIO;
    const ringMoonBaseY = Math.max(
      MOON_Y,
      SUN_Y + ringSunAuto * 0.59 + 0.04 + ringSunAuto * 0.12
    );
    const farLift = THREE.MathUtils.smoothstep(ringDist, 2.5, 14.0);
    const liftedY = Math.max(NAKSHATRA_Y, ringMoonBaseY + ringMoonAuto * 1.59 + 0.025);
    const sharedBaseY = THREE.MathUtils.lerp(NAKSHATRA_Y, liftedY, farLift);
    const d = Math.hypot(camX - bx, camY - sharedBaseY, camZ - bz);
    const nakScale = THREE.MathUtils.clamp(d * 0.00135, 0.006, 0.19);
    return sharedBaseY + nakScale * 0.6;
  };

  const getGrahaCenterY = (
    grahaIndex: number,
    bx: number,
    bz: number,
    camX: number,
    camY: number,
    camZ: number,
    trueScale: boolean
  ): number => {
    const g = GRAHA_DATA[grahaIndex];
    const baseY = computeGrahaBaseY(g.altY, camX, camY, camZ, trueScale);
    if (trueScale) return baseY + g.trueR * 0.6;
    const d = Math.hypot(camX - bx, camY - baseY, camZ - bz);
    const sizeRatio = g.trueR / NAKSHATRA_TRUE_R;
    const refAuto = THREE.MathUtils.clamp(d * 0.0016, GRAHA_AUTO_REF_MIN_R, GRAHA_AUTO_REF_MAX_R);
    return baseY + refAuto * sizeRatio * 0.6;
  };

  const update = (
    kin: SolarKinematics,
    lunarKin: LunarKinematics,
    trackTarget: TrackTarget,
    trueDiscScale: boolean,
    nakBaseAngle = 0,
    dt = 0.016,
    grahaLeadRads: number[] = [],
    unwrappedTithi = 15,
    parvaRahuLeadRad = PARVA_RAHU_INIT_LEAD_RAD,
    ketuLeadRad = KETU_INIT_LEAD_RAD
  ): number => {
    let suppressDampingThisFrame = false;
    const isTracking = trackTarget !== "none";
    const isNak = typeof trackTarget === "object" && trackTarget.kind === "nak";
    const isGraha = typeof trackTarget === "object" && trackTarget.kind === "graha";
    const isRahuKetu = typeof trackTarget === "object" && trackTarget.kind === "rahuKetu";
    const isOrbitBody = isNak || isGraha;
    const isMoon = trackTarget === "moon1" || trackTarget === "moon2";

    // Disable zoomToCursor while tracking so scrolling never drifts the pivot off the tracked body
    controls.zoomToCursor = !isTracking;
    controls.minDistance = !isTracking
      ? 0.0008
      : trueDiscScale
      ? isGraha
        ? 0.00025
        : isRahuKetu
        ? 0.00075
        : 0.0005
      : isGraha
      ? 0.009
      : isNak
      ? 0.016
      : 0.052;

    if (isTracking) {
      transition.active = false;
      const targetChanged = !isSameTrack(activeTrack, trackTarget);
      const scaleChanged = prevTrackTrueScale !== trueDiscScale;

      if (!isOrbitBody || scaleChanged) {
        orbitTravel.active = false;
      }

      // 1. Resolve the tracked destination body's exact position and rotating frame
      let destX: number;
      let destZ: number;
      let destBaseY: number;
      let destAngle: number;
      let refAngle = kin.sun1Angle;

      if (isOrbitBody) {
        const frame = getOrbitBodyFrame(
          trackTarget.kind,
          trackTarget.index,
          trackTarget.pair,
          kin.sun1Angle,
          nakBaseAngle,
          grahaLeadRads
        );
        refAngle = frame.refAngle;
        const targetR = frame.r;
        const destAltY = frame.altY;
        const targetLocal = frame.localAngle;
        const endCenterOffY = getOrbitBodyCloseOffY(
          trackTarget.kind,
          trackTarget.index,
          trueDiscScale
        );

        if (targetChanged) {
          const curTargetR = Math.hypot(controls.target.x, controls.target.z);
          const camR = Math.hypot(camera.position.x, camera.position.z);
          const nearOrbit =
            curTargetR >= 45 && camR >= 42 && Math.abs(camera.position.y - NAKSHATRA_Y) < 8;

          if (
            typeof activeTrack === "object" &&
            (activeTrack.kind === "nak" || activeTrack.kind === "graha") &&
            !scaleChanged &&
            nearOrbit
          ) {
            // Switch between Nakshatras, Grahas, or 180-deg twins along the shortest circular Vithi arc
            const wasMidFlight = orbitTravel.active;
            const curWorldAngle = wasMidFlight
              ? orbitTravel.lastRefAngle + orbitTravel.curLocal
              : hasPrevBody
              ? prevBodyAngle
              : Math.atan2(controls.target.z, controls.target.x);
            const curLocal = curWorldAngle - refAngle;
            const startR = wasMidFlight
              ? orbitTravel.curR
              : hasPrevBody
              ? Math.hypot(prevBodyPos.x, prevBodyPos.z)
              : curTargetR;
            const startAltY = wasMidFlight
              ? orbitTravel.curAltY
              : activeTrack.kind === "nak"
              ? 884
              : GRAHA_DATA[activeTrack.index].altY;
            const startCenterOffY = wasMidFlight
              ? orbitTravel.curCenterOffY
              : getOrbitBodyCloseOffY(activeTrack.kind, activeTrack.index, trueDiscScale);

            const deltaLocal = wrapAnglePi(targetLocal - curLocal);
            const dir = deltaLocal < -0.0001 ? -1 : 1;

            const rHx = Math.cos(curWorldAngle);
            const rHz = Math.sin(curWorldAngle);
            const tHx = dir * -Math.sin(curWorldAngle);
            const tHz = dir * Math.cos(curWorldAngle);

            const startPivotX = startR * rHx;
            const startPivotZ = startR * rHz;
            const startPivotY =
              computeGrahaBaseY(
                startAltY,
                camera.position.x,
                camera.position.y,
                camera.position.z,
                trueDiscScale
              ) + startCenterOffY;

            // Anchor takeoff offset to the true orbit pivot if already mid-flight (avoids look-ahead jump)
            const ox = camera.position.x - startPivotX;
            const oy = camera.position.y - startPivotY;
            const oz = camera.position.z - startPivotZ;

            orbitTravel.startOffRad = ox * rHx + oz * rHz;
            orbitTravel.startOffTan = ox * tHx + oz * tHz;
            orbitTravel.startOffUp = oy;

            startTargetOff.set(
              controls.target.x - startPivotX,
              controls.target.y - startPivotY,
              controls.target.z - startPivotZ
            );

            const arcDeg = Math.abs(deltaLocal) * (180 / Math.PI);
            const radDist = Math.abs(targetR - startR);

            orbitTravel.active = true;
            orbitTravel.elapsed = 0;
            orbitTravel.duration = THREE.MathUtils.clamp(
              1.15 + (arcDeg / 90) * 2.1 + radDist * 0.35,
              1.2,
              4.4
            );
            orbitTravel.startLocal = curLocal;
            orbitTravel.deltaLocal = deltaLocal;
            orbitTravel.curLocal = curLocal;
            orbitTravel.lastRefAngle = refAngle;
            orbitTravel.startR = startR;
            orbitTravel.endR = targetR;
            orbitTravel.curR = startR;
            orbitTravel.startAltY = startAltY;
            orbitTravel.endAltY = destAltY;
            orbitTravel.curAltY = startAltY;
            orbitTravel.startCenterOffY = startCenterOffY;
            orbitTravel.endCenterOffY = endCenterOffY;
            orbitTravel.curCenterOffY = startCenterOffY;
            orbitTravel.dir = dir;
            approaching = false;
          } else {
            orbitTravel.active = false;
            approaching = true;
          }
        }

        destAngle = refAngle + targetLocal;
        destX = targetR * Math.cos(destAngle);
        destZ = targetR * Math.sin(destAngle);
        destBaseY = destAltY / 1000;
      } else if (isRahuKetu) {
        if (targetChanged) {
          approaching = true;
        }
        computeRahuKetuPlacement(
          trackTarget.rk,
          trackTarget.pair,
          kin,
          lunarKin,
          unwrappedTithi,
          parvaRahuLeadRad,
          ketuLeadRad,
          camera.position.x,
          camera.position.y,
          camera.position.z,
          trueDiscScale,
          tmpRk
        );
        destX = tmpRk.x;
        destZ = tmpRk.z;
        destBaseY = tmpRk.centerY;
        destAngle = tmpRk.hostAngle;
      } else {
        if (targetChanged) {
          approaching = true;
        }
        const bodyPos =
          trackTarget === "sun1"
            ? kin.sun1Pos
            : trackTarget === "sun2"
            ? kin.sun2Pos
            : trackTarget === "moon1"
            ? lunarKin.moon1Pos
            : lunarKin.moon2Pos;
        destX = bodyPos.x;
        destZ = bodyPos.z;
        destBaseY = bodyPos.y;
        destAngle =
          trackTarget === "sun1"
            ? kin.sun1Angle
            : trackTarget === "sun2"
            ? kin.sun2Angle
            : trackTarget === "moon1"
            ? lunarKin.moon1Angle
            : lunarKin.moon2Angle;
      }

      const baseDist = getBaseDist(trackTarget, trueDiscScale);

      // 2. Seamless Auto <-> True 1:1 toggle while already tracking the same body
      if (scaleChanged && !targetChanged && hasPrevBody) {
        const oldBaseDist = getBaseDist(trackTarget, prevTrackTrueScale);
        const dAngle = wrapAnglePi(destAngle - prevBodyAngle);
        relVec.subVectors(camera.position, prevBodyPos).applyAxisAngle(Y_AXIS, -dAngle);
        const oldDist = relVec.length();
        if (oldDist > 1e-6) {
          relVec.divideScalar(oldDist);
        } else {
          relVec.set(Math.cos(destAngle), isRahuKetu ? -0.35 : 0.25, Math.sin(destAngle)).normalize();
        }

        const zoomFactor = THREE.MathUtils.clamp(oldDist / oldBaseDist, 0.55, 4.0);
        const newDist = Math.max(controls.minDistance * 1.05, baseDist * zoomFactor);

        if (isRahuKetu) {
          const anchor = getRahuKetuAnchor(
            trackTarget.rk,
            trackTarget.pair,
            kin,
            lunarKin,
            parvaRahuLeadRad,
            ketuLeadRad
          );
          computeRahuKetuPlacement(
            trackTarget.rk,
            trackTarget.pair,
            kin,
            lunarKin,
            unwrappedTithi,
            parvaRahuLeadRad,
            ketuLeadRad,
            anchor.x + relVec.x * newDist,
            anchor.y + relVec.y * newDist,
            anchor.z + relVec.z * newDist,
            trueDiscScale,
            tmpRkLand
          );
          curBodyPos.set(tmpRkLand.x, tmpRkLand.centerY, tmpRkLand.z);
          destAngle = tmpRkLand.hostAngle;
        } else {
          const cx = destX + relVec.x * newDist;
          const cy = destBaseY + relVec.y * newDist;
          const cz = destZ + relVec.z * newDist;
          const newCenterY = isNak
            ? getNakCenterY(destX, destZ, cx, cy, cz, trueDiscScale)
            : isGraha
            ? getGrahaCenterY(trackTarget.index, destX, destZ, cx, cy, cz, trueDiscScale)
            : isMoon
            ? getMoonCenterY(newDist, destBaseY, trueDiscScale)
            : getSunCenterY(newDist, destBaseY, trueDiscScale);
          curBodyPos.set(destX, newCenterY, destZ);
        }

        controls.target.copy(curBodyPos);
        camera.position.copy(curBodyPos).addScaledVector(relVec, newDist);
        suppressDampingThisFrame = true;
        approaching = false;
      } else {
        const camToDest = Math.hypot(
          camera.position.x - destX,
          camera.position.y - destBaseY,
          camera.position.z - destZ
        );
        const destCenterY = isNak
          ? getNakCenterY(
              destX,
              destZ,
              camera.position.x,
              camera.position.y,
              camera.position.z,
              trueDiscScale
            )
          : isGraha
          ? getGrahaCenterY(
              trackTarget.index,
              destX,
              destZ,
              camera.position.x,
              camera.position.y,
              camera.position.z,
              trueDiscScale
            )
          : isRahuKetu
          ? destBaseY
          : isMoon
          ? getMoonCenterY(camToDest, destBaseY, trueDiscScale)
          : getSunCenterY(camToDest, destBaseY, trueDiscScale);

        curBodyPos.set(destX, destCenterY, destZ);

        // 3. Execute the active tracking motion mode
        if (isOrbitBody && orbitTravel.active) {
          suppressDampingThisFrame = true;
          orbitTravel.elapsed += Math.min(Math.max(dt, 0.001), 0.05);
          const u = Math.min(1, orbitTravel.elapsed / orbitTravel.duration);
          const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
          const smoothU = u * u * (3 - 2 * u);
          const cruiseBlend = Math.pow(Math.sin(u * Math.PI), 0.72);

          const curLocal = orbitTravel.startLocal + orbitTravel.deltaLocal * ease;
          const curR = orbitTravel.startR + (orbitTravel.endR - orbitTravel.startR) * ease;
          const curAltY = orbitTravel.startAltY + (orbitTravel.endAltY - orbitTravel.startAltY) * ease;
          const curCenterOffY =
            orbitTravel.startCenterOffY +
            (orbitTravel.endCenterOffY - orbitTravel.startCenterOffY) * ease;

          orbitTravel.curLocal = curLocal;
          orbitTravel.curR = curR;
          orbitTravel.curAltY = curAltY;
          orbitTravel.curCenterOffY = curCenterOffY;
          orbitTravel.lastRefAngle = refAngle;

          const worldAngle = u >= 1 ? destAngle : refAngle + curLocal;
          const rHx = Math.cos(worldAngle);
          const rHz = Math.sin(worldAngle);
          const tHx = orbitTravel.dir * -Math.sin(worldAngle);
          const tHz = orbitTravel.dir * Math.cos(worldAngle);

          const px = u >= 1 ? destX : curR * rHx;
          const pz = u >= 1 ? destZ : curR * rHz;
          const py =
            computeGrahaBaseY(
              curAltY,
              camera.position.x,
              camera.position.y,
              camera.position.z,
              trueDiscScale
            ) + curCenterOffY;

          const arcRad = Math.abs(orbitTravel.deltaLocal);
          const cruiseUp = trueDiscScale
            ? 0.0028 + Math.min(0.003, arcRad * 0.002)
            : 0.075 + Math.min(0.11, arcRad * 0.09);
          const cruiseTan = -cruiseUp * 1.45;
          const cruiseRad = cruiseUp * 0.35;

          const endTan = -baseDist * 0.82;
          const endRad = baseDist * 0.56;
          const endUp = baseDist * 0.30;

          const baseOffRad = orbitTravel.startOffRad + (endRad - orbitTravel.startOffRad) * smoothU;
          const baseOffTan = orbitTravel.startOffTan + (endTan - orbitTravel.startOffTan) * smoothU;
          const baseOffUp = orbitTravel.startOffUp + (endUp - orbitTravel.startOffUp) * smoothU;

          let offRad = baseOffRad + (cruiseRad - baseOffRad) * cruiseBlend;
          const offTan = baseOffTan + (cruiseTan - baseOffTan) * cruiseBlend;
          const offUp = baseOffUp + (cruiseUp - baseOffUp) * cruiseBlend;

          const minHoriz = baseDist * 0.9;
          if (Math.hypot(offRad, offTan) < minHoriz) {
            const push = Math.sqrt(Math.max(0, minHoriz * minHoriz - offTan * offTan));
            offRad = (offRad >= 0 ? 1 : -1) * push;
          }

          // Aim forward along the curving orbit during cruise (~2 deg level gaze)
          const endLocal = orbitTravel.startLocal + orbitTravel.deltaLocal;
          const remRad = Math.abs(endLocal - curLocal);
          const lookAheadRad = Math.min(remRad, Math.min(Math.max(arcRad * 0.45, 0.008), 0.045));
          const aheadWorld = refAngle + curLocal + orbitTravel.dir * lookAheadRad;
          const aheadFrac = Math.min(1, ease + lookAheadRad / Math.max(arcRad, 1e-4));
          const aheadR = orbitTravel.startR + (orbitTravel.endR - orbitTravel.startR) * aheadFrac;
          const aheadX = aheadR * Math.cos(aheadWorld);
          const aheadZ = aheadR * Math.sin(aheadWorld);

          const panDecay = 1 - smoothU;
          const baseTx = px + startTargetOff.x * panDecay;
          const baseTy = py + startTargetOff.y * panDecay;
          const baseTz = pz + startTargetOff.z * panDecay;

          camera.position.set(
            px + rHx * offRad + tHx * offTan,
            py + offUp,
            pz + rHz * offRad + tHz * offTan
          );
          controls.target.set(
            baseTx + (aheadX - baseTx) * cruiseBlend,
            baseTy + (py - baseTy) * cruiseBlend,
            baseTz + (aheadZ - baseTz) * cruiseBlend
          );

          if (u >= 1) {
            const exactLandY = destBaseY + orbitTravel.endCenterOffY;
            curBodyPos.set(destX, exactLandY, destZ);
            controls.target.copy(curBodyPos);
            camera.position.set(
              destX + rHx * endRad + tHx * endTan,
              exactLandY + endUp,
              destZ + rHz * endRad + tHz * endTan
            );
            orbitTravel.active = false;
            approaching = false;
          }
        } else {
          // Carry the camera in the body's rotating reference frame so user angle/pan/zoom stay locked
          if (!targetChanged && hasPrevBody) {
            const dAngle = wrapAnglePi(destAngle - prevBodyAngle);

            relVec.subVectors(camera.position, prevBodyPos).applyAxisAngle(Y_AXIS, -dAngle);
            camera.position.copy(curBodyPos).add(relVec);

            relVec.subVectors(controls.target, prevBodyPos).applyAxisAngle(Y_AXIS, -dAngle);
            controls.target.copy(curBodyPos).add(relVec);
          }

          if (approaching) {
            if (isRahuKetu) {
              const anchor = getRahuKetuAnchor(
                trackTarget.rk,
                trackTarget.pair,
                kin,
                lunarKin,
                parvaRahuLeadRad,
                ketuLeadRad
              );
              computeRahuKetuPlacement(
                trackTarget.rk,
                trackTarget.pair,
                kin,
                lunarKin,
                unwrappedTithi,
                parvaRahuLeadRad,
                ketuLeadRad,
                anchor.x + Math.cos(destAngle) * (baseDist * 0.92),
                anchor.y - baseDist * 0.36,
                anchor.z + Math.sin(destAngle) * (baseDist * 0.92),
                trueDiscScale,
                tmpRkLand
              );
              // Approach from slightly below-outside so the full bowl & Candra/Surya occultation read clearly
              desiredTarget.set(tmpRkLand.x, tmpRkLand.centerY, tmpRkLand.z);
              desiredCam.set(
                tmpRkLand.x + Math.cos(tmpRkLand.hostAngle) * (baseDist * 0.92),
                tmpRkLand.centerY - baseDist * 0.36,
                tmpRkLand.z + Math.sin(tmpRkLand.hostAngle) * (baseDist * 0.92)
              );
            } else {
              const landY = isOrbitBody
                ? destBaseY + getOrbitBodyCloseOffY(trackTarget.kind, trackTarget.index, trueDiscScale)
                : isMoon
                ? getMoonCenterY(baseDist, destBaseY, trueDiscScale)
                : getSunCenterY(baseDist, destBaseY, trueDiscScale);

              desiredTarget.set(destX, landY, destZ);

              if (isOrbitBody) {
                const rHx = Math.cos(destAngle);
                const rHz = Math.sin(destAngle);
                const tHx = -Math.sin(destAngle);
                const tHz = Math.cos(destAngle);
                desiredCam.set(
                  destX + rHx * (baseDist * 0.56) - tHx * (baseDist * 0.82),
                  landY + baseDist * 0.30,
                  destZ + rHz * (baseDist * 0.56) - tHz * (baseDist * 0.82)
                );
              } else {
                desiredCam.set(
                  destX + Math.cos(destAngle) * baseDist,
                  landY + baseDist * 0.24,
                  destZ + Math.sin(destAngle) * baseDist
                );
              }
            }

            const snapDist = trueDiscScale ? 0.00001 : 0.0006;
            if (
              camera.position.distanceTo(desiredCam) < snapDist &&
              controls.target.distanceTo(desiredTarget) < snapDist
            ) {
              camera.position.copy(desiredCam);
              controls.target.copy(desiredTarget);
              approaching = false;
            } else {
              camera.position.lerp(desiredCam, 0.14);
              controls.target.lerp(desiredTarget, 0.18);

              // Skirt around Meru's r = 5.0 BU base when flying across the continent
              const rXZ = Math.hypot(camera.position.x, camera.position.z);
              if (camera.position.y < 100 && rXZ < 7.0) {
                if (rXZ > 0.001) {
                  const push = 7.0 / rXZ;
                  camera.position.x *= push;
                  camera.position.z *= push;
                } else {
                  camera.position.x = -Math.sin(destAngle) * 7.0;
                  camera.position.z = Math.cos(destAngle) * 7.0;
                }
              }
            }
          }
        }
      }

      activeTrack = trackTarget;
      prevTrackTrueScale = trueDiscScale;
      prevBodyPos.copy(curBodyPos);
      prevBodyAngle = destAngle;
      hasPrevBody = true;
    } else {
      activeTrack = "none";
      approaching = false;
      orbitTravel.active = false;
      hasPrevBody = false;

      if (transition.active) {
        camera.position.lerp(transition.pos, 0.085);
        controls.target.lerp(transition.target, 0.085);
        if (
          camera.position.distanceTo(transition.pos) < 0.0012 &&
          controls.target.distanceTo(transition.target) < 0.0012
        ) {
          camera.position.copy(transition.pos);
          controls.target.copy(transition.target);
          transition.active = false;
        }
      }
    }

    if (suppressDampingThisFrame) {
      const prevDamp = controls.enableDamping;
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = prevDamp;
    } else {
      controls.update();
    }

    const camDist = camera.position.distanceTo(controls.target);
    const nearestLum = Math.min(
      camera.position.distanceTo(kin.sun1Pos),
      camera.position.distanceTo(kin.sun2Pos),
      camera.position.distanceTo(lunarKin.moon1Pos),
      camera.position.distanceTo(lunarKin.moon2Pos)
    );
    const minNear =
      camDist < 0.015 ? 0.00004 : nearestLum < 0.03 || camDist < 0.03 ? 0.00008 : 0.0015;
    const desiredNear = THREE.MathUtils.clamp(
      Math.min(camDist * 0.015, Math.abs(camera.position.y) * 0.25, nearestLum * 0.15),
      minNear,
      0.35
    );
    if (Math.abs(camera.near - desiredNear) / camera.near > 0.08) {
      camera.near = desiredNear;
      camera.updateProjectionMatrix();
    }

    return camDist;
  };

  const dispose = () => {
    controls.removeEventListener("start", onStart);
    controls.dispose();
  };

  return { controls, goToPreset, getNearestPair, getNearestRahuKetuPair, update, dispose };
}