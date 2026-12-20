"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import {
  CAMERA_PRESETS,
  GRAHA_DATA,
  MINOR_GRAHA_GAGANA_SPEED,
  MOON_VITHI_COUNT,
  NAKSHATRA_DATA,
  NAKSHATRA_GAGANA_SPEED,
  SIDEREAL_MONTH_DAYS,
  SPEED_OPTIONS,
  STAR_GAGANA_SPEED,
  SUN_GAGANA_SPEED,
  TITHIS_PER_SOLAR_DAY,
} from "./jambudvipa/constants";
import {
  computeLunarKinematics,
  computeSolarKinematics,
  dayToLunarVithi,
  formatBharataClock,
  formatBharataMoon,
  getNakshatraForBody,
  getYearSeasonInfo,
  tithiToDisplayNumber,
  tithiToPhaseInfo,
  tithiToSeparationDeg,
  vithiToMuhurtas,
  yearDayToSolarVithi,
} from "./jambudvipa/simulationClock";
import { createLightingSystem } from "./jambudvipa/lightingSystem";
import { createSolarSystem } from "./jambudvipa/solarSystem";
import { createLunarSystem } from "./jambudvipa/lunarSystem";
import { createStarSystem } from "./jambudvipa/starSystem";
import { createNakshatraSystem } from "./jambudvipa/nakshatraSystem";
import { createGrahaSystem } from "./jambudvipa/grahaSystem";
import { loadJambudvipaWorld } from "./jambudvipa/worldLoader";
import {
  createCameraController,
  type CameraController,
} from "./jambudvipa/cameraController";
import type {
  CameraPreset,
  LunarKinematics,
  MoonPair,
  NakshatraTier,
  SimState,
  SolarKinematics,
  TrackTarget,
} from "./jambudvipa/types";

const TIER_META: Record<NakshatraTier, { label: string; dot: string; border: string }> = {
  A: { label: "Abhijit · Shortest", dot: "bg-fuchsia-400", border: "border-fuchsia-400/50" },
  J: { label: "Jaghanya · Short", dot: "bg-blue-300", border: "border-blue-300/50" },
  M: { label: "Madhyama · Medium", dot: "bg-teal-300", border: "border-teal-300/50" },
  U: { label: "Utkṛṣṭa · Long", dot: "bg-amber-200", border: "border-amber-200/50" },
};

function createDefaultSimState(): SimState {
  return {
    simHour48: 12.0,
    yearDay: 1.0,
    vithi: 1,
    unwrappedTithi: 15.0, // Start at Purnima (90 deg separation) so both Moons illuminate night quadrants
    lunarDayProg: 0.0,
    lunarVithi: 1,
    starLeadRad: 0.0,
    nakLeadRad: Math.PI * 0.5,
    grahaLeadRads: [0, 0, 0, 0, 0],
    minorGrahaLeadRad: 0.0,
    playing: true,
    speed: 1.0,
    yearSim: false,
    showSuns: true,
    showOrbits: true,
    showMoons: true,
    showLunarOrbits: true,
    showStars: true,
    showStarBounds: false,
    showNakshatras: true,
    showNakshatraRing: true,
    showNakshatraLabels: false,
    showGrahas: true,
    showGrahaOrbits: false,
    showMinorGrahas: false,
    fullBright: false,
    trueDiscScale: false,
    trackTarget: "none",
  };
}

function normalizeYearDay(day: number): number {
  return ((((Math.floor(day) - 1) % 366) + 366) % 366) + 1;
}

function isSameTrack(a: TrackTarget, b: TrackTarget): boolean {
  if (a === b) return true;
  if (typeof a === "object" && typeof b === "object") {
    return a.kind === b.kind && a.index === b.index && a.pair === b.pair;
  }
  return false;
}

export default function JambudvipaViewer() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const camCtrlRef = useRef<CameraController | null>(null);

  const simRef = useRef<SimState>(createDefaultSimState());

  const [loadPct, setLoadPct] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [activePreset, setActivePreset] = useState("orbital");
  const [panelOpen, setPanelOpen] = useState(true);

  const [simHourUI, setSimHourUI] = useState(12.0);
  const [yearDayUI, setYearDayUI] = useState(1);
  const [vithiUI, setVithiUI] = useState(1);
  const [tithiUI, setTithiUI] = useState(15);
  const [lunarVithiUI, setLunarVithiUI] = useState(1);
  const [sepDegUI, setSepDegUI] = useState(90.0);
  const [overheadMoonUI, setOverheadMoonUI] = useState(() =>
    formatBharataMoon((12.0 / 48) * Math.PI * 2, 15.0, true)
  );
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1.0);
  const [yearSim, setYearSim] = useState(false);
  const [showSuns, setShowSuns] = useState(true);
  const [showOrbits, setShowOrbits] = useState(true);
  const [showMoons, setShowMoons] = useState(true);
  const [showLunarOrbits, setShowLunarOrbits] = useState(true);
  const [showStars, setShowStars] = useState(true);
  const [showStarBounds, setShowStarBounds] = useState(false);
  const [showNakshatras, setShowNakshatras] = useState(true);
  const [showNakshatraRing, setShowNakshatraRing] = useState(true);
  const [showNakshatraLabels, setShowNakshatraLabels] = useState(false);
  const [showGrahas, setShowGrahas] = useState(true);
  const [showGrahaOrbits, setShowGrahaOrbits] = useState(false);
  const [showMinorGrahas, setShowMinorGrahas] = useState(false);
  const [nakHudUI, setNakHudUI] = useState("☽ Abhijit · ☀ Puṣya");
  const [nakListOpen, setNakListOpen] = useState(false);
  const [activeNakHudIdx, setActiveNakHudIdx] = useState({ moon: 0, sun: 14 });
  const [trackedGrahaNakUI, setTrackedGrahaNakUI] = useState("");
  const [fullBright, setFullBright] = useState(false);
  const [trueDiscScale, setTrueDiscScale] = useState(false);
  const [trackTarget, setTrackTarget] = useState<TrackTarget>("none");

  const goToPreset = (preset: CameraPreset) => {
    simRef.current.trackTarget = "none";
    setTrackTarget("none");
    setActivePreset(preset.id);
    camCtrlRef.current?.goToPreset(preset);
  };

  const resetSimulation = () => {
    const fresh = createDefaultSimState();
    simRef.current = fresh;

    setSimHourUI(fresh.simHour48);
    setYearDayUI(1);
    setVithiUI(fresh.vithi);
    setTithiUI(15);
    setLunarVithiUI(fresh.lunarVithi);
    setSepDegUI(90.0);
    setOverheadMoonUI(formatBharataMoon((fresh.simHour48 / 48) * Math.PI * 2, fresh.unwrappedTithi, true));
    setNakHudUI("☽ Abhijit · ☀ Puṣya");
    setActiveNakHudIdx({ moon: 0, sun: 14 });
    setTrackedGrahaNakUI("");

    setPlaying(fresh.playing);
    setSpeed(fresh.speed);
    setYearSim(fresh.yearSim);
    setShowSuns(fresh.showSuns);
    setShowOrbits(fresh.showOrbits);
    setShowMoons(fresh.showMoons);
    setShowLunarOrbits(fresh.showLunarOrbits);
    setShowStars(fresh.showStars);
    setShowStarBounds(fresh.showStarBounds);
    setShowNakshatras(fresh.showNakshatras);
    setShowNakshatraRing(fresh.showNakshatraRing);
    setShowNakshatraLabels(fresh.showNakshatraLabels);
    setShowGrahas(fresh.showGrahas);
    setShowGrahaOrbits(fresh.showGrahaOrbits);
    setShowMinorGrahas(fresh.showMinorGrahas);
    setFullBright(fresh.fullBright);
    setTrueDiscScale(fresh.trueDiscScale);
    setTrackTarget("none");
    setActivePreset("orbital");

    camCtrlRef.current?.goToPreset(CAMERA_PRESETS[0]);
  };

  const togglePlay = () => {
    const next = !simRef.current.playing;
    simRef.current.playing = next;
    setPlaying(next);
  };

  const selectSpeed = (sp: number) => {
    simRef.current.speed = sp;
    setSpeed(sp);
  };

  const syncMoonHud = () => {
    const s = simRef.current;
    const sun1Angle = (s.simHour48 / 48) * Math.PI * 2;
    const moon1Angle = sun1Angle - (s.unwrappedTithi / 30) * Math.PI;
    const nakBaseAngle = sun1Angle + s.nakLeadRad;
    const mNak = getNakshatraForBody(nakBaseAngle, moon1Angle);
    const sNak = getNakshatraForBody(nakBaseAngle, sun1Angle);
    setSepDegUI(tithiToSeparationDeg(s.unwrappedTithi));
    setOverheadMoonUI(formatBharataMoon(sun1Angle, s.unwrappedTithi, s.showMoons));
    setNakHudUI(`☽ ${mNak.name} · ☀ ${sNak.name}`);
    setActiveNakHudIdx((prev) =>
      prev.moon === mNak.index && prev.sun === sNak.index
        ? prev
        : { moon: mNak.index, sun: sNak.index }
    );
    if (typeof s.trackTarget === "object" && s.trackTarget.kind === "graha") {
      const g = GRAHA_DATA[s.trackTarget.index];
      const gAngle = sun1Angle + (s.grahaLeadRads[g.index] ?? 0) + g.initOffsetRad;
      setTrackedGrahaNakUI(getNakshatraForBody(nakBaseAngle, gAngle).name);
    }
  };

  const scrubHour = (val: number) => {
    simRef.current.simHour48 = val;
    setSimHourUI(val);
    syncMoonHud();
  };

  const toggleYearSim = () => {
    const next = !simRef.current.yearSim;
    simRef.current.yearSim = next;
    setYearSim(next);
    if (next && simRef.current.speed < 3) {
      simRef.current.speed = 10;
      setSpeed(10);
    } else if (!next) {
      const snapped = Math.max(1, Math.min(MOON_VITHI_COUNT, Math.round(simRef.current.lunarVithi)));
      simRef.current.lunarVithi = snapped;
      setLunarVithiUI(snapped);
    }
  };

  const scrubYearDay = (val: number) => {
    const d = normalizeYearDay(val);
    simRef.current.yearDay = d;
    const v = Math.max(1, Math.min(184, Math.round(yearDayToSolarVithi(d))));
    simRef.current.vithi = v;
    setYearDayUI(d);
    setVithiUI(v);
  };

  const scrubVithi = (val: number) => {
    const v = Math.max(1, Math.min(184, val));
    const inUttarayana = simRef.current.yearDay >= 184;
    const mappedDay = inUttarayana ? normalizeYearDay(368 - v) : v;
    simRef.current.yearSim = false;
    simRef.current.vithi = v;
    simRef.current.yearDay = mappedDay;
    setYearSim(false);
    setVithiUI(v);
    setYearDayUI(mappedDay);
  };

  const scrubTithi = (val: number) => {
    const t = Math.max(1, Math.min(30, Math.round(val)));
    const cur = simRef.current.unwrappedTithi;
    const c1 = t % 30;
    const c2 = c1 + 30;
    const d1 = ((c1 - cur + 90) % 60) - 30;
    const d2 = ((c2 - cur + 90) % 60) - 30;
    simRef.current.unwrappedTithi =
      Math.abs(d1) === Math.abs(d2)
        ? d1 >= 0
          ? c1
          : c2
        : Math.abs(d1) < Math.abs(d2)
        ? c1
        : c2;
    setTithiUI(t);
    syncMoonHud();
  };

  const scrubLunarVithi = (val: number) => {
    const v = Math.max(1, Math.min(MOON_VITHI_COUNT, Math.round(val)));
    const frac = (v - 1) / (MOON_VITHI_COUNT - 1);
    const curPhase =
      (((simRef.current.lunarDayProg % SIDEREAL_MONTH_DAYS) + SIDEREAL_MONTH_DAYS) %
        SIDEREAL_MONTH_DAYS) /
      SIDEREAL_MONTH_DAYS;
    const movingInward = curPhase >= 0.5;
    simRef.current.lunarDayProg = (movingInward ? 1 - frac * 0.5 : frac * 0.5) * SIDEREAL_MONTH_DAYS;
    simRef.current.lunarVithi = v;
    setLunarVithiUI(v);
  };

  const toggleShowSuns = () => {
    const next = !simRef.current.showSuns;
    simRef.current.showSuns = next;
    setShowSuns(next);
    if (!next && (simRef.current.trackTarget === "sun1" || simRef.current.trackTarget === "sun2")) {
      simRef.current.trackTarget = "none";
      setTrackTarget("none");
    }
  };

  const toggleShowMoons = () => {
    const next = !simRef.current.showMoons;
    simRef.current.showMoons = next;
    setShowMoons(next);
    syncMoonHud();
    if (
      !next &&
      (simRef.current.trackTarget === "moon1" || simRef.current.trackTarget === "moon2")
    ) {
      simRef.current.trackTarget = "none";
      setTrackTarget("none");
    }
  };

  const toggleShowOrbits = () => {
    const next = !simRef.current.showOrbits;
    simRef.current.showOrbits = next;
    setShowOrbits(next);
  };

  const toggleShowLunarOrbits = () => {
    const next = !simRef.current.showLunarOrbits;
    simRef.current.showLunarOrbits = next;
    setShowLunarOrbits(next);
  };

  const toggleShowStars = () => {
    const next = !simRef.current.showStars;
    simRef.current.showStars = next;
    setShowStars(next);
  };

  const toggleShowStarBounds = () => {
    const next = !simRef.current.showStarBounds;
    simRef.current.showStarBounds = next;
    setShowStarBounds(next);
  };

  const toggleShowNakshatras = () => {
    const next = !simRef.current.showNakshatras;
    simRef.current.showNakshatras = next;
    setShowNakshatras(next);
    if (
      !next &&
      typeof simRef.current.trackTarget === "object" &&
      simRef.current.trackTarget.kind === "nak"
    ) {
      simRef.current.trackTarget = "none";
      setTrackTarget("none");
    }
  };

  const toggleShowNakshatraRing = () => {
    const next = !simRef.current.showNakshatraRing;
    simRef.current.showNakshatraRing = next;
    setShowNakshatraRing(next);
  };

  const toggleShowNakshatraLabels = () => {
    const next = !simRef.current.showNakshatraLabels;
    simRef.current.showNakshatraLabels = next;
    setShowNakshatraLabels(next);
  };

  const toggleShowGrahas = () => {
    const next = !simRef.current.showGrahas;
    simRef.current.showGrahas = next;
    setShowGrahas(next);
    if (
      !next &&
      typeof simRef.current.trackTarget === "object" &&
      simRef.current.trackTarget.kind === "graha"
    ) {
      simRef.current.trackTarget = "none";
      setTrackTarget("none");
    }
  };

  const toggleShowGrahaOrbits = () => {
    const next = !simRef.current.showGrahaOrbits;
    simRef.current.showGrahaOrbits = next;
    setShowGrahaOrbits(next);
  };

  const toggleShowMinorGrahas = () => {
    const next = !simRef.current.showMinorGrahas;
    simRef.current.showMinorGrahas = next;
    setShowMinorGrahas(next);
  };

  const toggleFullBright = () => {
    const next = !simRef.current.fullBright;
    simRef.current.fullBright = next;
    setFullBright(next);
  };

  const toggleTrueDisc = () => {
    const next = !simRef.current.trueDiscScale;
    simRef.current.trueDiscScale = next;
    setTrueDiscScale(next);
  };

  const resolvePair = (kind: "nak" | "graha", index: number, explicit?: MoonPair): MoonPair => {
    if (explicit !== undefined) return explicit;
    const s = simRef.current;
    const sun1Angle = (s.simHour48 / 48) * Math.PI * 2;
    const nakBaseAngle = sun1Angle + s.nakLeadRad;
    return camCtrlRef.current?.getNearestPair(kind, index, sun1Angle, nakBaseAngle, s.grahaLeadRads) ?? 0;
  };

  const toggleTrackBody = (which: Exclude<TrackTarget, "none">) => {
    const next: TrackTarget = isSameTrack(simRef.current.trackTarget, which) ? "none" : which;
    if (next === "sun1" || next === "sun2") {
      simRef.current.showSuns = true;
      setShowSuns(true);
    } else if (next === "moon1" || next === "moon2") {
      simRef.current.showMoons = true;
      setShowMoons(true);
    } else if (typeof next === "object" && next.kind === "nak") {
      simRef.current.showNakshatras = true;
      setShowNakshatras(true);
    } else if (typeof next === "object" && next.kind === "graha") {
      simRef.current.showGrahas = true;
      setShowGrahas(true);
    }
    if (next !== "none") {
      setActivePreset(
        typeof next === "object"
          ? `track_${next.kind}_${next.index}_${next.pair}`
          : `track_${next}`
      );
    }
    simRef.current.trackTarget = next;
    setTrackTarget(next);
  };

  const inspectNakshatra = (index: number, explicitPair?: MoonPair) => {
    if (!simRef.current.showNakshatras) {
      simRef.current.showNakshatras = true;
      setShowNakshatras(true);
    }
    const pair = resolvePair("nak", index, explicitPair);
    const target: TrackTarget = { kind: "nak", index, pair };
    simRef.current.trackTarget = target;
    setTrackTarget(target);
    setActivePreset(`track_nak_${index}_${pair}`);
  };

  const inspectGraha = (index: number, explicitPair?: MoonPair) => {
    if (!simRef.current.showGrahas) {
      simRef.current.showGrahas = true;
      setShowGrahas(true);
    }
    const pair = resolvePair("graha", index, explicitPair);
    const target: TrackTarget = { kind: "graha", index, pair };
    simRef.current.trackTarget = target;
    setTrackTarget(target);
    setActivePreset(`track_graha_${index}_${pair}`);

    const s = simRef.current;
    const sun1Angle = (s.simHour48 / 48) * Math.PI * 2;
    const g = GRAHA_DATA[index];
    const gAngle = sun1Angle + (s.grahaLeadRads[index] ?? 0) + g.initOffsetRad;
    setTrackedGrahaNakUI(getNakshatraForBody(sun1Angle + s.nakLeadRad, gAngle).name);
  };

  const switchTrackedTwin = () => {
    const cur = simRef.current.trackTarget;
    if (cur === "sun1") toggleTrackBody("sun2");
    else if (cur === "sun2") toggleTrackBody("sun1");
    else if (cur === "moon1") toggleTrackBody("moon2");
    else if (cur === "moon2") toggleTrackBody("moon1");
    else if (typeof cur === "object") {
      const otherPair: MoonPair = cur.pair === 0 ? 1 : 0;
      if (cur.kind === "nak") inspectNakshatra(cur.index, otherPair);
      else inspectGraha(cur.index, otherPair);
    }
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x020510);

    const camera = new THREE.PerspectiveCamera(
      40,
      container.clientWidth / container.clientHeight,
      0.08,
      4500
    );

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    container.appendChild(renderer.domElement);

    const lighting = createLightingSystem(scene);
    const solar = createSolarSystem(scene);
    const lunar = createLunarSystem(scene);
    const stars = createStarSystem(scene);
    const nakshatras = createNakshatraSystem(scene);
    const grahas = createGrahaSystem(scene);
    const camCtrl = createCameraController(camera, renderer.domElement, () => {
      if (simRef.current.trackTarget !== "none") {
        simRef.current.trackTarget = "none";
        setTrackTarget("none");
      }
    });
    camCtrlRef.current = camCtrl;

    const world = loadJambudvipaWorld(
      scene,
      lighting.applyWorldShader,
      setLoadPct,
      () => setLoaded(true)
    );

    const kin: SolarKinematics = {
      sun1Angle: 0,
      sun2Angle: Math.PI,
      solarR: 49.82,
      atapaR: 45.4,
      sun1Pos: new THREE.Vector3(),
      sun2Pos: new THREE.Vector3(),
    };

    const lunarKin: LunarKinematics = {
      moon1Angle: 0,
      moon2Angle: Math.PI,
      lunarLag: Math.PI * 0.5,
      lunarR: 49.82,
      moon1Pos: new THREE.Vector3(),
      moon2Pos: new THREE.Vector3(),
    };

    let rafId = 0;
    let lastUiSync = 0;
    let lastUiHour = simRef.current.simHour48;
    let lastUiYearDay = 1;
    let lastUiVithi = 1;
    let lastUiTithi = 15;
    let lastUiLunarVithi = 1;
    let lastUiSepDeg = 90.0;
    let lastUiOverheadMoon = formatBharataMoon((12.0 / 48) * Math.PI * 2, 15.0, true);
    let lastUiNakHud = "☽ Abhijit · ☀ Puṣya";
    let lastUiGrahaNak = "";
    const clock = new THREE.Clock();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const s = simRef.current;

      if (s.playing) {
        const dHours = dt * 1.6 * s.speed;
        const prevDaySlot = Math.floor(s.simHour48 / 24);
        const rawNextHour = s.simHour48 + dHours;
        const daysCrossed = Math.floor(rawNextHour / 24) - prevDaySlot;
        s.simHour48 = rawNextHour % 48;

        const dSolarDays = s.yearSim ? (dHours / 24) * 3.5 : dHours / 24;

        // Exact Tiloyapannatti 7.508 coupled lunar progression (1768/1830 speed & 1830/67d Vithi sweep)
        s.unwrappedTithi =
          (((s.unwrappedTithi + dSolarDays * TITHIS_PER_SOLAR_DAY) % 60) + 60) % 60;

        // Taras lead Sun 1 smoothly by ((1840 - 1830) / 1830) * PI rad per solar day
        const starLeadPerDay = ((STAR_GAGANA_SPEED - SUN_GAGANA_SPEED) / SUN_GAGANA_SPEED) * Math.PI;
        s.starLeadRad = (s.starLeadRad + dSolarDays * starLeadPerDay) % (Math.PI * 2);

        // Naksatras lead Sun 1 clockwise by ((1835 - 1830) / 1830) * PI = PI / 366 rad per solar day
        const nakLeadPerDay =
          ((NAKSHATRA_GAGANA_SPEED - SUN_GAGANA_SPEED) / SUN_GAGANA_SPEED) * Math.PI;
        s.nakLeadRad = (s.nakLeadRad + dSolarDays * nakLeadPerDay) % (Math.PI * 2);

        // Grahas orbit strictly between Sun (1830) and Naksatras (1835)
        for (let i = 0; i < GRAHA_DATA.length; i++) {
          const gLeadPerDay =
            ((GRAHA_DATA[i].gaganaSpeed - SUN_GAGANA_SPEED) / SUN_GAGANA_SPEED) * Math.PI;
          s.grahaLeadRads[i] = (s.grahaLeadRads[i] + dSolarDays * gLeadPerDay) % (Math.PI * 2);
        }
        const mLeadPerDay =
          ((MINOR_GRAHA_GAGANA_SPEED - SUN_GAGANA_SPEED) / SUN_GAGANA_SPEED) * Math.PI;
        s.minorGrahaLeadRad = (s.minorGrahaLeadRad + dSolarDays * mLeadPerDay) % (Math.PI * 2);

        s.lunarDayProg = (s.lunarDayProg + dSolarDays) % SIDEREAL_MONTH_DAYS;
        if (s.yearSim) {
          s.lunarVithi = dayToLunarVithi(s.lunarDayProg);
          s.yearDay = ((s.yearDay - 1 + dSolarDays) % 366) + 1;
          s.vithi = yearDayToSolarVithi(s.yearDay);
        } else {
          // Snap cleanly onto each of the 15 drawn Lunar Vithi lanes during normal playback
          s.lunarVithi = Math.round(dayToLunarVithi(s.lunarDayProg));
          if (daysCrossed > 0) {
            s.yearDay = ((Math.floor(s.yearDay) - 1 + daysCrossed) % 366) + 1;
            s.vithi = yearDayToSolarVithi(s.yearDay);
          }
        }
      }

      computeSolarKinematics(s.simHour48, s.vithi, kin);
      computeLunarKinematics(kin.sun1Angle, s.unwrappedTithi, s.lunarVithi, lunarKin);

      const nakBaseAngle = kin.sun1Angle + s.nakLeadRad;
      const camDist = camCtrl.update(
        kin,
        lunarKin,
        s.trackTarget,
        s.trueDiscScale,
        nakBaseAngle,
        dt,
        s.grahaLeadRads
      );

      solar.update(kin, camera.position, dt, s.showSuns, s.showOrbits, s.trueDiscScale);
      lunar.update(
        lunarKin,
        camera.position,
        dt,
        s.showMoons,
        s.showLunarOrbits,
        s.trueDiscScale
      );
      stars.update(
        kin,
        kin.sun1Angle + s.starLeadRad,
        camera,
        renderer.domElement.height,
        renderer.getPixelRatio(),
        dt,
        s.showStars,
        s.showStarBounds,
        s.showSuns,
        s.fullBright,
        s.trueDiscScale
      );
      const activeMoonNak = getNakshatraForBody(nakBaseAngle, lunarKin.moon1Angle);
      const activeSunNak = getNakshatraForBody(nakBaseAngle, kin.sun1Angle);
      nakshatras.update(
        nakBaseAngle,
        activeMoonNak,
        activeSunNak,
        camera.position,
        dt,
        s.showNakshatras,
        s.showNakshatraRing,
        s.showNakshatraLabels,
        s.showMoons,
        s.showSuns,
        s.trueDiscScale
      );
      grahas.update(
        kin.sun1Angle,
        s.grahaLeadRads,
        s.minorGrahaLeadRad,
        camera,
        renderer.domElement.height,
        renderer.getPixelRatio(),
        s.showGrahas,
        s.showGrahaOrbits,
        s.showMinorGrahas,
        s.trueDiscScale
      );

      // Stage 2: Moons are canonically full until Stage 4 adds Dina-Rahu occultation
      const moonMul = s.showMoons ? 1.0 : 0.0;
      lighting.update(kin, lunarKin, s.showSuns, moonMul, moonMul, s.fullBright);
      world.update(dt, camera.position, camDist);

      renderer.render(scene, camera);

      const now = performance.now();
      if (now - lastUiSync > 250) {
        lastUiSync = now;
        if (Math.abs(s.simHour48 - lastUiHour) > 0.008) {
          lastUiHour = s.simHour48;
          setSimHourUI(s.simHour48);
        }

        const nextDay = normalizeYearDay(s.yearDay);
        const nextVithi = Math.max(1, Math.min(184, Math.round(s.vithi)));
        const nextTithi = tithiToDisplayNumber(s.unwrappedTithi);
        const nextLunarVithi = Math.max(
          1,
          Math.min(MOON_VITHI_COUNT, Math.round(s.lunarVithi))
        );

        if (nextDay !== lastUiYearDay) {
          lastUiYearDay = nextDay;
          setYearDayUI(nextDay);
        }
        if (nextVithi !== lastUiVithi) {
          lastUiVithi = nextVithi;
          setVithiUI(nextVithi);
        }
        if (nextTithi !== lastUiTithi) {
          lastUiTithi = nextTithi;
          setTithiUI(nextTithi);
        }
        if (nextLunarVithi !== lastUiLunarVithi) {
          lastUiLunarVithi = nextLunarVithi;
          setLunarVithiUI(nextLunarVithi);
        }

        const nextSepDeg = tithiToSeparationDeg(s.unwrappedTithi);
        if (Math.abs(nextSepDeg - lastUiSepDeg) >= 0.05) {
          lastUiSepDeg = nextSepDeg;
          setSepDegUI(nextSepDeg);
        }

        const nextOverheadMoon = formatBharataMoon(kin.sun1Angle, s.unwrappedTithi, s.showMoons);
        if (nextOverheadMoon !== lastUiOverheadMoon) {
          lastUiOverheadMoon = nextOverheadMoon;
          setOverheadMoonUI(nextOverheadMoon);
        }

        const nextNakHud = `☽ ${activeMoonNak.name} · ☀ ${activeSunNak.name}`;
        if (nextNakHud !== lastUiNakHud) {
          lastUiNakHud = nextNakHud;
          setNakHudUI(nextNakHud);
          setActiveNakHudIdx({ moon: activeMoonNak.index, sun: activeSunNak.index });
        }

        if (typeof s.trackTarget === "object" && s.trackTarget.kind === "graha") {
          const g = GRAHA_DATA[s.trackTarget.index];
          const gAngle = kin.sun1Angle + (s.grahaLeadRads[g.index] ?? 0) + g.initOffsetRad;
          const gNak = getNakshatraForBody(nakBaseAngle, gAngle).name;
          if (gNak !== lastUiGrahaNak) {
            lastUiGrahaNak = gNak;
            setTrackedGrahaNakUI(gNak);
          }
        }
      }
    };
    animate();

    const onResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
      camCtrlRef.current = null;
      camCtrl.dispose();
      world.dispose();
      grahas.dispose();
      nakshatras.dispose();
      stars.dispose();
      lunar.dispose();
      solar.dispose();
      lighting.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const bharataClock = formatBharataClock(simHourUI, vithiUI);
  const vithiStats = vithiToMuhurtas(vithiUI);
  const seasonInfo = getYearSeasonInfo(yearDayUI);
  const phaseInfo = tithiToPhaseInfo(tithiUI);

  const trackedNak =
    typeof trackTarget === "object" && trackTarget.kind === "nak"
      ? NAKSHATRA_DATA[trackTarget.index]
      : null;
  const trackedNakMeta = trackedNak ? TIER_META[trackedNak.tier] : null;
  const trackedHasMoon = trackedNak !== null && activeNakHudIdx.moon === trackedNak.index;
  const trackedHasSun = trackedNak !== null && activeNakHudIdx.sun === trackedNak.index;

  const trackedGraha =
    typeof trackTarget === "object" && trackTarget.kind === "graha"
      ? GRAHA_DATA[trackTarget.index]
      : null;

  const trackedPair: MoonPair | null =
    typeof trackTarget === "object" ? trackTarget.pair : null;

  const switchTwinLabel =
    trackTarget === "sun1"
      ? "⇄ ☀2"
      : trackTarget === "sun2"
      ? "⇄ ☀1"
      : trackTarget === "moon1"
      ? "⇄ ☽2"
      : trackTarget === "moon2"
      ? "⇄ ☽1"
      : trackedPair !== null
      ? trackedPair === 0
        ? "⇄ ☽2"
        : "⇄ ☽1"
      : null;

  return (
    <div className="relative w-full h-full bg-[#020510] overflow-hidden select-none">
      <div ref={mountRef} className="w-full h-full" />

      {!loaded && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#020510]/90 text-amber-100 z-20">
          <p className="text-lg font-medium tracking-wide">
            Loading Jambūdvīpa (Strict Digambar 1:1)...
          </p>
          <p className="text-sm text-amber-300/80 mt-1">{loadPct}%</p>
        </div>
      )}

      {/* Top-Left Live Bharata Solar & Lunar Telemetry */}
      <div className="absolute top-3 left-3 bg-[#050a18]/90 border border-amber-500/35 rounded-2xl px-3.5 py-2 text-amber-50 z-10 min-w-[295px] max-w-[335px] shadow-xl">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[11px] uppercase tracking-wider text-amber-400 font-semibold">
            Bharata Kṣetra · Cycle Day {bharataClock.dayNum}
          </span>
          <span className="font-mono text-sm font-bold text-amber-200">
            {bharataClock.clockStr}
          </span>
        </div>
        <p className="text-xs text-amber-100/90 mt-0.5">{bharataClock.phase}</p>
        <p className="text-[11px] text-amber-200/85">
          {showSuns ? bharataClock.overheadSun : "Suns hidden"}
        </p>
        <p className="text-[11px] text-sky-300/85">{overheadMoonUI}</p>

        <div className="mt-1.5 pt-1.5 border-t border-white/10 space-y-0.5 text-[10.5px]">
          <div className="flex items-center justify-between gap-3 text-amber-200/80 whitespace-nowrap">
            <span>Solar Vīthi #{vithiUI} / 184</span>
            <span>
              {vithiStats.day.toFixed(1)}M Day · {vithiStats.night.toFixed(1)}M Night
            </span>
          </div>
          <p className="text-emerald-300/90 font-medium">
            {seasonInfo.season} · {seasonInfo.ayana} (Day {yearDayUI}/366)
          </p>
          <div className="flex items-center justify-between gap-3 text-sky-200/85 whitespace-nowrap">
            <span>
              Lunar Vīthi #{lunarVithiUI} / {MOON_VITHI_COUNT}
            </span>
            <span>
              Tithi {tithiUI}/30 · {phaseInfo.label}
            </span>
          </div>
          <p
            className={`font-medium truncate ${
              showSuns || showMoons ? "text-teal-300/90" : "text-teal-300/45"
            }`}
          >
            Nakṣatra: {nakHudUI}
          </p>
        </div>
      </div>

      {/* Top-Center Active Tracking Card (Suns, Moons, Nakṣatras & Mahāgrahas) */}
      {trackTarget !== "none" && (
        <div
          className={`absolute top-14 left-1/2 -translate-x-1/2 z-10 bg-[#050a18]/92 border ${
            trackedNakMeta
              ? trackedNakMeta.border
              : trackedGraha
              ? trackedGraha.borderClass
              : trackTarget === "sun1" || trackTarget === "sun2"
              ? "border-amber-400/55"
              : "border-sky-400/55"
          } rounded-2xl px-4 py-2.5 text-amber-50 shadow-2xl min-w-[310px] max-w-[92vw] backdrop-blur-sm`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              {trackedNak && trackedNakMeta ? (
                <>
                  <span className={`w-2.5 h-2.5 rounded-full ${trackedNakMeta.dot} shrink-0`} />
                  <span className="text-[11px] font-mono text-teal-200/70 shrink-0">
                    #{trackedNak.index + 1}/28
                  </span>
                  <h2 className="text-base font-semibold tracking-wide text-teal-50 truncate">
                    {trackedNak.name}
                  </h2>
                  {trackedPair !== null && (
                    <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-sky-500/20 border border-sky-400/40 text-sky-200 shrink-0">
                      Moon {trackedPair + 1}
                    </span>
                  )}
                </>
              ) : trackedGraha ? (
                <>
                  <span className={`w-2.5 h-2.5 rounded-full ${trackedGraha.dotClass} shrink-0`} />
                  <h2 className="text-base font-semibold tracking-wide text-orange-50 truncate">
                    {trackedGraha.name}{" "}
                    <span className="text-xs font-normal text-white/60">
                      ({trackedGraha.englishName})
                    </span>
                  </h2>
                  {trackedPair !== null && (
                    <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-sky-500/20 border border-sky-400/40 text-sky-200 shrink-0">
                      Moon {trackedPair + 1}
                    </span>
                  )}
                </>
              ) : trackTarget === "sun1" || trackTarget === "sun2" ? (
                <>
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
                  <h2 className="text-base font-semibold tracking-wide text-amber-100">
                    {trackTarget === "sun1" ? "Sun 1" : "Sun 2"}
                  </h2>
                </>
              ) : (
                <>
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-400 shrink-0" />
                  <h2 className="text-base font-semibold tracking-wide text-sky-100">
                    {trackTarget === "moon1" ? "Moon 1" : "Moon 2"}
                  </h2>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {switchTwinLabel && (
                <button
                  onClick={switchTrackedTwin}
                  title="Switch to 180° opposite twin"
                  className="px-2 py-1 rounded-lg text-[10.5px] font-semibold bg-sky-500/20 border border-sky-400/45 text-sky-200 hover:bg-sky-500/35 hover:text-sky-50 transition"
                >
                  {switchTwinLabel}
                </button>
              )}
              <button
                onClick={() => {
                  simRef.current.trackTarget = "none";
                  setTrackTarget("none");
                  setActivePreset("none");
                }}
                className="px-2.5 py-1 rounded-lg text-[10.5px] font-semibold bg-rose-500/20 border border-rose-400/50 text-rose-200 hover:bg-rose-500/35 hover:text-rose-50 transition"
              >
                End Tracking
              </button>
            </div>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-amber-100/80">
            {trackedNak && trackedNakMeta ? (
              <>
                <span className="text-teal-100/85">Fixed Vīthi #{trackedNak.lunarVithi}</span>
                <span className="text-white/25">·</span>
                <span className="text-teal-100/85">
                  {trackedNak.muhurtasLabel} ({trackedNak.khandas.toLocaleString()} khaṇḍas)
                </span>
                <span className="text-white/25">·</span>
                <span className="text-teal-100/85">{trackedNakMeta.label}</span>
              </>
            ) : trackedGraha ? (
              <>
                <span>{trackedGraha.altY} Y</span>
                <span className="text-white/25">·</span>
                <span>{trackedGraha.diaLabel}</span>
                <span className="text-white/25">·</span>
                <span>{trackedGraha.material}</span>
              </>
            ) : trackTarget === "sun1" || trackTarget === "sun2" ? (
              <>
                <span>Solar Vīthi #{vithiUI} / 184</span>
                <span className="text-white/25">·</span>
                <span>800 Y</span>
                <span className="text-white/25">·</span>
                <span>48/61 Y dia.</span>
              </>
            ) : (
              <>
                <span>
                  Lunar Vīthi #{lunarVithiUI} / {MOON_VITHI_COUNT}
                </span>
                <span className="text-white/25">·</span>
                <span>880 Y</span>
                <span className="text-white/25">·</span>
                <span>Tithi {tithiUI}/30</span>
              </>
            )}
          </div>

          {trackedGraha && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-orange-100/75">
              <span>{trackedGraha.raysLabel}</span>
              <span className="text-white/25">·</span>
              <span>Max Āyu: {trackedGraha.maxAyu}</span>
              {trackedGrahaNakUI && (
                <>
                  <span className="text-white/25">·</span>
                  <span className="text-teal-200/90">In {trackedGrahaNakUI}</span>
                </>
              )}
            </div>
          )}

          {trackedNak && (trackedHasMoon || trackedHasSun) && (
            <div className="mt-1.5 flex items-center gap-1.5 text-[10px]">
              {trackedHasMoon && (
                <span className="px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/40 text-sky-200">
                  ☽ Moon aligned with pair
                </span>
              )}
              {trackedHasSun && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200">
                  ☀ Sun aligned with pair
                </span>
              )}
            </div>
          )}

          <p className="mt-1 text-[9.5px] text-white/45">
            Drag to look around · Right-drag to pan · Scroll to zoom
          </p>
        </div>
      )}

      {/* Top-Right Controls */}
      <div className="absolute top-3 right-3 z-10 flex flex-col items-end gap-1.5">
        <div className="flex flex-wrap justify-end gap-1.5">
          <button
            onClick={toggleShowSuns}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
              showSuns
                ? "bg-amber-500/90 text-black border-amber-400 font-semibold"
                : "bg-[#050a18]/90 text-amber-100/65 border-white/20 hover:bg-white/10"
            }`}
          >
            {showSuns ? "☀ Suns" : "☀ Off"}
          </button>
          <button
            onClick={toggleShowMoons}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
              showMoons
                ? "bg-sky-400/90 text-black border-sky-300 font-semibold"
                : "bg-[#050a18]/90 text-sky-100/65 border-white/20 hover:bg-white/10"
            }`}
          >
            {showMoons ? "☽ Moons" : "☽ Off"}
          </button>
          <button
            onClick={toggleShowStars}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
              showStars
                ? "bg-indigo-400/90 text-black border-indigo-300 font-semibold"
                : "bg-[#050a18]/90 text-indigo-100/65 border-white/20 hover:bg-white/10"
            }`}
          >
            {showStars ? "✦ Stars" : "✦ Off"}
          </button>
          <button
            onClick={toggleShowNakshatras}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
              showNakshatras
                ? "bg-teal-400/90 text-black border-teal-300 font-semibold"
                : "bg-[#050a18]/90 text-teal-100/65 border-white/20 hover:bg-white/10"
            }`}
          >
            {showNakshatras ? "✧ Nakṣatras" : "✧ Off"}
          </button>
          <button
            onClick={toggleShowGrahas}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
              showGrahas
                ? "bg-orange-400/90 text-black border-orange-300 font-semibold"
                : "bg-[#050a18]/90 text-orange-100/65 border-white/20 hover:bg-white/10"
            }`}
          >
            {showGrahas ? "◈ Grahas" : "◈ Off"}
          </button>
          <button
            onClick={toggleFullBright}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
              fullBright
                ? "bg-amber-500 text-black border-amber-400 font-semibold"
                : "bg-[#050a18]/90 text-amber-100 border-amber-500/35 hover:bg-white/10"
            }`}
          >
            {fullBright ? "☀ Full-Bright" : "🌗 Day/Night"}
          </button>
          <button
            onClick={resetSimulation}
            title="Reset all simulation progress, toggles, and camera to Day 1"
            className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#050a18]/90 border border-rose-400/45 text-rose-200 hover:bg-rose-500/20 hover:text-rose-50 transition"
          >
            ↺ Reset
          </button>
          <button
            onClick={() => setPanelOpen((o) => !o)}
            className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#050a18]/90 border border-amber-500/35 text-amber-200 hover:bg-white/10 transition"
          >
            {panelOpen ? "Hide ▴" : "Controls ▾"}
          </button>
        </div>

        {panelOpen && (
          <div className="w-[314px] max-h-[82vh] overflow-y-auto bg-[#050a18]/92 border border-amber-500/35 rounded-2xl p-3 text-amber-50 space-y-2.5 shadow-2xl">
            {/* 1. Stage 1: Sūrya Controls */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-amber-300">
                  Stage 1 · Sūrya (800 Y · 1:1)
                </span>
                <button
                  onClick={toggleTrueDisc}
                  className={`px-2 py-0.5 rounded text-[9.5px] border transition ${
                    trueDiscScale
                      ? "bg-emerald-500 text-black border-emerald-400 font-semibold"
                      : "bg-white/5 border-white/20 text-amber-200 hover:bg-white/10"
                  }`}
                >
                  {trueDiscScale ? "Disc: True 1:1" : "Disc: Auto 7:6"}
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  onClick={toggleShowOrbits}
                  className={`py-1 px-1.5 rounded-lg text-[10px] font-medium border transition ${
                    showOrbits
                      ? "bg-amber-500/25 border-amber-400/60 text-amber-100"
                      : "bg-white/5 border-white/15 text-amber-100/50 hover:bg-white/10"
                  }`}
                >
                  ◌ Vīthis
                </button>
                <button
                  onClick={() => toggleTrackBody("sun1")}
                  className={`py-1 px-1.5 rounded-lg text-[10px] font-medium border transition ${
                    trackTarget === "sun1"
                      ? "bg-amber-500 text-black border-amber-400 font-semibold"
                      : "bg-white/5 border-white/15 text-amber-100 hover:bg-white/10"
                  }`}
                >
                  {trackTarget === "sun1" ? "● Sun 1" : "🎯 Sun 1"}
                </button>
                <button
                  onClick={() => toggleTrackBody("sun2")}
                  className={`py-1 px-1.5 rounded-lg text-[10px] font-medium border transition ${
                    trackTarget === "sun2"
                      ? "bg-amber-500 text-black border-amber-400 font-semibold"
                      : "bg-white/5 border-white/15 text-amber-100 hover:bg-white/10"
                  }`}
                >
                  {trackTarget === "sun2" ? "● Sun 2" : "🎯 Sun 2"}
                </button>
              </div>
            </div>

            {/* 2. Stage 2: Candra Controls */}
            <div className="pt-2 border-t border-white/10 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-sky-300">
                  Stage 2 · Candra (880 Y · 56:48)
                </span>
                <span className="text-[9.5px] text-sky-200/65">
                  {sepDegUI.toFixed(1)}° from Sun
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  onClick={toggleShowLunarOrbits}
                  className={`py-1 px-1.5 rounded-lg text-[10px] font-medium border transition ${
                    showLunarOrbits
                      ? "bg-sky-500/25 border-sky-400/60 text-sky-100"
                      : "bg-white/5 border-white/15 text-sky-100/50 hover:bg-white/10"
                  }`}
                >
                  ◌ 15 Vīthis
                </button>
                <button
                  onClick={() => toggleTrackBody("moon1")}
                  className={`py-1 px-1.5 rounded-lg text-[10px] font-medium border transition ${
                    trackTarget === "moon1"
                      ? "bg-sky-400 text-black border-sky-300 font-semibold"
                      : "bg-white/5 border-white/15 text-sky-100 hover:bg-white/10"
                  }`}
                >
                  {trackTarget === "moon1" ? "● Moon 1" : "🎯 Moon 1"}
                </button>
                <button
                  onClick={() => toggleTrackBody("moon2")}
                  className={`py-1 px-1.5 rounded-lg text-[10px] font-medium border transition ${
                    trackTarget === "moon2"
                      ? "bg-sky-400 text-black border-sky-300 font-semibold"
                      : "bg-white/5 border-white/15 text-sky-100 hover:bg-white/10"
                  }`}
                >
                  {trackTarget === "moon2" ? "● Moon 2" : "🎯 Moon 2"}
                </button>
              </div>
              <div className="flex justify-between text-[10px] text-sky-200/75 pt-0.5">
                <span>
                  Tithi {tithiUI}/30 ({phaseInfo.label})
                </span>
                <span>1768:1830 speed</span>
              </div>
              <input
                type="range"
                min={1}
                max={30}
                step={1}
                value={tithiUI}
                onChange={(e) => scrubTithi(parseInt(e.target.value, 10))}
                className="w-full accent-sky-400 h-1.5 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-sky-200/65">
                <span>
                  Lunar Vīthi (#{lunarVithiUI} / {MOON_VITHI_COUNT})
                </span>
                <span>27 21/67d cycle</span>
              </div>
              <input
                type="range"
                min={1}
                max={MOON_VITHI_COUNT}
                step={1}
                value={lunarVithiUI}
                onChange={(e) => scrubLunarVithi(parseInt(e.target.value, 10))}
                className="w-full accent-sky-400 h-1.5 cursor-pointer"
              />
            </div>

            {/* 3A. Stage 3A: Tārās (Stars) Controls */}
            <div className="pt-2 border-t border-white/10 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-indigo-300">
                  Stage 3A · Tārās (790 Y · ¼–½ Kośa)
                </span>
                <span className="text-[9.5px] text-indigo-200/70">&gt;1,835 speed*</span>
              </div>
              <div className="flex items-center justify-between gap-1.5">
                <button
                  onClick={toggleShowStarBounds}
                  className={`py-1 px-2 rounded-lg text-[10px] font-medium border transition ${
                    showStarBounds
                      ? "bg-indigo-500/25 border-indigo-400/60 text-indigo-100"
                      : "bg-white/5 border-white/15 text-indigo-100/60 hover:bg-white/10"
                  }`}
                >
                  ◌ 1,121 Y Meru Ring
                </button>
                <span className="text-[9.5px] text-indigo-200/65 text-right">
                  1,33,950 koḍākoḍī (12k shown)
                </span>
              </div>
              <p className="text-[9px] text-indigo-200/45 leading-tight">
                *Exact Tārā speed lost in canon (TP 7.496); shown at 1,840:1,830.
              </p>
            </div>

            {/* 3B. Stage 3B: 28 Nakṣatras Controls */}
            <div className="pt-2 border-t border-white/10 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-teal-300">
                  Stage 3B · 28 Nakṣatras (884 Y)
                </span>
                <span className="text-[9.5px] text-teal-200/70">1,835 speed</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={toggleShowNakshatraRing}
                  className={`py-1 px-2 rounded-lg text-[10px] font-medium border transition ${
                    showNakshatraRing
                      ? "bg-teal-500/25 border-teal-400/60 text-teal-100"
                      : "bg-white/5 border-white/15 text-teal-100/60 hover:bg-white/10"
                  }`}
                >
                  ◌ Sector Ring
                </button>
                <button
                  onClick={toggleShowNakshatraLabels}
                  className={`py-1 px-2 rounded-lg text-[10px] font-medium border transition ${
                    showNakshatraLabels
                      ? "bg-teal-500/25 border-teal-400/60 text-teal-100"
                      : "bg-white/5 border-white/15 text-teal-100/60 hover:bg-white/10"
                  }`}
                >
                  Aa Labels
                </button>
              </div>

              <button
                onClick={() => setNakListOpen((v) => !v)}
                className="w-full py-1 px-2 rounded-lg text-[10px] font-medium border border-teal-400/30 bg-white/5 text-teal-100/85 hover:bg-white/10 flex items-center justify-between transition"
              >
                <span>28 Nakṣatras (Click or pick ☽1 / ☽2)</span>
                <span>{nakListOpen ? "▲" : "▼"}</span>
              </button>

              {nakListOpen && (
                <div className="max-h-44 overflow-y-auto pr-1 space-y-0.5 rounded-lg bg-[#030712]/70 border border-white/10 p-1">
                  {NAKSHATRA_DATA.map((nak) => {
                    const isTracked = trackedNak?.index === nak.index;
                    const isTrackedP0 = isTracked && trackedPair === 0;
                    const isTrackedP1 = isTracked && trackedPair === 1;
                    const isMoon = activeNakHudIdx.moon === nak.index;
                    const isSun = activeNakHudIdx.sun === nak.index;
                    return (
                      <div
                        key={nak.index}
                        className={`w-full px-1.5 py-0.5 rounded text-[10px] flex items-center justify-between gap-1 transition border ${
                          isTracked
                            ? "bg-teal-400/20 text-teal-50 border-teal-300/65 font-semibold"
                            : isMoon
                            ? "bg-sky-500/15 text-sky-100 border-sky-400/35"
                            : isSun
                            ? "bg-amber-500/15 text-amber-100 border-amber-400/35"
                            : "text-teal-100/80 hover:bg-white/10 border-transparent"
                        }`}
                      >
                        <button
                          onClick={() => inspectNakshatra(nak.index)}
                          className="flex-1 min-w-0 py-0.5 flex items-center justify-between gap-1 text-left"
                        >
                          <span className="truncate flex items-center gap-1">
                            <span className="text-[9px] text-teal-300/60 w-3.5 text-right shrink-0">
                              {nak.index + 1}
                            </span>
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${TIER_META[nak.tier].dot} shrink-0`}
                            />
                            <span className="truncate">{nak.name}</span>
                            {isMoon && <span className="text-sky-300 shrink-0">☽</span>}
                            {isSun && <span className="text-amber-300 shrink-0">☀</span>}
                          </span>
                          <span className="text-[8.5px] text-teal-200/60 shrink-0">
                            V{nak.lunarVithi}
                          </span>
                        </button>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            onClick={() => inspectNakshatra(nak.index, 0)}
                            title={`${nak.name} — Moon 1`}
                            className={`px-1 py-0.5 rounded text-[8.5px] font-medium border transition ${
                              isTrackedP0
                                ? "bg-sky-400 text-black border-sky-300 font-semibold"
                                : "bg-white/5 border-white/15 text-sky-200/75 hover:bg-sky-500/25"
                            }`}
                          >
                            ☽1
                          </button>
                          <button
                            onClick={() => inspectNakshatra(nak.index, 1)}
                            title={`${nak.name} — Moon 2`}
                            className={`px-1 py-0.5 rounded text-[8.5px] font-medium border transition ${
                              isTrackedP1
                                ? "bg-sky-400 text-black border-sky-300 font-semibold"
                                : "bg-white/5 border-white/15 text-sky-200/75 hover:bg-sky-500/25"
                            }`}
                          >
                            ☽2
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="text-[9px] text-teal-200/50 leading-tight">
                56 paired (1 Kośa dia.) · 8 of 15 Lunar Vīthis (TP 7.463–464) · 54,900 khaṇḍas.
              </p>
            </div>

            {/* 3C. Stage 3C: 5 Mahāgrahas Controls */}
            <div className="pt-2 border-t border-white/10 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-orange-300">
                  Stage 3C · 5 Mahāgrahas (888–900 Y)
                </span>
                <span className="text-[9.5px] text-orange-200/70">1,830–1,835*</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={toggleShowGrahaOrbits}
                  className={`py-1 px-2 rounded-lg text-[10px] font-medium border transition ${
                    showGrahaOrbits
                      ? "bg-orange-500/25 border-orange-400/60 text-orange-100"
                      : "bg-white/5 border-white/15 text-orange-100/60 hover:bg-white/10"
                  }`}
                >
                  ◌ 5 Orbits*
                </button>
                <button
                  onClick={toggleShowMinorGrahas}
                  className={`py-1 px-2 rounded-lg text-[10px] font-medium border transition ${
                    showMinorGrahas
                      ? "bg-orange-500/25 border-orange-400/60 text-orange-100"
                      : "bg-white/5 border-white/15 text-orange-100/60 hover:bg-white/10"
                  }`}
                >
                  ◌ 166 Other (83×2)
                </button>
              </div>
              <div className="space-y-0.5 rounded-lg bg-[#030712]/70 border border-white/10 p-1">
                {GRAHA_DATA.map((g) => {
                  const isTracked = trackedGraha?.index === g.index;
                  const isTrackedP0 = isTracked && trackedPair === 0;
                  const isTrackedP1 = isTracked && trackedPair === 1;
                  return (
                    <div
                      key={g.index}
                      className={`w-full px-1.5 py-0.5 rounded text-[10px] flex items-center justify-between gap-1 transition border ${
                        isTracked
                          ? "bg-orange-400/20 text-orange-50 border-orange-300/65 font-semibold"
                          : "text-orange-100/85 hover:bg-white/10 border-transparent"
                      }`}
                    >
                      <button
                        onClick={() => inspectGraha(g.index)}
                        className="flex-1 min-w-0 py-0.5 flex items-center justify-between gap-1 text-left"
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <span className={`w-2 h-2 rounded-full ${g.dotClass} shrink-0`} />
                          <span className="truncate">{g.name}</span>
                          <span className="text-[8.5px] text-white/45 shrink-0">
                            ({g.englishName})
                          </span>
                        </span>
                        <span className="text-[8.5px] text-orange-200/65 shrink-0">
                          {g.altY}Y
                        </span>
                      </button>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          onClick={() => inspectGraha(g.index, 0)}
                          title={`${g.name} — Moon 1`}
                          className={`px-1 py-0.5 rounded text-[8.5px] font-medium border transition ${
                            isTrackedP0
                              ? "bg-sky-400 text-black border-sky-300 font-semibold"
                              : "bg-white/5 border-white/15 text-sky-200/75 hover:bg-sky-500/25"
                          }`}
                        >
                          ☽1
                        </button>
                        <button
                          onClick={() => inspectGraha(g.index, 1)}
                          title={`${g.name} — Moon 2`}
                          className={`px-1 py-0.5 rounded text-[8.5px] font-medium border transition ${
                            isTrackedP1
                              ? "bg-sky-400 text-black border-sky-300 font-semibold"
                              : "bg-white/5 border-white/15 text-sky-200/75 hover:bg-sky-500/25"
                          }`}
                        >
                          ☽2
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-[9px] text-orange-200/45 leading-tight">
                *Exact Graha lanes lost in canon (TP 7.457–458); speeds placed between Sun (1,830) &amp;
                Nakṣatras (1,835). 176 Grahas total (88×2).
              </p>
            </div>

            {/* 3. 48-Hour 2-Sun Diurnal Cycle */}
            <div className="pt-2 border-t border-white/10">
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="font-semibold text-amber-300">
                  2-Sun Cycle (48h / 60 Muhūrta)
                </span>
                <button
                  onClick={togglePlay}
                  className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 hover:bg-amber-500/35 text-[10px]"
                >
                  {playing ? "⏸ Pause" : "▶ Play"}
                </button>
              </div>
              <input
                type="range"
                min={0}
                max={48}
                step={0.1}
                value={simHourUI}
                onChange={(e) => scrubHour(parseFloat(e.target.value))}
                className="w-full accent-amber-400 h-1.5 cursor-pointer"
              />
              <div className="flex justify-between text-[9.5px] text-amber-200/60">
                <span>0h Mid</span>
                <span>12h Sun1</span>
                <span>24h Mid</span>
                <span>36h Sun2</span>
                <span>48h</span>
              </div>
              <div className="flex flex-wrap items-center gap-1 mt-1.5">
                {SPEED_OPTIONS.map((sp) => (
                  <button
                    key={sp}
                    onClick={() => selectSpeed(sp)}
                    className={`px-1.5 py-0.5 rounded text-[10px] transition ${
                      speed === sp
                        ? "bg-amber-500 text-black font-semibold"
                        : "bg-white/10 text-amber-100/80 hover:bg-white/20"
                    }`}
                  >
                    {sp}×
                  </button>
                ))}
              </div>
            </div>

            {/* 4. Seasons & 184 Solar Vīthis */}
            <div className="pt-2 border-t border-white/10 space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-amber-300">
                  Seasons & 184 Solar Vīthis
                </span>
                <button
                  onClick={toggleYearSim}
                  className={`px-2 py-0.5 rounded text-[10px] border transition ${
                    yearSim
                      ? "bg-emerald-500 text-black border-emerald-400 font-semibold"
                      : "bg-white/5 border-white/15 text-amber-100/75 hover:bg-white/15"
                  }`}
                >
                  {yearSim ? "● Year Sim On" : "366d Year Sim"}
                </button>
              </div>
              <div className="flex justify-between text-[10px] text-amber-200/70">
                <span>Solar Day {yearDayUI}/366</span>
                <span className="text-emerald-300">{seasonInfo.season}</span>
              </div>
              <input
                type="range"
                min={1}
                max={366}
                step={1}
                value={yearDayUI}
                onChange={(e) => scrubYearDay(parseInt(e.target.value, 10))}
                className="w-full accent-emerald-400 h-1.5 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-amber-200/65">
                <span>Manual Solar Vīthi (#{vithiUI})</span>
                <span>{seasonInfo.ayana}</span>
              </div>
              <input
                type="range"
                min={1}
                max={184}
                step={1}
                value={vithiUI}
                onChange={(e) => scrubVithi(parseInt(e.target.value, 10))}
                className="w-full accent-amber-400 h-1.5 cursor-pointer"
              />
            </div>
          </div>
        )}
      </div>

      {/* Bottom Camera Presets */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-wrap justify-center gap-1.5 bg-[#050a18]/90 border border-amber-500/35 rounded-full px-3 py-1.5 z-10 shadow-xl max-w-[94vw]">
        {CAMERA_PRESETS.map((p) => (
          <button
            key={p.id}
            onClick={() => goToPreset(p)}
            className={`px-2.5 py-1 rounded-full text-xs font-medium transition ${
              activePreset === p.id
                ? "bg-amber-500 text-black font-semibold"
                : "text-amber-100/85 hover:bg-white/10"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  );
}