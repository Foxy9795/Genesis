import {Canvas, useFrame, useThree} from '@react-three/fiber';
import {Bloom, EffectComposer} from '@react-three/postprocessing';
import type {EffectComposer as PostComposer} from 'postprocessing';
import type {MutableRefObject} from 'react';
import React, {
  Component,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import {StarfieldBackdrop} from './components/PlanetShaders';
import {WorldEntities} from './components/WorldEntities';
import {WorldTerrain} from './components/WorldTerrain';
import {getConfig} from './constants';
import {InputSnapshot, useInput} from './input';
import {
  advanceSimulationFixedStep,
  createSimScheduler,
  resetSimScheduler,
} from './sim/scheduler';
import {POWER_SPECS} from './sim/definitions';
import {sampleRenderedTerrainHeight, WORLD_SIZE} from './sim/worldBoxGen';
import {maintainBattlePreview, type StepResult} from './sim/worldBoxSim';
import type {
  AccessibilitySettings,
  AtlasOverlayMode,
  GraphicsSettings,
  PowerId,
  TimeOfDayPreset,
  WorldBoxState,
} from './types';
import {GameState} from './utils/helper';

export type TouchMode = 'paint' | 'pan';

interface SceneProps {
  gameState: GameState;
  setGameState: React.Dispatch<React.SetStateAction<GameState>>;
  inputRef: MutableRefObject<InputSnapshot>;
  exitChat: (payload: Record<string, unknown>) => Promise<void>;
  gameStateRef: MutableRefObject<GameState>;
  worldRef: MutableRefObject<WorldBoxState>;
  heightRevision: number;
  floraRevision: number;
  terrainRevision: number;
  entityRevision: number;
  activePower: PowerId;
  brushRadius: number;
  touchMode: TouchMode;
  selectedUnitId: string | null;
  selectedBuildingId?: string | null;
  followUnitId: string | null;
  focusCoordsRef: MutableRefObject<{x: number; z: number; dist?: number} | null>;
  zoomDeltaRef: MutableRefObject<number>;
  isPaused: boolean;
  simSpeed: number;
  graphics: GraphicsSettings;
  accessibility: AccessibilitySettings;
  atlasMode: AtlasOverlayMode;
  onPaintPower: (wx: number, wz: number) => void;
  onRightClickFlagTool?: () => void;
  onHoverWorld?: (wx: number, wz: number) => void;
  onPerfSample?: (fps: number, avgMs: number) => void;
  onAdaptiveDowngrade?: () => void;
  onSelectUnit: (unitId: string) => void;
  onSimEffects: (res: StepResult, tickDone: boolean) => void;
  onZoomTier: (tier: ZoomTier) => void;
}

type ZoomTier = 'detail' | 'landscape' | 'overview';

function SceneBloom({enabled}: {enabled: boolean}) {
  const composer = useRef<PostComposer>(null);
  const dpr = useThree((state) => state.viewport.dpr);
  const {width, height} = useThree((state) => state.size);
  useEffect(() => {
    if (enabled) composer.current?.setSize(width, height);
  }, [enabled, dpr, width, height]);

  return <EffectComposer ref={composer} enabled={enabled} multisampling={0}>
    <Bloom luminanceThreshold={1.25} luminanceSmoothing={0.65} intensity={0.16} resolutionScale={0.3} />
  </EffectComposer>;
}

const INITIAL_CAMERA_PROPS = {
  fov: 45,
  near: 0.5,
  far: 7500,
  position: [0, 42, 64] as [number, number, number],
};

const tmpFwd = new THREE.Vector3();
const tmpRight = new THREE.Vector3();

const SKY_VERT = `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = `
  uniform vec3 uSunDir;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunGlowColor;
  uniform float uCloudTime;
  uniform float uCloudAmount;
  varying vec3 vWorldDir;

  float cloudHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 42.31);
    return fract(p.x * p.y);
  }

  float cloudNoise(vec2 p) {
    vec2 cell = floor(p);
    vec2 f = fract(p);
    f = f*f*(3.0 - 2.0*f);
    return mix(mix(cloudHash(cell), cloudHash(cell + vec2(1, 0)), f.x),
      mix(cloudHash(cell + vec2(0, 1)), cloudHash(cell + vec2(1, 1)), f.x), f.y);
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, 0.0, 1.0);
    vec3 sky = mix(uHorizonColor, uZenithColor, pow(h, 0.48));
    // Mie atmospheric scattering band near horizon
    float mieHorizon = pow(1.0 - h, 5.0) * 0.25;
    float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
    float halo = pow(sunDot, 10.0) * 0.42 + mieHorizon * (0.4 + 0.6 * sunDot);
    float disc = smoothstep(0.9986, 0.9996, sunDot) * 1.35;
    if (uCloudAmount > 0.0 && h > 0.015) {
      vec2 p = dir.xz * 2.6 / (h + 0.21) + vec2(uCloudTime * 0.025, -uCloudTime * 0.012);
      float mass = cloudNoise(p) * 0.68 + cloudNoise(p * 2.15) * 0.24 + cloudNoise(p * 4.8) * 0.08;
      float cover = smoothstep(0.51, 0.73, mass) * smoothstep(0.015, 0.14, h) * uCloudAmount;
      vec3 cloud = mix(vec3(0.34, 0.46, 0.55), vec3(0.91, 0.87, 0.78), smoothstep(0.38, 0.79, mass) + sunDot * 0.15);
      sky = mix(sky, cloud, cover * 0.75);
    }
    sky += uSunGlowColor * (halo + disc);
    gl_FragColor = vec4(sky, 1.0);
  }
`;

const LIGHTING_PRESETS: Record<
  TimeOfDayPreset,
  {
    sunDir: [number, number, number];
    sunColor: string;
    sunIntensity: number;
    ambientIntensity: number;
    hemiIntensity: number;
    zenith: string;
    horizon: string;
    fog: string;
    sunGlow: string;
    showStars: boolean;
  }
> = {
  Noon: {
    sunDir: [0.70, 0.56, 0.54],
    sunColor: '#fff2db',
    sunIntensity: 2.53,
    ambientIntensity: 0.24,
    hemiIntensity: 0.82,
    zenith: '#255c8b',
    horizon: '#adc5d6',
    fog: '#a9c0cf',
    sunGlow: '#fff2d6',
    showStars: false,
  },
  Golden: {
    sunDir: [0.82, 0.42, 0.40],
    sunColor: '#ffd49e',
    sunIntensity: 2.85,
    ambientIntensity: 0.24,
    hemiIntensity: 0.91,
    zenith: '#2b5599',
    horizon: '#e8b992',
    fog: '#e2b999',
    sunGlow: '#ffad66',
    showStars: false,
  },
  Dawn: {
    sunDir: [-0.80, 0.46, 0.35],
    sunColor: '#ffe0c4',
    sunIntensity: 2.62,
    ambientIntensity: 0.29,
    hemiIntensity: 0.88,
    zenith: '#2f5096',
    horizon: '#e6c0bf',
    fog: '#dec2cb',
    sunGlow: '#ffc299',
    showStars: false,
  },
  Twilight: {
    sunDir: [0.65, 0.48, -0.55],
    sunColor: '#b9d6ff',
    sunIntensity: 1.46,
    ambientIntensity: 0.49,
    hemiIntensity: 0.53,
    zenith: '#0d1936',
    horizon: '#2a3f70',
    fog: '#233661',
    sunGlow: '#9ec5ff',
    showStars: true,
  },
};

function ProceduralEnvironmentIBL({
  preset,
}: {
  preset: (typeof LIGHTING_PRESETS)[TimeOfDayPreset];
}) {
  const {gl, scene} = useThree();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    const skyGeo = new THREE.SphereGeometry(20, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        uTop: {value: new THREE.Color(preset.zenith)},
        uMid: {value: new THREE.Color(preset.horizon)},
        uBot: {value: new THREE.Color('#16304d')},
        uSun: {value: new THREE.Color(preset.sunColor)},
        uSunDir: {value: new THREE.Vector3(...preset.sunDir).normalize()},
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uBot;
        uniform vec3 uSun;
        uniform vec3 uSunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 col = d.y >= 0.0
            ? mix(uMid, uTop, pow(d.y, 0.5))
            : mix(uMid * 0.55, uBot, pow(-d.y, 0.6));
          float s = max(0.0, dot(d, normalize(uSunDir)));
          col += uSun * pow(s, 24.0) * 1.8;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const envMesh = new THREE.Mesh(skyGeo, skyMat);
    envScene.add(envMesh);

    const rt = pmrem.fromScene(envScene, 0.04);
    scene.environment = rt.texture;

    return () => {
      scene.environment = null;
      rt.dispose();
      skyGeo.dispose();
      skyMat.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, preset.zenith, preset.horizon, preset.sunColor, preset.sunDir]);

  return null;
}

function AmbientSunlightMotes({count = 240, color}: {count?: number; color: string}) {
  const ref = useRef<THREE.Points>(null);
  const positions = useMemo(() => {
    const arr = new Float32Array(count * 3);
    let s = 77123;
    const rand = () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < count; i++) {
      arr[i * 3] = (rand() - 0.5) * WORLD_SIZE * 0.85;
      arr[i * 3 + 1] = 2.5 + rand() * 14.0;
      arr[i * 3 + 2] = (rand() - 0.5) * WORLD_SIZE * 0.85;
    }
    return arr;
  }, [count]);

  useFrame(({clock}) => {
    if (ref.current) {
      ref.current.rotation.y = clock.getElapsedTime() * 0.012;
      ref.current.position.y = Math.sin(clock.getElapsedTime() * 0.4) * 0.6;
    }
  });

  return (
    <points ref={ref} frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial size={0.55} color={color} transparent opacity={0.42} sizeAttenuation depthWrite={false} />
    </points>
  );
}

function ClearAtmosphereSky({
  preset,
  sunDir,
  clouds,
  reducedMotion,
}: {
  preset: (typeof LIGHTING_PRESETS)[TimeOfDayPreset];
  sunDir: THREE.Vector3;
  clouds: boolean;
  reducedMotion: boolean;
}) {
  const skyMatRef = useRef<THREE.ShaderMaterial>(null);

  const skyUniforms = useMemo(
    () => ({
      uSunDir: {value: new THREE.Vector3(0.55, 0.85, 0.38).normalize()},
      uZenithColor: {value: new THREE.Color(preset.zenith)},
      uHorizonColor: {value: new THREE.Color(preset.horizon)},
      uSunGlowColor: {value: new THREE.Color(preset.sunGlow)},
      uCloudTime: {value: 0},
      uCloudAmount: {value: 0},
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useFrame(({clock}) => {
    if (!skyMatRef.current) return;
    skyMatRef.current.uniforms.uCloudAmount.value = clouds && !preset.showStars ? 1 : 0;
    skyMatRef.current.uniforms.uCloudTime.value = reducedMotion ? 0 : clock.elapsedTime;
    skyMatRef.current.uniforms.uSunDir.value.copy(sunDir).normalize();
    skyMatRef.current.uniforms.uZenithColor.value.set(preset.zenith);
    skyMatRef.current.uniforms.uHorizonColor.value.set(preset.horizon);
    skyMatRef.current.uniforms.uSunGlowColor.value.set(preset.sunGlow);
  });

  return (
    <group>
      <color attach="background" args={[preset.horizon]} />
      <fog attach="fog" args={[preset.fog, 1100, 4200]} />
      <mesh>
        <sphereGeometry args={[3800, 32, 24]} />
        <shaderMaterial
          ref={skyMatRef}
          vertexShader={SKY_VERT}
          fragmentShader={SKY_FRAG}
          uniforms={skyUniforms}
          side={THREE.BackSide}
          depthWrite={false}
        />
      </mesh>
      {preset.showStars && <StarfieldBackdrop count={1800} />}
    </group>
  );
}

function Scene({
  gameState,
  setGameState,
  inputRef,
  exitChat,
  gameStateRef,
  worldRef,
  heightRevision,
  floraRevision,
  terrainRevision,
  entityRevision,
  activePower,
  brushRadius,
  touchMode,
  selectedUnitId,
  selectedBuildingId,
  followUnitId,
  focusCoordsRef,
  zoomDeltaRef,
  isPaused,
  simSpeed,
  graphics,
  accessibility,
  atlasMode,
  onPaintPower,
  onRightClickFlagTool,
  onHoverWorld,
  onPerfSample,
  onAdaptiveDowngrade,
  onSelectUnit,
  onSimEffects,
  onZoomTier,
}: SceneProps): React.ReactElement {
  const {camera, gl, invalidate, size} = useThree();
  const sunLightRef = useRef<THREE.DirectionalLight>(null);
  const getWorldBound = () => (worldRef.current.worldSize || WORLD_SIZE) * 0.48;
  const getMaxZoomDist = () => Math.max(1250, (worldRef.current.worldSize || WORLD_SIZE) * 0.65);
  const lightPreset = LIGHTING_PRESETS[accessibility.timeOfDay] ?? LIGHTING_PRESETS.Noon;
  const sunDirRef = useRef(new THREE.Vector3(...lightPreset.sunDir).normalize());
  const reticleRef = useRef<THREE.Mesh>(null);

  const isStartPreview = gameState.status === 'START';
  const camStateRef = useRef({
    targetX: 0,
    targetZ: 0,
    pivotY: 0,
    yaw: isStartPreview ? 0.15 : 0.35,
    pitch: isStartPreview ? 0.34 : 0.72,
    dist: isStartPreview ? 44 : 360,
    goalX: 0,
    goalZ: 0,
    goalYaw: isStartPreview ? 0.15 : 0.35,
    goalPitch: isStartPreview ? 0.34 : 0.72,
    goalDist: isStartPreview ? 44 : 360,
    orbiting: false,
    panning: false,
    painting: false,
    dragDist: 0,
    lastX: 0,
    lastY: 0,
    pinchDist: 0,
    lastPaintMs: 0,
    lastHoverMs: 0,
  });

  const previewSchedulerRef = useRef(createSimScheduler());
  const simSchedulerRef = useRef(createSimScheduler());
  const shadowState = useRef({dirty: true, last: -Infinity, x: 0, z: 0, half: 0});
  const shadowBasis = useMemo(() => ({
    center: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(),
  }), []);
  const zoomTierRef = useRef<ZoomTier>('detail');
  const perfAccumRef = useRef({frames: 0, elapsed: 0, slowSec: 0, warmup: 1.5});
  const lastFrameTimeRef = useRef(performance.now());
  const prevStatusRef = useRef(gameState.status);
  const lastCancelRef = useRef(false);
  const keysExtraRef = useRef({q: false, e: false});
  const activePointersRef = useRef<Set<number>>(new Set());

  const isDiscretePower =
    activePower === 'inspect' ||
    activePower === 'spawn_bot_rival' ||
    activePower === 'rally_flag' ||
    activePower === 'hold_flag' ||
    activePower === 'spawn_heavy' ||
    activePower === 'spawn_scout' ||
    activePower === 'build_tower' ||
    activePower === 'build_mine' ||
    activePower === 'build_market' ||
    activePower === 'build_barracks' ||
    activePower === 'build_farm' ||
    activePower === 'build_granary' ||
    activePower === 'build_academy' ||
    activePower === 'build_workshop' ||
    activePower === 'build_sanctuary' ||
    activePower === 'build_shelter' ||
    activePower === 'spawn_champion' ||
    activePower === 'meteor' ||
    activePower === 'tsar_bomb' ||
    activePower === 'tornado' ||
    activePower === 'flood' ||
    activePower === 'rain_cloud' ||
    activePower === 'snow_cloud' ||
    activePower === 'lightning' ||
    activePower === 'volcano' ||
    activePower === 'whisper_war' ||
    activePower === 'friendship' ||
    activePower === 'spawn_dragon' ||
    activePower === 'spawn_ufo';

  useEffect(() => {
    // A hidden tab is paused. Reset the real-time origin on both visibility changes.
    const resetFrameTime = () => {
      lastFrameTimeRef.current = performance.now();
      perfAccumRef.current = {frames: 0, elapsed: 0, slowSec: 0, warmup: 1.5};
    };
    document.addEventListener('visibilitychange', resetFrameTime);
    return () => document.removeEventListener('visibilitychange', resetFrameTime);
  }, []);

  useEffect(() => {
    lastFrameTimeRef.current = performance.now();
    perfAccumRef.current = {frames: 0, elapsed: 0, slowSec: 0, warmup: 1.5};
  }, [isPaused, gameState.status, graphics.preset, graphics.dpr]);

  useEffect(() => {
    shadowState.current.dirty = true;
  }, [heightRevision, floraRevision, entityRevision, lightPreset, graphics.shadowMapSize]);

  // Reset any active drag/paint state when menus pause gameplay
  useEffect(() => {
    if (isPaused) {
      activePointersRef.current.clear();
      camStateRef.current.orbiting = false;
      camStateRef.current.panning = false;
      camStateRef.current.painting = false;
      camStateRef.current.pinchDist = 0;
    }
  }, [isPaused]);

  useEffect(() => {
    const canvas = gl.domElement;
    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onPointerDown = (e: PointerEvent) => {
      activePointersRef.current.add(e.pointerId);
      const cs = camStateRef.current;
      cs.lastX = e.clientX;
      cs.lastY = e.clientY;
      cs.dragDist = 0;

      if (activePointersRef.current.size > 1) {
        cs.painting = false;
        cs.orbiting = false;
        cs.panning = false;
        return;
      }

      if (e.button === 2 || (e.button === 0 && e.altKey)) {
        cs.orbiting = true;
      } else if (
        e.button === 1 ||
        (e.button === 0 && (e.shiftKey || touchMode === 'pan'))
      ) {
        cs.panning = true;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const cs = camStateRef.current;
      const dx = e.clientX - cs.lastX;
      const dy = e.clientY - cs.lastY;
      cs.lastX = e.clientX;
      cs.lastY = e.clientY;
      if (cs.orbiting || cs.panning || cs.painting) {
        cs.dragDist += Math.hypot(dx, dy);
      }

      if (activePointersRef.current.size > 1) {
        cs.painting = false;
        return;
      }

      if (cs.orbiting) {
        const sens = 0.0062 * accessibility.mouseSensitivity;
        cs.goalYaw -= dx * sens;
        cs.goalPitch = THREE.MathUtils.clamp(
          cs.goalPitch + dy * sens * (accessibility.invertY ? -1 : 1),
          0.18,
          1.45,
        );
      } else if (cs.panning) {
        const bound = getWorldBound();
        const panScale = cs.dist * 0.0017;
        const cosY = Math.cos(cs.yaw);
        const sinY = Math.sin(cs.yaw);
        cs.goalX = THREE.MathUtils.clamp(
          cs.goalX - (dx * cosY + dy * sinY) * panScale,
          -bound,
          bound,
        );
        cs.goalZ = THREE.MathUtils.clamp(
          cs.goalZ - (-dx * sinY + dy * cosY) * panScale,
          -bound,
          bound,
        );
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      activePointersRef.current.delete(e.pointerId);
      const cs = camStateRef.current;
      if (e.button === 2 && cs.dragDist < 4 && onRightClickFlagTool) {
        onRightClickFlagTool();
      }
      if (activePointersRef.current.size === 0) {
        cs.orbiting = false;
        cs.panning = false;
        cs.painting = false;
      }
    };

    const onWindowBlur = () => {
      activePointersRef.current.clear();
      const cs = camStateRef.current;
      cs.orbiting = false;
      cs.panning = false;
      cs.painting = false;
      keysExtraRef.current.q = false;
      keysExtraRef.current.e = false;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cs = camStateRef.current;
      cs.goalDist = THREE.MathUtils.clamp(
        cs.goalDist * (1 + e.deltaY * 0.0011),
        10,
        getMaxZoomDist(),
      );
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const cs = camStateRef.current;
        cs.painting = false;
        cs.panning = false;
        cs.orbiting = false;
        const d = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY,
        );
        if (cs.pinchDist > 0) {
          const ratio = cs.pinchDist / Math.max(1, d);
          cs.goalDist = THREE.MathUtils.clamp(cs.goalDist * ratio, 10, getMaxZoomDist());
        }
        cs.pinchDist = d;
      }
    };
    const onTouchEnd = () => {
      camStateRef.current.pinchDist = 0;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'KeyQ') keysExtraRef.current.q = true;
      if (e.code === 'KeyE') keysExtraRef.current.e = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyQ') keysExtraRef.current.q = false;
      if (e.code === 'KeyE') keysExtraRef.current.e = false;
    };

    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('blur', onWindowBlur);
    canvas.addEventListener('wheel', onWheel, {passive: false});
    canvas.addEventListener('touchmove', onTouchMove, {passive: true});
    window.addEventListener('touchend', onTouchEnd);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    return () => {
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('blur', onWindowBlur);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [gl, touchMode, activePower, accessibility.mouseSensitivity, accessibility.invertY, onRightClickFlagTool]);

  // Real Frame-Rate Limiter Scheduler when targetFpsLimit is 30/60/90/120
  useEffect(() => {
    if (isPaused || graphics.targetFpsLimit === 0) return;
    let rafId = 0;
    let nextDraw: number | undefined;
    const interval = 1000 / graphics.targetFpsLimit;
    const loop = (now: number) => {
      nextDraw ??= now;
      const lateness = now - nextDraw;
      if (lateness >= -0.5) {
        nextDraw += interval * (1 + Math.max(0, Math.floor(lateness / interval)));
        invalidate();
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [graphics.targetFpsLimit, invalidate, isPaused]);

  // Portrait aspect camera FOV adaptation
  useEffect(() => {
    const pCam = camera as THREE.PerspectiveCamera;
    if (!pCam.isPerspectiveCamera) return;
    const aspect = size.width / Math.max(1, size.height);
    const targetFov =
      aspect < 1 ? Math.min(78, 45 / Math.pow(Math.max(aspect, 0.45), 0.42)) : 45;
    if (Math.abs(pCam.fov - targetFov) > 0.5) {
      pCam.fov = targetFov;
      pCam.updateProjectionMatrix();
    }
  }, [camera, size.width, size.height]);

  useFrame(({clock}) => {
    const nowPerf = performance.now();
    const rawRealDelta = Math.max(0, (nowPerf - lastFrameTimeRef.current) / 1000);
    lastFrameTimeRef.current = nowPerf;
    const renderSamples = (window as Window & {genesisRenderSamples?: number[]}).genesisRenderSamples;
    if (Array.isArray(renderSamples) && renderSamples.length < 300 && rawRealDelta > 0) renderSamples.push(rawRealDelta * 1000);
    const dt = Math.min(rawRealDelta, 0.1);
    const input = inputRef.current;

    if (onPerfSample && !isPaused && document.visibilityState !== 'hidden' && rawRealDelta < 3) {
      if (perfAccumRef.current.warmup > 0) perfAccumRef.current.warmup -= rawRealDelta;
      perfAccumRef.current.frames += 1;
      perfAccumRef.current.elapsed += rawRealDelta;
      if (perfAccumRef.current.elapsed >= 1.0) {
        const fps = Math.round(perfAccumRef.current.frames / perfAccumRef.current.elapsed);
        const avgMs = (perfAccumRef.current.elapsed * 1000) / Math.max(1, perfAccumRef.current.frames);
        perfAccumRef.current.frames = 0;
        perfAccumRef.current.elapsed = 0;
        onPerfSample(fps, Math.round(avgMs * 10) / 10);
        if (perfAccumRef.current.warmup <= 0 && graphics.adaptiveQuality && graphics.dpr >= 1 && onAdaptiveDowngrade) {
          if (avgMs > 38) {
            perfAccumRef.current.slowSec += 1;
            if (perfAccumRef.current.slowSec >= 3) {
              perfAccumRef.current.slowSec = 0;
              onAdaptiveDowngrade();
            }
          } else {
            perfAccumRef.current.slowSec = 0;
          }
        }
      }
    }

    if (input) {
      const cancelPressed = input.actions.cancel;
      if (cancelPressed && !lastCancelRef.current) {
        const currentStatus = gameStateRef.current.status;
        // App.tsx handles Escape during PLAYING (Game Menu & Modals); only handle PAUSED/START here
        if (currentStatus === 'PAUSED') {
          setGameState((prev) => ({...prev, status: 'PLAYING'}));
        } else if (currentStatus === 'START') {
          exitChat({}).catch(() => {});
        }
      }
      lastCancelRef.current = cancelPressed;
    }

    if (prevStatusRef.current !== gameState.status) {
      prevStatusRef.current = gameState.status;
      resetSimScheduler(previewSchedulerRef.current);
    }

    if (gameState.status === 'START' && !isPaused) {
      advanceSimulationFixedStep(
        worldRef.current,
        previewSchedulerRef.current,
        Math.min(1.0, rawRealDelta),
        1.35,
        {
          monthDurationSecOverride: 1.5,
          afterMonthlyStep: maintainBattlePreview,
        },
      );
    } else if (gameState.status === 'PLAYING' && !isPaused && !document.hidden && simSpeed > 0) {
      const summary = advanceSimulationFixedStep(
        worldRef.current,
        simSchedulerRef.current,
        rawRealDelta,
        simSpeed,
      );
      const tickDone = summary.monthlyStepsRun > 0;
      const combinedRes = summary.combinedResult;
      if (
        tickDone ||
        combinedRes.terrainDirty ||
        combinedRes.heightsDirty ||
        combinedRes.floraDirty ||
        combinedRes.entitiesChanged
      ) {
        onSimEffects(combinedRes, tickDone);
      }
    }

    const cs = camStateRef.current;

    if (zoomDeltaRef.current !== 0) {
      cs.goalDist = THREE.MathUtils.clamp(cs.goalDist * (1 + zoomDeltaRef.current), 10, getMaxZoomDist());
      zoomDeltaRef.current = 0;
    }

    sunDirRef.current.set(...lightPreset.sunDir).normalize();
    const sunlight = sunLightRef.current;
    const shadow = shadowState.current;
    const shadowHalf = Math.max(29, Math.min(340, cs.dist * 1.02));
    const recenter = Math.abs(shadow.half - shadowHalf) > Math.max(5, shadowHalf * 0.07) ||
      Math.hypot(shadow.x - cs.targetX, shadow.z - cs.targetZ) > Math.max(1.6, shadowHalf * 0.025);
    const movingUnits = gameState.status === 'START' || (!isPaused && simSpeed > 0);
    const presetShadowFps = graphics.preset === 'Performance' ? 10 : graphics.preset === 'Balanced' ? 15 : 24;
    const shadowFps = cs.dist > 340 ? 7 : cs.dist > 160 ? Math.min(12, presetShadowFps) : presetShadowFps;
    if (sunlight && (shadow.dirty || recenter || movingUnits) && nowPerf - shadow.last >= 1000 / (recenter ? 30 : shadowFps)) {
      shadow.dirty = false;
      shadow.last = nowPerf;
      shadow.x = cs.targetX;
      shadow.z = cs.targetZ;
      shadow.half = shadowHalf;
      const sun = sunDirRef.current;
      const {center, right, up} = shadowBasis;
      const texel = shadowHalf * 2 / graphics.shadowMapSize;
      right.set(sun.z, 0, -sun.x).normalize();
      up.crossVectors(sun, right);
      const groundY = Math.max(0, sampleRenderedTerrainHeight(worldRef.current, shadow.x, shadow.z, graphics.terrainSegments));
      center.set(shadow.x, groundY, shadow.z);
      const alongRight = center.dot(right), alongUp = center.dot(up);
      center.addScaledVector(right, Math.round(alongRight / texel) * texel - alongRight);
      center.addScaledVector(up, Math.round(alongUp / texel) * texel - alongUp);
      sunlight.position.copy(center).addScaledVector(sun, 320);
      sunlight.target.position.copy(center);
      sunlight.target.updateMatrixWorld();
      const map = sunlight.shadow.map;
      if (map && map.width !== graphics.shadowMapSize) {
        map.setSize(graphics.shadowMapSize, graphics.shadowMapSize);
      }
      const camera = sunlight.shadow.camera;
      camera.left = camera.bottom = -shadowHalf;
      camera.right = camera.top = shadowHalf;
      const depth = 78 + shadowHalf * 1.13;
      camera.near = Math.max(1, 320 - depth);
      camera.far = 320 + depth;
      sunlight.shadow.bias = -0.055 / (camera.far - camera.near);
      sunlight.shadow.normalBias = THREE.MathUtils.clamp(texel * 0.47, 0.025, 0.16);
      camera.updateProjectionMatrix();
      sunlight.shadow.needsUpdate = true;
    }

    if (focusCoordsRef.current) {
      cs.goalX = focusCoordsRef.current.x;
      cs.goalZ = focusCoordsRef.current.z;
      if (focusCoordsRef.current.dist) cs.goalDist = focusCoordsRef.current.dist;
      focusCoordsRef.current = null;
    }

    if (gameState.status === 'START') {
      const t = clock.getElapsedTime();
      if (!accessibility.reducedMotion) {
        cs.goalX = Math.sin(t * 0.18) * 10;
        cs.goalZ = Math.cos(t * 0.15) * 4;
        cs.goalPitch = 0.28 + Math.sin(t * 0.22) * 0.06;
        cs.goalDist = 39 + Math.sin(t * 0.16) * 6;
        cs.yaw += dt * 0.15;
        cs.goalYaw = cs.yaw;
      } else {
        cs.goalX = 0;
        cs.goalZ = 0;
        cs.goalPitch = 0.32;
        cs.goalDist = 40;
      }
    } else if (followUnitId) {
      const targetUnit = worldRef.current.units.find((u) => u.id === followUnitId);
      if (targetUnit) {
        cs.goalX = targetUnit.x;
        cs.goalZ = targetUnit.z;
        cs.goalDist = Math.min(cs.goalDist, 26);
      }
    } else if (gameState.status === 'PLAYING' && !isPaused && input) {
      const panSpd = cs.dist * 0.88 * dt;
      tmpFwd.set(-Math.sin(cs.yaw), 0, -Math.cos(cs.yaw));
      tmpRight.set(Math.cos(cs.yaw), 0, -Math.sin(cs.yaw));
      const fwd = (input.actions.up ? 1 : 0) - (input.actions.down ? 1 : 0);
      const str = (input.actions.right ? 1 : 0) - (input.actions.left ? 1 : 0);
      const bound = getWorldBound();
      cs.goalX = THREE.MathUtils.clamp(
        cs.goalX + (tmpFwd.x * fwd + tmpRight.x * str) * panSpd,
        -bound,
        bound,
      );
      cs.goalZ = THREE.MathUtils.clamp(
        cs.goalZ + (tmpFwd.z * fwd + tmpRight.z * str) * panSpd,
        -bound,
        bound,
      );
      if (keysExtraRef.current.q) cs.goalYaw += dt * 1.4;
      if (keysExtraRef.current.e) cs.goalYaw -= dt * 1.4;
    }

    const damp = 1 - Math.exp(-8.5 * dt);
    cs.targetX = THREE.MathUtils.lerp(cs.targetX, cs.goalX, damp);
    cs.targetZ = THREE.MathUtils.lerp(cs.targetZ, cs.goalZ, damp);
    cs.yaw = THREE.MathUtils.lerp(cs.yaw, cs.goalYaw, damp);
    cs.pitch = THREE.MathUtils.lerp(cs.pitch, cs.goalPitch, damp);
    cs.dist = THREE.MathUtils.lerp(cs.dist, cs.goalDist, damp);
    const tier = cs.dist > (zoomTierRef.current === 'overview' ? 308 : 340) ? 'overview'
      : cs.dist > (zoomTierRef.current === 'detail' ? 152 : 130) ? 'landscape' : 'detail';
    if (tier !== zoomTierRef.current) {
      zoomTierRef.current = tier;
      onZoomTier(tier);
    }

    const world = worldRef.current;
    const followTerrain = 1 - THREE.MathUtils.smoothstep(cs.dist, 50, 180);
    const groundY = followTerrain > 0
      ? Math.max(0, sampleRenderedTerrainHeight(world, cs.targetX, cs.targetZ, graphics.terrainSegments)) : 0;
    cs.pivotY = THREE.MathUtils.lerp(cs.pivotY, groundY * followTerrain, 1 - Math.exp(-4.5 * dt));
    const cosP = Math.cos(cs.pitch);
    camera.position.set(
      cs.targetX + cs.dist * cosP * Math.sin(cs.yaw),
      cs.pivotY + cs.dist * Math.sin(cs.pitch),
      cs.targetZ + cs.dist * cosP * Math.cos(cs.yaw),
    );
    const cameraGround = sampleRenderedTerrainHeight(worldRef.current, camera.position.x, camera.position.z, graphics.terrainSegments);
    const lift = Math.max(0, cameraGround + 3.5 - camera.position.y);
    camera.position.y += lift;
    camera.lookAt(cs.targetX, cs.pivotY + lift, cs.targetZ);
    if (import.meta.env.DEV) {
      (window as Window & {genesisCamera?: number[]}).genesisCamera =
        [cs.targetX, cs.targetZ, camera.position.y, cs.pivotY + lift, cs.pitch];
    }
    camera.updateMatrixWorld();

    if (reticleRef.current) {
      if (touchMode === 'pan' && activePower !== 'inspect') {
        reticleRef.current.visible = false;
      } else if (reticleRef.current.visible) {
        const ck = POWER_SPECS[activePower]?.controlKind ?? 'single';
        const displayRadius =
          activePower === 'found_colony'
            ? 5.5
            : ck === 'single' || ck === 'building'
              ? 3.2
              : ck === 'discrete_spawn' || ck === 'discrete_tree'
                ? 4.6
                : brushRadius;
        const pulse = 1 + Math.sin(clock.getElapsedTime() * 6) * 0.04;
        reticleRef.current.scale.setScalar(displayRadius * pulse);
      }
    }
  });

  const updateReticle = useCallback(
    (point: THREE.Vector3) => {
      if (!reticleRef.current) return;
      if (touchMode === 'pan' && activePower !== 'inspect') {
        reticleRef.current.visible = false;
        return;
      }
      reticleRef.current.visible = true;
      const y = Math.max(0.08, sampleRenderedTerrainHeight(worldRef.current, point.x, point.z, graphics.terrainSegments) + 0.18);
      reticleRef.current.position.set(point.x, y, point.z);
    },
    [worldRef, graphics.terrainSegments, touchMode, activePower],
  );

  const handleSelectUnitSafe = useCallback(
    (unitId: string) => {
      if (camStateRef.current.dragDist > 8) return;
      if (activePower === 'inspect') {
        onSelectUnit(unitId);
      }
    },
    [activePower, onSelectUnit],
  );

  return (
    <group>
      {/* Direct sunlight and diffuse bounce from the sky and ground. */}
      <ambientLight color={getConfig('ambientColor')} intensity={lightPreset.ambientIntensity} />
      <hemisphereLight
        color={getConfig('hemiSkyColor')}
        groundColor={getConfig('hemiGroundColor')}
        intensity={lightPreset.hemiIntensity}
      />
      <directionalLight
        ref={sunLightRef}
        intensity={lightPreset.sunIntensity}
        color={lightPreset.sunColor}
        castShadow
        shadow-autoUpdate={false}
        shadow-mapSize={[graphics.shadowMapSize, graphics.shadowMapSize]}
        shadow-camera-near={5}
        shadow-camera-far={1200}
        shadow-camera-left={-340}
        shadow-camera-right={340}
        shadow-camera-top={340}
        shadow-camera-bottom={-340}
        shadow-bias={-0.0008}
        shadow-normalBias={0.08}
      />

      <ProceduralEnvironmentIBL preset={lightPreset} />
      <ClearAtmosphereSky
        preset={lightPreset}
        sunDir={sunDirRef.current}
        clouds={graphics.shadowMapSize >= 2048}
        reducedMotion={accessibility.reducedMotion}
      />
      {!accessibility.reducedMotion && (
        <AmbientSunlightMotes count={340} color={lightPreset.sunGlow} />
      )}

      <WorldTerrain
        worldRef={worldRef}
        heightRevision={heightRevision}
        terrainRevision={terrainRevision}
        segments={graphics.terrainSegments}
        waterQuality={graphics.preset === 'Performance' ? 'low' : 'high'}
        showBorders={accessibility.showBorders}
        atlasMode={atlasMode}
        sunDir={sunDirRef.current}
        terrainSun={lightPreset.sunDir}
        skyHorizonColor={lightPreset.horizon}
        skyFogColor={lightPreset.fog}
        onPointerDown={(e) => {
          if (gameState.status !== 'PLAYING' || isPaused) return;
          if (activePointersRef.current.size > 1) return;
          if (
            e.button === 0 &&
            !e.shiftKey &&
            !e.altKey &&
            touchMode === 'paint' &&
            !isDiscretePower
          ) {
            e.stopPropagation();
            camStateRef.current.painting = true;
            updateReticle(e.point);
            onPaintPower(e.point.x, e.point.z);
            camStateRef.current.lastPaintMs = performance.now();
          }
        }}
        onPointerUp={() => {
          camStateRef.current.painting = false;
        }}
        onPointerMove={(e) => {
          if (gameState.status !== 'PLAYING' || isPaused) return;
          e.stopPropagation();
          updateReticle(e.point);
          const nowMs = performance.now();
          if (onHoverWorld && nowMs - camStateRef.current.lastHoverMs > 160) {
            camStateRef.current.lastHoverMs = nowMs;
            onHoverWorld(e.point.x, e.point.z);
          }
          if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
            camStateRef.current.painting = false;
          }
          if (
            camStateRef.current.painting &&
            activePointersRef.current.size <= 1 &&
            touchMode === 'paint' &&
            !isDiscretePower &&
            performance.now() - camStateRef.current.lastPaintMs > 70
          ) {
            camStateRef.current.lastPaintMs = performance.now();
            onPaintPower(e.point.x, e.point.z);
          }
        }}
        onPointerOut={() => {
          camStateRef.current.painting = false;
          if (reticleRef.current) reticleRef.current.visible = false;
        }}
        onClick={(e) => {
          if (gameState.status !== 'PLAYING' || isPaused) return;
          e.stopPropagation();
          if (camStateRef.current.dragDist > 8 || activePointersRef.current.size > 1) return;
          if (touchMode === 'pan' || (touchMode === 'paint' && isDiscretePower)) {
            onPaintPower(e.point.x, e.point.z);
          }
        }}
      />

      <WorldEntities
        worldRef={worldRef}
        heightRevision={heightRevision}
        floraRevision={floraRevision}
        entityRevision={entityRevision}
        selectedUnitId={selectedUnitId}
        selectedBuildingId={selectedBuildingId}
        canSelectUnit={activePower === 'inspect' && !isPaused}
        showCityLabels={gameState.status === 'PLAYING' && !isPaused}
        playerColor={accessibility.playerFactionColor}
        botColor={accessibility.botFactionColor}
        vegetationDensity={graphics.vegetationDensity}
        treeShadows={graphics.shadowMapSize >= 2048}
        terrainSegments={graphics.terrainSegments}
        fogOfWar={accessibility.fogOfWar}
        onSelectUnit={handleSelectUnitSafe}
      />

      <mesh ref={reticleRef} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.88, 1.0, 36]} />
        <meshBasicMaterial
          color={activePower === 'inspect' ? '#38bdf8' : '#facc15'}
          side={THREE.DoubleSide}
          transparent
          opacity={0.92}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

function canCreateWebGLContext(): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 1;
    probeCanvas.height = 1;
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    probeCanvas.width = 0;
    probeCanvas.height = 0;
    return true;
  } catch {
    return false;
  }
}

function WebGlUnavailableFallback(): React.ReactElement {
  return (
    <div
      role="alert"
      className="w-full h-full flex items-center justify-center bg-zinc-950 text-zinc-300 p-6 text-center text-sm">
      3D graphics unavailable on this device or browser tab.
    </div>
  );
}

const WEBGL_CONTEXT_ERROR_RE = /webgl2? context/i;

interface CanvasErrorBoundaryProps {
  readonly children: React.ReactNode;
}
interface CanvasErrorBoundaryState {
  readonly error: Error | null;
}

class CanvasErrorBoundary extends Component {
  declare readonly props: CanvasErrorBoundaryProps;
  state: CanvasErrorBoundaryState = {error: null};

  static getDerivedStateFromError(error: Error): CanvasErrorBoundaryState {
    return {error};
  }

  componentDidCatch(error: Error): void {
    if (WEBGL_CONTEXT_ERROR_RE.test(error?.message ?? '')) {
      console.error(error);
    }
  }

  render(): React.ReactNode {
    const {error} = this.state;
    if (error) {
      if (!WEBGL_CONTEXT_ERROR_RE.test(error.message ?? '')) {
        throw error;
      }
      return <WebGlUnavailableFallback />;
    }
    return this.props.children;
  }
}

export const Game = React.memo(function Game({
  gameState,
  setGameState,
  exitChat,
  gameStateRef,
  externalInputRef,
  worldRef,
  heightRevision,
  floraRevision,
  terrainRevision,
  entityRevision,
  activePower,
  brushRadius,
  touchMode,
  selectedUnitId,
  selectedBuildingId,
  followUnitId,
  focusCoordsRef,
  zoomDeltaRef,
  isPaused,
  simSpeed,
  graphics,
  accessibility,
  atlasMode,
  onPaintPower,
  onRightClickFlagTool,
  onHoverWorld,
  onPerfSample,
  onAdaptiveDowngrade,
  onSelectUnit,
  onSimEffects,
}: {
  gameState: GameState;
  setGameState: React.Dispatch<React.SetStateAction<GameState>>;
  exitChat: (payload: Record<string, unknown>) => Promise<void>;
  gameStateRef: MutableRefObject<GameState>;
  externalInputRef?: MutableRefObject<InputSnapshot>;
  worldRef: MutableRefObject<WorldBoxState>;
  heightRevision: number;
  floraRevision: number;
  terrainRevision: number;
  entityRevision: number;
  activePower: PowerId;
  brushRadius: number;
  touchMode: TouchMode;
  selectedUnitId: string | null;
  selectedBuildingId?: string | null;
  followUnitId: string | null;
  focusCoordsRef: MutableRefObject<{x: number; z: number; dist?: number} | null>;
  zoomDeltaRef: MutableRefObject<number>;
  isPaused: boolean;
  simSpeed: number;
  graphics: GraphicsSettings;
  accessibility: AccessibilitySettings;
  atlasMode: AtlasOverlayMode;
  onPaintPower: (wx: number, wz: number) => void;
  onRightClickFlagTool?: () => void;
  onHoverWorld?: (wx: number, wz: number) => void;
  onPerfSample?: (fps: number, avgMs: number) => void;
  onAdaptiveDowngrade?: () => void;
  onSelectUnit: (unitId: string) => void;
  onSimEffects: (res: StepResult, tickDone: boolean) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useInput(containerRef, {enabled: true, externalInputRef});
  const [webGlAvailable] = useState(canCreateWebGLContext);
  const [zoomTier, setZoomTier] = useState<ZoomTier>('detail');
  // Preserve the preset near the ground and shade fewer pixels in wide views.
  const dprBudget = zoomTier === 'detail' ? graphics.dpr : Math.min(graphics.dpr,
    zoomTier === 'landscape' ? 1.25 : 1);
  const canvasDpr = useMemo<[number, number]>(() => [Math.min(1, dprBudget), dprBudget], [dprBudget]);

  const createGlRenderer = useCallback((canvas: HTMLCanvasElement | OffscreenCanvas | THREE.WebGLRendererParameters) => {
    // Fiber 8 passes the canvas directly. Hosted Fiber builds can pass renderer parameters.
    const params = 'getContext' in canvas ? {canvas} : canvas;
    const surface = params.canvas;
    const embedded = Boolean((window as Window & {chrome?: {webview?: unknown}}).chrome?.webview);
    const context = params.context ?? (surface && 'getContext' in surface ? surface.getContext('webgl2', {
      alpha: false,
      antialias: true,
      // The hosted campaign can go several display frames without a draw while paused or resizing.
      preserveDrawingBuffer: embedded,
      powerPreference: 'high-performance',
    }) : undefined);
    if (!context) throw new Error('Unable to start the WebGL 2 scene.');
    const renderer = new THREE.WebGLRenderer({
      ...params,
      context,
    });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.89;
    return renderer;
  }, []);

  return (
    <div ref={containerRef} className="w-full h-full canvas-wrapper">
      {webGlAvailable ? (
        <CanvasErrorBoundary>
          <Canvas
            shadows
            frameloop={isPaused || graphics.targetFpsLimit > 0 ? 'demand' : 'always'}
            dpr={canvasDpr}
            camera={INITIAL_CAMERA_PROPS}
            gl={createGlRenderer}>
            <Suspense fallback={null}>
              <Scene
                gameState={gameState}
                setGameState={setGameState}
                inputRef={inputRef}
                exitChat={exitChat}
                gameStateRef={gameStateRef}
                worldRef={worldRef}
                heightRevision={heightRevision}
                floraRevision={floraRevision}
                terrainRevision={terrainRevision}
                entityRevision={entityRevision}
                activePower={activePower}
                brushRadius={brushRadius}
                touchMode={touchMode}
                selectedUnitId={selectedUnitId}
                selectedBuildingId={selectedBuildingId}
                followUnitId={followUnitId}
                focusCoordsRef={focusCoordsRef}
                zoomDeltaRef={zoomDeltaRef}
                isPaused={isPaused}
                simSpeed={simSpeed}
                graphics={graphics}
                accessibility={accessibility}
                atlasMode={atlasMode}
                onPaintPower={onPaintPower}
                onRightClickFlagTool={onRightClickFlagTool}
                onHoverWorld={onHoverWorld}
                onPerfSample={onPerfSample}
                onAdaptiveDowngrade={onAdaptiveDowngrade}
                onSelectUnit={onSelectUnit}
                onSimEffects={onSimEffects}
                onZoomTier={setZoomTier}
              />

              {graphics.postProcessing && getConfig('enablePostProcessing') && <SceneBloom enabled={zoomTier === 'detail'} />}
            </Suspense>
          </Canvas>
        </CanvasErrorBoundary>
      ) : (
        <WebGlUnavailableFallback />
      )}
    </div>
  );
});
