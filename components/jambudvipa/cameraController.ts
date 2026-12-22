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
  computeSunAutoScale,
  lunarVithiToRadius,
} from "./simulationClock";
import type {
  CameraPreset,
  LunarKinematics,
  MoonPair,
  RahuKetuKind,
  RahuKetuPlacement,
  SolarKinematics,
  TrackAngle,
  TrackTarget,
} from "./types";

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const GRAHA_APPARENT_RATIO = GRAHA_AUTO_REF_MIN_R / 0.068; // ~0.1103 -> matches Auto <-> True 1:1 size
const POV_PIVOT_DIST = 0.001;
const ORBIT_DEFAULT_FOV = 40;
export const POV_DEFAULT_FOV = 50; // Natural human-eye field of view on the ground
const POV_MIN_FOV = 1.5; // Elevated POV zoom floor (e.g., Meru Summit)
const POV_ZENITH_MIN_FOV_AUTO = 0.65; // Auto Moon (~0.61 deg) fills ~94% & Sun (~0.53 deg) ~82% of height
const POV_ZENITH_MIN_FOV_TRUE = 0.15; // Lets the 0.06 deg True 1:1 Sun/Moon be inspected from ~800-878 Y below
const POV_MAX_FOV = 65;
const POV_FAR_PLANE = 600; // Covers sky dome (500 BU), Jambudvipa & Lavana with tight depth precision
const ORBIT_FAR_PLANE = 4500;
const POV_ZENITH_NEAR = 0.1; // ~4e-7 BU depth step at 0.8-0.88 BU -> zero z-fighting with Rahu/Ketu
const POV_ZENITH_TILT_RAD = 0.00005; // ~0.0029 deg offset avoids OrbitControls gimbal lock while keeping 0.15 deg centered
const POV_MAX_POLAR = Math.PI - 0.00001; // Allows looking virtually straight up without clamping POV_ZENITH_TILT_RAD
const POV_GAZE_DRAG_THRESHOLD_PX = 8;

export type PovGazeTarget = "none" | "sun1" | "sun2" | "moon1" | "moon2";
export type PovZenithBody = "none" | "sun1" | "sun2" | "moon1" | "moon2";

export type PovEnterOptions = {
  fov?: number;
  gaze?: PovGazeTarget;
  zenithLock?: PovZenithBody;
  instant?: boolean;
};

export type CameraControllerCallbacks = {
  onTrackAngleChange?: (angle: TrackAngle | null) => void;
  onPovChange?: (active: boolean) => void;
  onPovFovChange?: (fov: number) => void;
  onPovGazeChange?: (gaze: PovGazeTarget) => void;
  onPovZenithLockChange?: (body: PovZenithBody) => void;
  onPovUserDrag?: () => void;
  onAutoRotateChange?: (active: boolean) => void;
};

export type CameraController = {
  controls: OrbitControls;
  goToPreset: (preset: CameraPreset) => void;
  enterPovAt: (
    pos: [number, number, number],
    lookAt: [number, number, number],
    options?: PovEnterOptions
  ) => void;
  panPovTo: (lookAt: [number, number, number], durationSec?: number) => void;
  exitPov: () => void;
  setPovGaze: (gaze: PovGazeTarget) => void;
  setPovZenithLock: (body: PovZenithBody) => void;
  setPovFov: (fov: number) => void;
  setTrackAngle: (angle: TrackAngle) => void;
  setAutoRotate: (enabled: boolean) => void;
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
    ketuLeadRad?: number,
    groundRealSky?: boolean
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

function getTrackCamOffset(
  angle: TrackAngle,
  isOrbitBody: boolean,
  isRahuKetu: boolean,
  baseDist: number
): { r: number; t: number; up: number } {
  switch (angle) {
    case "top":
      return { r: baseDist * 0.28, t: 0, up: baseDist * 0.96 };
    case "under":
      return {
        r: baseDist * (isRahuKetu ? 0.25 : 0.28),
        t: 0,
        up: -baseDist * (isRahuKetu ? 1.02 : 1.15),
      };
    case "ahead":
      return { r: baseDist * 0.16, t: -baseDist * 0.98, up: baseDist * 0.18 };
    case "meru":
      return { r: baseDist * 0.96, t: baseDist * 0.22, up: baseDist * 0.18 };
    case "default":
    default:
      if (isRahuKetu) return { r: baseDist * 0.92, t: 0, up: -baseDist * 0.36 };
      if (isOrbitBody) return { r: baseDist * 0.56, t: -baseDist * 0.82, up: baseDist * 0.3 };
      return { r: baseDist, t: 0, up: baseDist * 0.24 };
  }
}

// Compute the glowing underside center of a Sun or Moon so ground POV head-tracking
// stays dead-center on the actual 3D hemisphere and any Rahu/Ketu sitting right underneath it.
function resolvePovGazePos(
  gaze: Exclude<PovGazeTarget, "none">,
  kin: SolarKinematics,
  lunarKin: LunarKinematics,
  eyePos: THREE.Vector3,
  trueScale: boolean,
  groundRealSky: boolean,
  out: THREE.Vector3
): THREE.Vector3 {
  const isSun = gaze === "sun1" || gaze === "sun2";
  const basePos =
    gaze === "sun1"
      ? kin.sun1Pos
      : gaze === "sun2"
      ? kin.sun2Pos
      : gaze === "moon1"
      ? lunarKin.moon1Pos
      : lunarKin.moon2Pos;
  const dist = eyePos.distanceTo(basePos);
  const sunAuto = computeSunAutoScale(dist, groundRealSky);

  if (isSun) {
    const scale = trueScale ? SUN_TRUE_R : sunAuto;
    const closeMask = 1.0 - THREE.MathUtils.smoothstep(sunAuto, 0.022, 0.055);
    const deckY = SUN_Y + (trueScale ? scale : scale * closeMask);
    return out.set(basePos.x, deckY - scale * 0.45, basePos.z);
  }

  const scale = trueScale ? MOON_TRUE_R : sunAuto * MOON_TO_SUN_RATIO;
  const baseY = trueScale
    ? MOON_Y
    : Math.max(MOON_Y, SUN_Y + sunAuto * 0.59 + 0.04 + sunAuto * 0.12);
  const deckY = baseY + scale;
  return out.set(basePos.x, deckY - scale * 0.45, basePos.z);
}

// Clamp gaze direction slightly away from exact zenith/nadir so OrbitControls never gimbal-flips
function clampGazeDir(dir: THREE.Vector3): THREE.Vector3 {
  const maxAbsY = Math.cos(POV_ZENITH_TILT_RAD);
  if (Math.abs(dir.y) > maxAbsY) {
    const horiz = Math.hypot(dir.x, dir.z);
    const targetHoriz = Math.sqrt(1 - maxAbsY * maxAbsY);
    if (horiz > 1e-6) {
      dir.x *= targetHoriz / horiz;
      dir.z *= targetHoriz / horiz;
    } else {
      dir.x = 0;
      dir.z = targetHoriz; // Outward South -> local North (Meru) at screen top
    }
    dir.y = Math.sign(dir.y) * maxAbsY;
  }
  return dir;
}

function makeEmptyRkPlacement(): RahuKetuPlacement {
  return { x: 0, topY: 0, centerY: 0, z: 0, scale: 0, hostAngle: 0, cover: 0 };
}

// Keeps the 0 deg straight-up camera above Kulacala plateaus, Vijayardha, Jagati wall,
// and Lavana Samudra's rising ocean dome so releasing the lock never leaves you underwater.
export function getZenithGroundY(x: number, z: number, baseY: number): number {
  const r = Math.hypot(x, z);
  const az = Math.abs(z);
  let minY = baseY;
  if (r <= 50.15) {
    if (az >= 16.7 && az <= 33.85) minY = Math.max(minY, 0.44); // Nisadha / Nila (400 Y)
    else if (az >= 41.95 && az <= 46.45) minY = Math.max(minY, 0.24); // Mahahimavan / Rukmi (200 Y)
    else if (az >= 48.3 && az <= 49.6) minY = Math.max(minY, 0.14); // Himavan / Sikhari (100 Y)
    else if (az >= 49.68 && az <= 49.84) minY = Math.max(minY, 0.04); // Vijayardha slope (25 Y)
  }
  if (r >= 49.94 && r <= 50.08) minY = Math.max(minY, 0.02); // Jagati wall (8 Y)
  if (r > 50.0) {
    // Lavana Samudra rises from 0 at r = 50 toward 16,000 Y (16 BU) at r = 150
    const t = Math.min(1, (r - 50.0) / 100.0);
    const oceanH = 16.0 * (2 * t - t * t);
    minY = Math.max(minY, oceanH + 0.06);
  }
  return minY;
}

export function createCameraController(
  camera: THREE.PerspectiveCamera,
  domElement: HTMLElement,
  onUserInterrupt: () => void,
  callbacks: CameraControllerCallbacks = {}
): CameraController {
  camera.position.set(...CAMERA_PRESETS[0].pos);

  const controls = new OrbitControls(camera, domElement);
  controls.target.set(...CAMERA_PRESETS[0].target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.autoRotateSpeed = 0.55;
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

  // Smooth stationary POV pan interpolating yaw = atan2(x, z) directly in [-PI, PI],
  // so panning West (-X) -> East (+X) always sweeps across South (+Z) and never crosses North/Meru.
  const povPan = {
    active: false,
    elapsed: 0,
    duration: 2.0,
    startYaw: 0,
    endYaw: 0,
    startPitch: 0,
    endPitch: 0,
  };

  let activeTrack: TrackTarget = "none";
  let activeTrackAngle: TrackAngle = "default";
  let prevTrackTrueScale = false;
  let lastTrueDiscScale = false;
  let approaching = false;
  let hasPrevBody = false;
  let prevBodyAngle = 0;

  let povMode = false;
  let povArrived = false;
  let povGaze: PovGazeTarget = "none";
  let povZenithLock: PovZenithBody = "none";
  let povTargetFov = ORBIT_DEFAULT_FOV;
  let suppressDampingNextFrame = false;
  let autoRotateEnabled = false;

  // Require an actual >= 8px drag before dropping POV head-tracking, zenith-lock, or auto-pan
  let gazeDragPointerId: number | null = null;
  let gazeDragStartX = 0;
  let gazeDragStartY = 0;

  const povEyePos = new THREE.Vector3();
  let povBaseEyeY = 0;
  const prevBodyPos = new THREE.Vector3();
  const curBodyPos = new THREE.Vector3();
  const relVec = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const tmpEndDir = new THREE.Vector3();
  const tmpGazePos = new THREE.Vector3();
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

  const setPovGazeInternal = (next: PovGazeTarget) => {
    if (povGaze !== next) {
      povGaze = next;
      if (next === "none" && !povPan.active && povZenithLock === "none") {
        gazeDragPointerId = null;
      }
      callbacks.onPovGazeChange?.(next);
    }
  };

  const setPovZenithLockInternal = (next: PovZenithBody) => {
    if (povZenithLock !== next) {
      povZenithLock = next;
      if (next === "none" && !povPan.active && povGaze === "none") {
        gazeDragPointerId = null;
      }
      callbacks.onPovZenithLockChange?.(next);
    }
  };

  const getPovMinFov = (allowTrueZenithFloor = false): number => {
    // Keep the telescope zoom floor active in free-look ground POV so scrolling after dragging never snaps 10x out
    if (povZenithLock === "none" && povEyePos.y >= 1.5) return POV_MIN_FOV;
    return allowTrueZenithFloor || lastTrueDiscScale
      ? POV_ZENITH_MIN_FOV_TRUE
      : POV_ZENITH_MIN_FOV_AUTO;
  };

  const setPovFovInternal = (next: number, allowTrueZenithFloor = false) => {
    const minFov = getPovMinFov(allowTrueZenithFloor);
    const clamped = THREE.MathUtils.clamp(next, minFov, POV_MAX_FOV);
    if (Math.abs(povTargetFov - clamped) > 0.0005) {
      povTargetFov = clamped;
      callbacks.onPovFovChange?.(clamped);
    }
  };

  const setPovInternal = (next: boolean) => {
    if (povMode !== next) {
      povMode = next;
      if (!next) {
        povArrived = false;
        povPan.active = false;
        gazeDragPointerId = null;
        setPovGazeInternal("none");
        setPovZenithLockInternal("none");
        setPovFovInternal(ORBIT_DEFAULT_FOV);
      }
      callbacks.onPovChange?.(next);
    }
  };

  const setAutoRotate = (enabled: boolean) => {
    const next = enabled && !povMode;
    if (autoRotateEnabled !== next) {
      autoRotateEnabled = next;
      callbacks.onAutoRotateChange?.(next);
    }
  };

  const setPovGaze = (gaze: PovGazeTarget) => {
    if (!povMode) return;
    if (gaze !== "none") {
      povPan.active = false;
      setPovZenithLockInternal("none");
    }
    setPovGazeInternal(gaze);
  };

  const setPovZenithLock = (body: PovZenithBody) => {
    if (!povMode) return;
    if (body !== "none") {
      povPan.active = false;
      setPovGazeInternal("none");
    }
    setPovZenithLockInternal(body);
  };

  const setPovFov = (fov: number) => {
    if (!povMode) return;
    // Allow programmatic Auto -> 1:1 switch to set 0.4 deg before the next update() syncs trueDiscScale
    setPovFovInternal(fov, true);
  };

  const panPovTo = (lookAt: [number, number, number], durationSec = 2.0) => {
    if (!povMode) return;
    setPovGazeInternal("none");
    setPovZenithLockInternal("none");

    tmpDir.subVectors(controls.target, povEyePos);
    if (tmpDir.lengthSq() < 1e-10) {
      tmpDir.set(0, 0.1, 1);
    }
    clampGazeDir(tmpDir.normalize());

    tmpEndDir.set(...lookAt).sub(povEyePos);
    if (tmpEndDir.lengthSq() < 1e-10) {
      tmpEndDir.set(1, 0.05, 0);
    }
    clampGazeDir(tmpEndDir.normalize());

    povPan.startYaw = Math.atan2(tmpDir.x, tmpDir.z);
    povPan.endYaw = Math.atan2(tmpEndDir.x, tmpEndDir.z);
    povPan.startPitch = Math.asin(THREE.MathUtils.clamp(tmpDir.y, -1, 1));
    povPan.endPitch = Math.asin(THREE.MathUtils.clamp(tmpEndDir.y, -1, 1));
    povPan.elapsed = 0;
    povPan.duration = Math.max(0.25, durationSec);
    povPan.active = true;
  };

  const onStart = () => {
    transition.active = false;
    approaching = false;
    orbitTravel.active = false;

    // While standing in POV, defer dropping locks until the pointer actually drags >= 8px
    if (!(povMode && povArrived)) {
      if (povGaze !== "none") setPovGazeInternal("none");
      if (povZenithLock !== "none") setPovZenithLockInternal("none");
    }
    if (povMode && !povArrived) {
      setPovInternal(false);
    }
    if (autoRotateEnabled) {
      autoRotateEnabled = false;
      callbacks.onAutoRotateChange?.(false);
    }
    if (activeTrack !== "none") {
      callbacks.onTrackAngleChange?.(null);
    } else {
      onUserInterrupt();
    }
  };
  controls.addEventListener("start", onStart);

  const onPointerDown = (e: PointerEvent) => {
    if (
      povMode &&
      povArrived &&
      (povGaze !== "none" || povPan.active || povZenithLock !== "none") &&
      gazeDragPointerId === null
    ) {
      gazeDragPointerId = e.pointerId;
      gazeDragStartX = e.clientX;
      gazeDragStartY = e.clientY;
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (gazeDragPointerId !== null && e.pointerId === gazeDragPointerId) {
      const distPx = Math.hypot(e.clientX - gazeDragStartX, e.clientY - gazeDragStartY);
      if (distPx >= POV_GAZE_DRAG_THRESHOLD_PX) {
        gazeDragPointerId = null;
        const wasLocked = povGaze !== "none" || povPan.active || povZenithLock !== "none";
        povPan.active = false;
        setPovGazeInternal("none");
        setPovZenithLockInternal("none");
        if (wasLocked) callbacks.onPovUserDrag?.();
      }
    }
  };

  const onPointerUpOrCancel = (e: PointerEvent) => {
    if (gazeDragPointerId !== null && e.pointerId === gazeDragPointerId) {
      gazeDragPointerId = null;
    }
  };

  domElement.addEventListener("pointerdown", onPointerDown);
  domElement.addEventListener("pointermove", onPointerMove);
  domElement.addEventListener("pointerup", onPointerUpOrCancel);
  domElement.addEventListener("pointercancel", onPointerUpOrCancel);

  // Telescope FOV zoom on scroll wheel while standing in POV mode
  const onWheel = (e: WheelEvent) => {
    if (!povMode || !povArrived) return;
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.14 : 1 / 1.14;
    setPovFovInternal(povTargetFov * factor);
  };
  domElement.addEventListener("wheel", onWheel, { passive: false });

  const enterPovAt = (
    pos: [number, number, number],
    lookAt: [number, number, number],
    options: PovEnterOptions = {}
  ) => {
    orbitTravel.active = false;
    approaching = false;
    hasPrevBody = false;
    povPan.active = false;
    activeTrack = "none";
    activeTrackAngle = "default";
    gazeDragPointerId = null;
    callbacks.onTrackAngleChange?.("default");

    if (autoRotateEnabled) {
      autoRotateEnabled = false;
      callbacks.onAutoRotateChange?.(false);
    }

    setPovInternal(true);
    const nextZenith = options.zenithLock ?? "none";
    const nextGaze: PovGazeTarget = nextZenith !== "none" ? "none" : (options.gaze ?? "none");
    // Set eye height and zenithLock before clamping FOV so the ground/zenith floor applies immediately
    povBaseEyeY = pos[1];
    povEyePos.set(
      pos[0],
      nextZenith !== "none" ? getZenithGroundY(pos[0], pos[2], povBaseEyeY) : pos[1],
      pos[2]
    );
    setPovZenithLockInternal(nextZenith);
    setPovGazeInternal(nextGaze);
    setPovFovInternal(options.fov ?? POV_DEFAULT_FOV, options.fov !== undefined);

    transition.pos.copy(povEyePos);
    tmpDir.set(...lookAt).sub(povEyePos);
    if (tmpDir.lengthSq() < 1e-10) {
      tmpDir.set(0, 1, 0);
    }
    clampGazeDir(tmpDir.normalize());
    transition.target.copy(povEyePos).addScaledVector(tmpDir, POV_PIVOT_DIST);

    const instant = options.instant ?? true;
    if (instant) {
      povArrived = true;
      transition.active = false;
      camera.position.copy(povEyePos);
      controls.target.copy(transition.target);
      camera.fov = povTargetFov;
      const distToSurface = Math.min(Math.abs(povEyePos.y), Math.abs(povEyePos.y - 99.015));
      camera.near =
        nextZenith !== "none" || nextGaze !== "none" || povTargetFov < 2.0
          ? POV_ZENITH_NEAR
          : THREE.MathUtils.clamp(distToSurface * 0.28, 0.0005, 0.15);
      camera.far = POV_FAR_PLANE;
      camera.updateProjectionMatrix();
      controls.zoomToCursor = false;
      controls.enableZoom = false;
      controls.enablePan = false;
      controls.rotateSpeed = -0.55 * (povTargetFov / POV_DEFAULT_FOV);
      controls.maxPolarAngle = POV_MAX_POLAR;
      controls.minDistance = POV_PIVOT_DIST * 0.5;
      controls.maxDistance = POV_PIVOT_DIST * 2.0;
      suppressDampingNextFrame = true;
    } else {
      povArrived = false;
      controls.enableZoom = true;
      controls.enablePan = true;
      controls.zoomToCursor = true;
      controls.rotateSpeed = 1.0;
      controls.minDistance = 0.0005;
      controls.maxDistance = 850;
      controls.maxPolarAngle = POV_MAX_POLAR;
      transition.active = true;
    }
  };

  const goToPreset = (preset: CameraPreset) => {
    if (preset.mode === "pov") {
      enterPovAt(preset.pos, preset.target, {
        fov: POV_DEFAULT_FOV,
        gaze: "none",
        zenithLock: "none",
        instant: true,
      });
      return;
    }

    orbitTravel.active = false;
    approaching = false;
    hasPrevBody = false;
    povPan.active = false;
    activeTrack = "none";
    activeTrackAngle = "default";
    callbacks.onTrackAngleChange?.("default");

    setPovInternal(false);
    povArrived = false;

    controls.enableZoom = true;
    controls.enablePan = true;
    controls.zoomToCursor = true;
    controls.rotateSpeed = 1.0;
    controls.minDistance = 0.0008;
    controls.maxDistance = 850;
    controls.maxPolarAngle = Math.PI * 0.96;

    transition.pos.set(...preset.pos);
    transition.target.set(...preset.target);
    transition.active = true;
  };

  const exitPov = () => {
    if (!povMode) return;
    transition.active = false;
    povPan.active = false;
    setPovInternal(false);

    // Move orbit pivot forward along the current gaze so normal orbit feels natural in place
    camera.getWorldDirection(tmpDir);
    controls.target.copy(camera.position).addScaledVector(tmpDir, 1.5);
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.zoomToCursor = true;
    controls.rotateSpeed = 1.0;
    controls.minDistance = 0.0008;
    controls.maxDistance = 850;
    controls.maxPolarAngle = Math.PI * 0.96;
    suppressDampingNextFrame = true;
  };

  const setTrackAngle = (angle: TrackAngle) => {
    if (activeTrack === "none") return;
    activeTrackAngle = angle;
    orbitTravel.active = false;
    approaching = true;
    if (autoRotateEnabled) {
      autoRotateEnabled = false;
      callbacks.onAutoRotateChange?.(false);
    }
    callbacks.onTrackAngleChange?.(angle);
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
    unwrappedTithi = 16,
    parvaRahuLeadRad = PARVA_RAHU_INIT_LEAD_RAD,
    ketuLeadRad = KETU_INIT_LEAD_RAD,
    groundRealSky = false
  ): number => {
    let suppressDampingThisFrame = suppressDampingNextFrame;
    suppressDampingNextFrame = false;

    lastTrueDiscScale = trueDiscScale;
    if (povMode && (povZenithLock !== "none" || povArrived)) {
      const minFov = getPovMinFov();
      if (povTargetFov < minFov) {
        setPovFovInternal(minFov);
      }
    }

    const isTracking = trackTarget !== "none";
    const isNak = typeof trackTarget === "object" && trackTarget.kind === "nak";
    const isGraha = typeof trackTarget === "object" && trackTarget.kind === "graha";
    const isRahuKetu = typeof trackTarget === "object" && trackTarget.kind === "rahuKetu";
    const isOrbitBody = isNak || isGraha;
    const isMoon = trackTarget === "moon1" || trackTarget === "moon2";

    if (isTracking && povMode) {
      setPovInternal(false);
    }

    if (isTracking) {
      controls.zoomToCursor = false;
      controls.enableZoom = true;
      controls.enablePan = true;
      controls.rotateSpeed = 1.0;
      controls.maxPolarAngle = Math.PI * 0.96;
      controls.maxDistance = 850;
      controls.minDistance = trueDiscScale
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

      transition.active = false;
      povPan.active = false;
      const targetChanged = !isSameTrack(activeTrack, trackTarget);
      const scaleChanged = prevTrackTrueScale !== trueDiscScale;

      if (targetChanged) {
        activeTrackAngle = "default";
        callbacks.onTrackAngleChange?.("default");
      }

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
          tmpRk,
          false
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
          relVec
            .set(Math.cos(destAngle), isRahuKetu ? -0.35 : 0.25, Math.sin(destAngle))
            .normalize();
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
            tmpRkLand,
            false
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
          const curAltY =
            orbitTravel.startAltY + (orbitTravel.endAltY - orbitTravel.startAltY) * ease;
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
          const endUp = baseDist * 0.3;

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
          if (!targetChanged && hasPrevBody) {
            const dAngle = wrapAnglePi(destAngle - prevBodyAngle);

            relVec.subVectors(camera.position, prevBodyPos).applyAxisAngle(Y_AXIS, -dAngle);
            camera.position.copy(curBodyPos).add(relVec);

            relVec.subVectors(controls.target, prevBodyPos).applyAxisAngle(Y_AXIS, -dAngle);
            controls.target.copy(curBodyPos).add(relVec);
          }

          if (approaching) {
            const off = getTrackCamOffset(activeTrackAngle, isOrbitBody, isRahuKetu, baseDist);

            if (isRahuKetu) {
              const anchor = getRahuKetuAnchor(
                trackTarget.rk,
                trackTarget.pair,
                kin,
                lunarKin,
                parvaRahuLeadRad,
                ketuLeadRad
              );
              const rHx0 = Math.cos(destAngle);
              const rHz0 = Math.sin(destAngle);
              const tHx0 = -Math.sin(destAngle);
              const tHz0 = Math.cos(destAngle);
              computeRahuKetuPlacement(
                trackTarget.rk,
                trackTarget.pair,
                kin,
                lunarKin,
                unwrappedTithi,
                parvaRahuLeadRad,
                ketuLeadRad,
                anchor.x + rHx0 * off.r + tHx0 * off.t,
                anchor.y + off.up,
                anchor.z + rHz0 * off.r + tHz0 * off.t,
                trueDiscScale,
                tmpRkLand,
                false
              );
              const rHx = Math.cos(tmpRkLand.hostAngle);
              const rHz = Math.sin(tmpRkLand.hostAngle);
              const tHx = -Math.sin(tmpRkLand.hostAngle);
              const tHz = Math.cos(tmpRkLand.hostAngle);
              desiredTarget.set(tmpRkLand.x, tmpRkLand.centerY, tmpRkLand.z);
              desiredCam.set(
                tmpRkLand.x + rHx * off.r + tHx * off.t,
                tmpRkLand.centerY + off.up,
                tmpRkLand.z + rHz * off.r + tHz * off.t
              );
            } else {
              const landY = isOrbitBody
                ? destBaseY +
                  getOrbitBodyCloseOffY(trackTarget.kind, trackTarget.index, trueDiscScale)
                : isMoon
                ? getMoonCenterY(baseDist, destBaseY, trueDiscScale)
                : getSunCenterY(baseDist, destBaseY, trueDiscScale);

              const rHx = Math.cos(destAngle);
              const rHz = Math.sin(destAngle);
              const tHx = -Math.sin(destAngle);
              const tHz = Math.cos(destAngle);

              desiredTarget.set(destX, landY, destZ);
              desiredCam.set(
                destX + rHx * off.r + tHx * off.t,
                landY + off.up,
                destZ + rHz * off.r + tHz * off.t
              );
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

              if (!targetChanged) {
                relVec.subVectors(camera.position, desiredTarget);
                const curD = relVec.length();
                const safeR = Math.max(controls.minDistance * 1.15, baseDist * 0.8);
                if (curD < safeR) {
                  if (curD < 1e-6) {
                    relVec.set(Math.cos(destAngle), 0.2, Math.sin(destAngle));
                  }
                  relVec.normalize().multiplyScalar(safeR);
                  camera.position.copy(desiredTarget).add(relVec);
                }
              }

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
        if (povMode && povGaze !== "none") {
          resolvePovGazePos(
            povGaze,
            kin,
            lunarKin,
            povEyePos,
            trueDiscScale,
            groundRealSky,
            tmpGazePos
          );
          tmpDir.subVectors(tmpGazePos, povEyePos);
          if (tmpDir.lengthSq() > 1e-10) {
            clampGazeDir(tmpDir.normalize());
            transition.target.copy(povEyePos).addScaledVector(tmpDir, POV_PIVOT_DIST);
          }
        }

        camera.position.lerp(transition.pos, 0.085);
        controls.target.lerp(transition.target, 0.085);
        const snap = povMode ? 0.0004 : 0.0012;
        if (
          camera.position.distanceTo(transition.pos) < snap &&
          controls.target.distanceTo(transition.target) < snap
        ) {
          camera.position.copy(transition.pos);
          controls.target.copy(transition.target);
          transition.active = false;
          if (povMode) {
            povArrived = true;
            suppressDampingThisFrame = true;
          }
        }
      }

      if (povMode && povArrived) {
        controls.zoomToCursor = false;
        controls.enableZoom = false;
        controls.enablePan = false;
        // Scale drag speed with telescope FOV so close-up 0.15 deg magnification stays smooth
        controls.rotateSpeed = -0.55 * (camera.fov / POV_DEFAULT_FOV);
        controls.maxPolarAngle = POV_MAX_POLAR;
        controls.minDistance = POV_PIVOT_DIST * 0.5;
        controls.maxDistance = POV_PIVOT_DIST * 2.0;

        if (povZenithLock !== "none") {
          // Stay on the ground (povEyePos.y) directly underneath the active Sun or Moon looking straight up.
          // Tiny outward (South) offset avoids OrbitControls gimbal lock and keeps local North at screen top.
          const bPos =
            povZenithLock === "sun1"
              ? kin.sun1Pos
              : povZenithLock === "sun2"
              ? kin.sun2Pos
              : povZenithLock === "moon1"
              ? lunarKin.moon1Pos
              : lunarKin.moon2Pos;
          const bAngle =
            povZenithLock === "sun1"
              ? kin.sun1Angle
              : povZenithLock === "sun2"
              ? kin.sun2Angle
              : povZenithLock === "moon1"
              ? lunarKin.moon1Angle
              : lunarKin.moon2Angle;
          povEyePos.x = bPos.x;
          povEyePos.y = getZenithGroundY(bPos.x, bPos.z, povBaseEyeY);
          povEyePos.z = bPos.z;
          camera.position.copy(povEyePos);
          const sinT = Math.sin(POV_ZENITH_TILT_RAD);
          const cosT = Math.cos(POV_ZENITH_TILT_RAD);
          tmpDir.set(Math.cos(bAngle) * sinT, cosT, Math.sin(bAngle) * sinT);
          controls.target.copy(povEyePos).addScaledVector(tmpDir, POV_PIVOT_DIST);
          suppressDampingThisFrame = true;
        } else if (povPan.active) {
          povPan.elapsed += Math.min(Math.max(dt, 0.001), 0.05);
          const u = Math.min(1, povPan.elapsed / povPan.duration);
          const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
          const yaw = povPan.startYaw + (povPan.endYaw - povPan.startYaw) * ease;
          const pitch = povPan.startPitch + (povPan.endPitch - povPan.startPitch) * ease;
          const cp = Math.cos(pitch);
          tmpDir.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
          camera.position.copy(povEyePos);
          controls.target.copy(povEyePos).addScaledVector(tmpDir, POV_PIVOT_DIST);
          suppressDampingThisFrame = true;
          if (u >= 1) {
            povPan.active = false;
            if (povGaze === "none" && povZenithLock === "none") gazeDragPointerId = null;
          }
        } else if (povGaze !== "none") {
          resolvePovGazePos(
            povGaze,
            kin,
            lunarKin,
            povEyePos,
            trueDiscScale,
            groundRealSky,
            tmpGazePos
          );
          tmpDir.subVectors(tmpGazePos, povEyePos);
          if (tmpDir.lengthSq() > 1e-10) {
            clampGazeDir(tmpDir.normalize());
            desiredTarget.copy(povEyePos).addScaledVector(tmpDir, POV_PIVOT_DIST);
            camera.position.copy(povEyePos);
            controls.target.lerp(desiredTarget, 0.22);
            controls.target
              .sub(povEyePos)
              .normalize()
              .multiplyScalar(POV_PIVOT_DIST)
              .add(povEyePos);
            suppressDampingThisFrame = true;
          }
        }
      } else {
        controls.zoomToCursor = true;
        controls.enableZoom = true;
        controls.enablePan = true;
        controls.rotateSpeed = 1.0;
        controls.maxPolarAngle = povMode ? POV_MAX_POLAR : Math.PI * 0.96;
        controls.minDistance = 0.0005;
        controls.maxDistance = 850;
      }
    }

    controls.autoRotate =
      autoRotateEnabled && !povMode && !transition.active && !approaching && !orbitTravel.active;

    if (suppressDampingThisFrame) {
      const prevDamp = controls.enableDamping;
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = prevDamp;
    } else {
      controls.update();
    }

    // Pin camera strictly to the standing eye point so looking straight up never dips underground
    if (povMode && povArrived) {
      tmpDir.subVectors(povEyePos, camera.position);
      if (tmpDir.lengthSq() > 0) {
        camera.position.copy(povEyePos);
        controls.target.add(tmpDir);
      }
    }

    const camDist = camera.position.distanceTo(controls.target);
    let projDirty = false;

    const desiredFov = povMode ? povTargetFov : ORBIT_DEFAULT_FOV;
    if (Math.abs(camera.fov - desiredFov) > 0.002) {
      camera.fov += (desiredFov - camera.fov) * 0.18;
      projDirty = true;
    } else if (camera.fov !== desiredFov) {
      camera.fov = desiredFov;
      projDirty = true;
    }

    const desiredFar = povMode && povArrived ? POV_FAR_PLANE : ORBIT_FAR_PLANE;
    if (camera.far !== desiredFar) {
      camera.far = desiredFar;
      projDirty = true;
    }

    let desiredNear: number;
    if (povMode && povArrived) {
      if (povZenithLock !== "none" || povGaze !== "none" || camera.fov < 2.0) {
        desiredNear = POV_ZENITH_NEAR;
      } else {
        const distToSurface = Math.min(
          Math.abs(camera.position.y),
          Math.abs(camera.position.y - 99.015)
        );
        desiredNear = THREE.MathUtils.clamp(distToSurface * 0.28, 0.0005, 0.15);
      }
    } else {
      const nearestLum = Math.min(
        camera.position.distanceTo(kin.sun1Pos),
        camera.position.distanceTo(kin.sun2Pos),
        camera.position.distanceTo(lunarKin.moon1Pos),
        camera.position.distanceTo(lunarKin.moon2Pos)
      );

      if (isTracking) {
        const minNear =
          camDist < 0.015 ? 0.00004 : nearestLum < 0.03 || camDist < 0.03 ? 0.00008 : 0.0015;
        desiredNear = THREE.MathUtils.clamp(
          Math.min(camDist * 0.015, Math.abs(camera.position.y) * 0.25, nearestLum * 0.15),
          minNear,
          0.35
        );
      } else {
        // Free orbit: base near floor on actual altitude & luminary proximity, not an empty orbit pivot
        const freeMinNear =
          nearestLum < 0.15
            ? 0.0015
            : THREE.MathUtils.clamp(Math.abs(camera.position.y) * 0.06, 0.0008, 0.08);
        desiredNear = THREE.MathUtils.clamp(
          Math.min(
            Math.max(camDist, 0.5) * 0.05,
            Math.abs(camera.position.y) * 0.15,
            nearestLum * 0.15
          ),
          freeMinNear,
          0.5
        );
      }
    }

    if (Math.abs(camera.near - desiredNear) / camera.near > 0.08) {
      camera.near = desiredNear;
      projDirty = true;
    }

    if (projDirty) {
      camera.updateProjectionMatrix();
    }

    return povMode ? Math.max(camDist, 1.5) : camDist;
  };

  const dispose = () => {
    controls.removeEventListener("start", onStart);
    domElement.removeEventListener("pointerdown", onPointerDown);
    domElement.removeEventListener("pointermove", onPointerMove);
    domElement.removeEventListener("pointerup", onPointerUpOrCancel);
    domElement.removeEventListener("pointercancel", onPointerUpOrCancel);
    domElement.removeEventListener("wheel", onWheel);
    controls.dispose();
  };

  return {
    controls,
    goToPreset,
    enterPovAt,
    panPovTo,
    exitPov,
    setPovGaze,
    setPovZenithLock,
    setPovFov,
    setTrackAngle,
    setAutoRotate,
    getNearestPair,
    getNearestRahuKetuPair,
    update,
    dispose,
  };
}