import {useFrame} from '@react-three/fiber';
import React, {useEffect, useMemo, useRef} from 'react';
import * as THREE from 'three';
import {ShallowWaterFish} from './ShallowWaterFish';
import {useSurfaceTextures} from './SurfaceTextures';
import {bakeTerrainOcclusion} from './terrainOcclusion';
import {
  BIOME_ENUM,
  GRID_SIZE,
  sampleTerrainVertexHeight,
  WORLD_SIZE,
} from '../sim/worldBoxGen';
import type {AtlasOverlayMode, City, WorldBoxState} from '../types';

const TERRAIN_TEXTURES = ['meadow-color', 'meadow-normal', 'cliff-color', 'cliff-normal',
  'beach-color', 'beach-normal', 'snow-color', 'snow-normal', 'forest-floor-color', 'forest-floor-normal'] as const;

function hexToRgb01(hex: string): [number, number, number] {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

const WATER_VERT = `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAG = `
  uniform sampler2D uDepthTex;
  uniform sampler2D uLandscapeDetail;
  uniform float uWaterDetail;
  uniform float uDepthGrid;
  uniform float uWorldSize;
  uniform vec3 uSunDir;
  uniform float uTime;
  uniform vec3 uSkyColor;
  uniform vec3 uFogColor;
  varying vec3 vWorldPos;

  void main() {
    vec2 mapUv = vec2(vWorldPos.x, vWorldPos.z) / uWorldSize + 0.5;
    float edgeDist = max(abs(mapUv.x - 0.5), abs(mapUv.y - 0.5)) * 2.0;
    float inBounds = step(edgeDist, 1.0);

    // Shoreline follows the same two triangles per cell as the visible mesh.
    vec2 gridPos = clamp(mapUv, 0.0, 1.0) * (uDepthGrid - 1.0);
    vec2 cell = min(vec2(uDepthGrid - 2.0), floor(gridPos));
    vec2 fUv = gridPos - cell;
    vec2 baseUv = (cell + 0.5) / uDepthGrid;
    float stepUv = 1.0 / uDepthGrid;
    vec2 d10 = texture2D(uDepthTex, baseUv + vec2(stepUv, 0.0)).rg;
    vec2 d01 = texture2D(uDepthTex, baseUv + vec2(0.0, stepUv)).rg;
    vec2 bed;
    if (fUv.x + fUv.y <= 1.0) {
      vec2 d00 = texture2D(uDepthTex, baseUv).rg;
      bed = d00 + (d10 - d00) * fUv.x + (d01 - d00) * fUv.y;
    } else {
      vec2 d11 = texture2D(uDepthTex, baseUv + vec2(stepUv, stepUv)).rg;
      bed = d11 + (d01 - d11) * (1.0 - fUv.x) + (d10 - d11) * (1.0 - fUv.y);
    }
    float terrainH = inBounds > 0.5 ? bed.x : min(-5.0, bed.x - (edgeDist - 1.0) * 80.0);
    float sunExposure = mix(1.0, bed.y, inBounds);
    float waterDepth = -terrainH;
    vec2 p = vWorldPos.xz;
    vec2 dx = dFdx(p), dy = dFdy(p);
    float footprint = max(length(dx), length(dy));
    if (waterDepth <= 0.018) discard;

    vec2 advance = vec2(uTime * 0.008, -uTime * 0.005);
    mat2 swellScale = mat2(0.018, -0.003, 0.010, 0.010);
    vec2 swell = textureGrad(uLandscapeDetail, swellScale * p - advance, swellScale * dx, swellScale * dy).rg * 2.0 - 1.0;
    float rippleDetail = (1.0 - smoothstep(0.23, 1.6, footprint)) * uWaterDetail;
    vec2 ripple = vec2(0.0);
    if (rippleDetail > 0.01 || waterDepth < 0.51) {
      ripple = textureGrad(uLandscapeDetail, p * 0.045 + swell * 0.034 + advance * 2.4, dx * 0.045, dy * 0.045).gb * 2.0 - 1.0;
    }
    vec2 slope = swell * 0.073 + ripple * 0.069 * rippleDetail;
    vec3 waveN = normalize(vec3(slope.x, 1.0, slope.y));
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    float viewAngle = max(0.0, dot(waveN, V));
    float fresnel = 0.022 + 0.978 * pow(1.0 - viewAngle, 5.0);
    vec3 reflection = reflect(-V, waveN);
    float skyElevation = smoothstep(0.02, 0.78, reflection.y);
    vec3 sky = mix(uSkyColor, uSkyColor * vec3(0.28, 0.53, 0.83), skyElevation);
    float glint = pow(max(0.0, dot(waveN, normalize(L + V))), mix(74.0, 190.0, rippleDetail));

    float opticalDepth = waterDepth / max(0.28, viewAngle);
    float absorption = 1.0 - exp(-opticalDepth * 0.41);
    vec3 waterCol = mix(vec3(0.067, 0.229, 0.201), vec3(0.007, 0.041, 0.075), absorption);
    waterCol *= 0.93 + 0.23 * swell.y + 0.11 * ripple.y * rippleDetail;
    waterCol *= mix(vec3(0.61, 0.72, 0.86), vec3(1.0), sunExposure);
    // Moving light bands belong to the shallows and disappear in deep water or terrain shadow.
    if (rippleDetail > 0.10 && waterDepth < 1.75 && inBounds > 0.5) {
      vec2 under = p + slope * (1.6 + waterDepth);
      float beamA = sin(dot(under, vec2(1.42, 0.58)) + swell.x * 2.9 + uTime * 0.79);
      float beamB = sin(dot(under, vec2(-0.62, 1.28)) + ripple.y * 2.1 - uTime * 0.64);
      float caustic = pow(1.0 - abs(beamA * beamB), 7.0);
      float bedLight = smoothstep(0.05, 0.24, waterDepth) *
        (1.0 - smoothstep(0.53, 1.75, waterDepth)) * rippleDetail * sunExposure;
      waterCol += vec3(0.056, 0.093, 0.071) * caustic * bedLight;
    }
    vec3 lit = mix(waterCol, sky * 0.64, fresnel) + glint * sunExposure * vec3(0.64, 0.56, 0.44);
    float shoreBand = smoothstep(0.08, 0.18, waterDepth) *
      (1.0 - smoothstep(0.28, 0.51, waterDepth)) * inBounds;
    float wash = sin(waterDepth * 6.9 - uTime * 1.64 + swell.x * 3.2);
    float foam = shoreBand * smoothstep(0.50, 0.94, wash * 0.58 + ripple.x * 0.61);
    lit = mix(lit, vec3(0.46, 0.56, 0.52), foam * 0.44);

    float camDist = length(cameraPosition - vWorldPos);
    float fogFactor = smoothstep(1300.0, 4400.0, camDist);
    lit = mix(lit, uFogColor, fogFactor);

    float shoreFade = smoothstep(0.018, 0.25, waterDepth);
    float alpha = mix((absorption + (1.0 - absorption) * (0.12 + fresnel * 0.69)) * shoreFade,
      1.0, smoothstep(1.5, 3.8, waterDepth));
    alpha = max(alpha, fogFactor);
    gl_FragColor = vec4(lit, clamp(alpha, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Bake seamless noise once. Mipmaps remove fine detail as the camera pulls back.
function createLandscapeDetail(): THREE.DataTexture {
  const sz = 256;
  const data = new Uint8Array(sz * sz * 4);
  let s = 13371;
  const rand = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const makeOctave = (grid: number): Float32Array => {
    const g = new Float32Array(grid * grid);
    for (let i = 0; i < g.length; i++) g[i] = rand();
    return g;
  };
  const samplePeriodic = (g: Float32Array, grid: number, u: number, v: number): number => {
    const fx = u * grid;
    const fy = v * grid;
    const x0 = Math.floor(fx) % grid;
    const y0 = Math.floor(fy) % grid;
    const x1 = (x0 + 1) % grid;
    const y1 = (y0 + 1) % grid;
    const tx = fx - Math.floor(fx);
    const ty = fy - Math.floor(fy);
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const a = g[y0 * grid + x0] * (1 - sx) + g[y0 * grid + x1] * sx;
    const b = g[y1 * grid + x0] * (1 - sx) + g[y1 * grid + x1] * sx;
    return a * (1 - sy) + b * sy;
  };

  const oct1 = makeOctave(16);
  const oct2 = makeOctave(32);
  const oct3 = makeOctave(64);
  for (let y = 0; y < sz; y++) {
    const v = y / sz;
    for (let x = 0; x < sz; x++) {
      const u = x / sz;
      const broad = samplePeriodic(oct1, 16, u, v);
      const fine = samplePeriodic(oct2, 32, u, v);
      const grain = samplePeriodic(oct3, 64, u, v);
      const offset = (y * sz + x) * 4;
      data[offset] = Math.round(255 * (broad * 0.86 + fine * 0.14));
      data[offset + 1] = Math.round(255 * (fine * 0.67 + grain * 0.33));
      data[offset + 2] = Math.round(255 * grain);
      data[offset + 3] = 255;
    }
  }
  const detail = new THREE.DataTexture(data, sz, sz, THREE.RGBAFormat);
  detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
  detail.magFilter = THREE.LinearFilter;
  detail.minFilter = THREE.LinearMipmapLinearFilter;
  detail.generateMipmaps = true;
  detail.needsUpdate = true;
  return detail;
}

export function WorldTerrain({
  worldRef,
  heightRevision,
  terrainRevision,
  segments,
  waterQuality,
  showBorders,
  atlasMode,
  sunDir,
  terrainSun,
  skyHorizonColor,
  skyFogColor,
  onPointerMove,
  onPointerOut,
  onPointerDown,
  onPointerUp,
  onClick,
}: {
  worldRef: React.MutableRefObject<WorldBoxState>;
  heightRevision: number;
  terrainRevision: number;
  segments: number;
  waterQuality: 'low' | 'high';
  showBorders: boolean;
  atlasMode: AtlasOverlayMode;
  sunDir: THREE.Vector3;
  terrainSun: readonly [number, number, number];
  skyHorizonColor: string;
  skyFogColor: string;
  onPointerMove: (e: any) => void;
  onPointerOut: () => void;
  onPointerDown: (e: any) => void;
  onPointerUp: (e: any) => void;
  onClick: (e: any) => void;
}) {
  const landscapeDetail = useMemo(createLandscapeDetail, []);
  const [meadow, meadowNormal, cliff, cliffNormal, beach, beachNormal, snow, snowNormal, forestFloor, forestNormal] = useSurfaceTextures(TERRAIN_TEXTURES);
  const surfaceFlags = useRef({value: new THREE.Vector2()});
  surfaceFlags.current.value.set(atlasMode === 'natural' ? (showBorders ? 0.78 : 1) : 0, waterQuality === 'high' ? 1 : 0);
  const waterMatRef = useRef<THREE.ShaderMaterial>(null);
  const timeUniformRef = useRef({value: 0});

  const depthBundle = useMemo(() => {
    const stride = segments + 1;
    const heights = new Float32Array(stride * stride);
    const data = new Float32Array(stride * stride * 2);
    const tex = new THREE.DataTexture(data, stride, stride, THREE.RGFormat, THREE.FloatType);
    // The water shader interpolates the same triangles as the visible mesh.
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    return {heights, data, tex};
  }, [segments]);

  const worldSize = worldRef.current.worldSize || WORLD_SIZE;

  const terrainGeom = useMemo(() => {
    const g = new THREE.PlaneGeometry(worldSize, worldSize, segments, segments);
    g.rotateX(-Math.PI / 2);
    const count = g.attributes.position.count;
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aSoilCover', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aBiomeMasks', new THREE.BufferAttribute(new Float32Array(count * 4), 4));
    g.setAttribute('aExposure', new THREE.BufferAttribute(new Float32Array(count * 2).fill(1), 2));
    return g;
  }, [segments, worldSize]);

  // Apply world-space photographic materials to the existing relief and climate masks.
  const terrainMaterial = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.01,
      envMapIntensity: 0.24,
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTerrainTime = timeUniformRef.current;
      shader.uniforms.uLandscapeDetail = {value: landscapeDetail};
      shader.uniforms.uSurfaceFlags = surfaceFlags.current;
      Object.assign(shader.uniforms, {
        uMeadow: {value: meadow}, uMeadowNormal: {value: meadowNormal},
        uCliff: {value: cliff}, uCliffNormal: {value: cliffNormal},
        uBeach: {value: beach}, uBeachNormal: {value: beachNormal},
        uSnow: {value: snow}, uSnowNormal: {value: snowNormal},
        uWoodland: {value: forestFloor}, uWoodlandNormal: {value: forestNormal},
      });

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute vec4 aBiomeMasks;
           attribute vec3 aSoilCover;
           attribute vec2 aExposure;
           varying vec3 vWorldTerrainPos;
           varying vec3 vWorldTerrainNormal;
           varying vec4 vBiomeMasks;
           varying vec3 vSoilCover;
           varying vec2 vExposure;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vWorldTerrainPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
           vWorldTerrainNormal = normalize(mat3(modelMatrix) * objectNormal);
           vBiomeMasks = aBiomeMasks;
           vSoilCover = aSoilCover;
           vExposure = aExposure;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <shadowmap_pars_fragment>',
          THREE.ShaderChunk.shadowmap_pars_fragment.replace(
            'return mix( 1.0, shadow, shadowIntensity );',
            `vec2 edge = min(shadowCoord.xy, vec2(1.0) - shadowCoord.xy);
             float coverage = smoothstep(0.0, 0.19, min(edge.x, edge.y));
             return mix(1.0, shadow, shadowIntensity * coverage);`,
          ),
        )
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uTerrainTime;
           varying vec3 vWorldTerrainPos;
           varying vec3 vWorldTerrainNormal;
           varying vec4 vBiomeMasks;
           varying vec3 vSoilCover;
           varying vec2 vExposure;
           uniform sampler2D uLandscapeDetail;
           uniform vec2 uSurfaceFlags;
           uniform sampler2D uMeadow, uMeadowNormal, uCliff, uCliffNormal, uBeach, uBeachNormal, uSnow, uSnowNormal;
           uniform sampler2D uWoodland, uWoodlandNormal;
           vec2 rotateSurface(vec2 p) {
             return vec2(0.8 * p.x + 0.6 * p.y, -0.6 * p.x + 0.8 * p.y);
           }
           vec2 patchSeed(vec2 cell) {
             vec3 phase = fract(vec3(cell.xyx) * vec3(0.1031, 0.1030, 0.0973));
             phase += dot(phase, phase.yzx + 33.33);
             return fract((phase.xx + phase.yz) * phase.zy);
           }
           mat2 patchRotation(vec2 seed) {
             vec2 turn = seed * 2.0 - 1.0;
             turn *= inversesqrt(max(0.004, dot(turn, turn)));
             return mat2(turn.x, turn.y, -turn.y, turn.x);
           }
           void surfacePatches(vec2 world, float rate, out vec2 a, out vec2 b, out vec2 c, out vec3 weights) {
             // The triangular lattice gives each texel three overlapping patch neighborhoods.
             vec2 lattice = mat2(1.0, 0.0, -0.5773503, 1.154701) * world * rate;
             vec2 cell = floor(lattice);
             vec2 f = fract(lattice);
             float third = 1.0 - f.x - f.y;
             bool upper = third < 0.0;
             a = patchSeed(cell + (upper ? vec2(1.0) : vec2(0.0)));
             b = patchSeed(cell + vec2(1.0, 0.0));
             c = patchSeed(cell + vec2(0.0, 1.0));
             weights = upper ? vec3(-third, 1.0 - f.y, 1.0 - f.x) : vec3(third, f.x, f.y);
             weights *= weights;
             weights /= dot(weights, vec3(1.0));
           }
           vec3 samplePatch(sampler2D tex, vec2 uv, vec2 dx, vec2 dy, mat2 rotation, vec2 offset) {
             return textureGrad(tex, rotation * uv + offset, rotation * dx, rotation * dy).rgb;
           }
           vec3 patchMeadow(vec2 uv, vec2 dx, vec2 dy, vec2 a, vec2 b, vec2 c, vec3 w) {
             vec3 rgb = samplePatch(uMeadow, uv, dx, dy, patchRotation(a), a) * w.x +
                        samplePatch(uMeadow, uv, dx, dy, patchRotation(b), b) * w.y +
                        samplePatch(uMeadow, uv, dx, dy, patchRotation(c), c) * w.z;
             // Preserve the texture's contrast in overlap regions.
             return max(vec3(0.0), vec3(0.152, 0.216, 0.057) + (rgb - vec3(0.152, 0.216, 0.057)) *
               mix(1.0, inversesqrt(dot(w, w)), 0.52));
           }
           vec2 patchMeadowNormal(vec2 uv, vec2 dx, vec2 dy, vec2 seed) {
             mat2 rotation = patchRotation(seed);
             vec2 slope = samplePatch(uMeadowNormal, uv, dx, dy, rotation, seed).rg * 2.0 - 1.0;
             slope.y = -slope.y;
             return transpose(rotation) * slope;
           }
           vec3 flatNormal(sampler2D tex, vec2 uv) {
             vec2 bump = texture2D(tex, uv).rg * 2.0 - 1.0;
             return vec3(bump.x, 0.0, -bump.y);
           }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           vec3 surfaceBump = vec3(0.0);
           float surfaceRoughness = 0.88;
           vec3 worldNormal = normalize(vWorldTerrainNormal);
           if (uSurfaceFlags.x > 0.0) {
             vec3 p = vWorldTerrainPos;
             float footprint = max(length(dFdx(p.xz)), length(dFdy(p.xz)));
             float useCloseDetail = 1.0 - smoothstep(0.23, 1.35, footprint);
             vec3 variation = texture2D(uLandscapeDetail, rotateSurface(p.xz) * 0.0016).rgb;
             vec3 regional = texture2D(uLandscapeDetail, p.xz * 0.0042 + vec2(0.27, 0.61)).rgb;
             float tileBlend = smoothstep(0.39, 0.60, regional.r);
             float moisture = smoothstep(0.23, 0.76, variation.r * 0.54 + regional.r * 0.46);
             vec3 localTint = mix(vec3(1.02, 0.93, 0.73), vec3(0.64, 0.88, 0.61), moisture);
             vec2 a, b, c;
             vec3 weights;
             vec2 meadowUv = p.xz * 0.40;
             vec2 meadowDx = dFdx(meadowUv) * 0.76;
             vec2 meadowDy = dFdy(meadowUv) * 0.76;
             float photoDetail = 1.0 - smoothstep(0.20, 0.42, footprint);
             vec3 meadowBase = vec3(0.152, 0.216, 0.057);
             vec3 photo = meadowBase * (0.80 + regional.b * 0.38);
             if (photoDetail > 0.0) {
               surfacePatches(p.xz, 0.26, a, b, c, weights);
               photo = mix(photo, patchMeadow(meadowUv, meadowDx, meadowDy, a, b, c, weights), photoDetail);
             }
             vec3 grass = max(vec3(0.022, 0.036, 0.010), (photo - 0.092) * 1.35 + 0.082) * localTint;
             float growth = texture2D(uLandscapeDetail, rotateSurface(p.xz) * 0.0087 + vec2(0.47, 0.18)).g;
             grass *= 0.80 + 0.36 * growth;
             float altRock = smoothstep(9.0, 29.0, p.y) * 0.58;
             float rock = smoothstep(0.04, 0.20, 1.0 - worldNormal.y) * smoothstep(1.3, 6.0, p.y);
             rock = smoothstep(0.30, 0.66, max(rock, altRock) + (variation.g - 0.5) * 0.32);
             float gravel = smoothstep(0.38, 0.62, vSoilCover.x + (regional.g - 0.5) * 0.19);
             float woodland = smoothstep(.26, .83, vSoilCover.y + (growth - .5) * .34);
             float leafCover = woodland * mix(.31, .82, smoothstep(.20, .78, growth * .82 + regional.g * .18));
             vec2 forestUv = p.xz * .61;
             if (leafCover > .012) {
               vec3 distantLitter = mix(vec3(.119,.093,.065), vec3(.149,.144,.094), regional.g);
               float litterDetail = 1.0 - smoothstep(.15, .78, footprint);
               vec3 litter = distantLitter;
               if (litterDetail > .025) {
                 vec2 aWood, bWood, cWood;
                 vec3 softCells;
                 surfacePatches(p.xz + vec2(14.1, 7.8), .32, aWood, bWood, cWood, softCells);
                 vec2 woodDx = dFdx(forestUv);
                 vec2 woodDy = dFdy(forestUv);
                 vec3 spread = samplePatch(uWoodland, forestUv, woodDx, woodDy, patchRotation(aWood), aWood) * softCells.x +
                               samplePatch(uWoodland, forestUv, woodDx, woodDy, patchRotation(bWood), bWood) * softCells.y +
                               samplePatch(uWoodland, forestUv, woodDx, woodDy, patchRotation(cWood), cWood) * softCells.z;
                 litter = mix(distantLitter, spread * vec3(.83,.87,.82), litterDetail);
               }
               grass = mix(grass, litter, leafCover);
             }
             float alpine = (p.y - 24.0 - variation.r * 10.0) / 16.0 - (1.0 - worldNormal.y) * 1.5;
             float snowBreakup = texture2D(uLandscapeDetail, rotateSurface(p.xz) * 0.040).g;
             float snow = smoothstep(0.32, 0.47, max(vBiomeMasks.y * 0.67, alpine) + (snowBreakup - 0.5) * 0.29);
             float bankBreakup = (growth - 0.5) * 0.46 + (regional.g - 0.5) * 0.17;
             float shore = 1.0 - smoothstep(0.04, 0.53, p.y + bankBreakup);
             float drySand = smoothstep(0.28, 0.72, vBiomeMasks.z + (regional.g - 0.5) * 0.29 + (growth - 0.5) * 0.18);
             float grit = max(drySand, shore);
             vec3 color = grass;
             float grassRelief = 1.0 - smoothstep(0.12, 0.31, footprint);
             if (uSurfaceFlags.y > 0.5 && grassRelief > 0.01) {
               vec2 blades = patchMeadowNormal(meadowUv, meadowDx, meadowDy, a) * weights.x +
                             patchMeadowNormal(meadowUv, meadowDx, meadowDy, b) * weights.y +
                             patchMeadowNormal(meadowUv, meadowDx, meadowDy, c) * weights.z;
               surfaceBump = vec3(blades.x, 0.0, blades.y) * 0.61 * grassRelief;
             }
             if (uSurfaceFlags.y > .5 && leafCover > .03 && useCloseDetail > .05) {
               surfaceBump = mix(surfaceBump, flatNormal(uWoodlandNormal, rotateSurface(forestUv)) * .46 * useCloseDetail, leafCover);
             }
             if (rock > 0.01) {
               vec3 w = pow(abs(worldNormal), vec3(4.0));
               w /= dot(w, vec3(1.0));
               float rockScale = 0.152;
               vec2 rockXZ = rotateSurface(p.xz) * rockScale * vec2(1.0, 1.8);
               vec2 rockZY = p.zy * rockScale * vec2(1.0, 1.8) + vec2(0.12, 0.37);
               vec2 rockXY = p.xy * rockScale * vec2(1.0, 1.8) - vec2(0.31, 0.15);
               float rockDetail = 1.0 - smoothstep(0.64, 2.2, footprint);
               vec3 bedrock = mix(vec3(0.105, 0.096, 0.078), vec3(0.30, 0.275, 0.235),
                                  smoothstep(0.13, 0.86, regional.g * 0.55 + snowBreakup * 0.45));
               vec3 horizontalRock = mix(texture2D(uCliff, rockXZ).rgb,
                 texture2D(uCliff, rotateSurface(rockXZ) * 0.71 + vec2(0.31, 0.49)).rgb, tileBlend);
               vec3 rockColor = texture2D(uCliff, rockZY).rgb * w.x +
                 horizontalRock * w.y + texture2D(uCliff, rockXY).rgb * w.z;
               float stoneValue = dot(rockColor, vec3(0.24, 0.60, 0.16));
               vec3 stratified = mix(rockColor, vec3(stoneValue * 1.02, stoneValue * 0.91, stoneValue * 0.79), 0.38);
               bedrock = mix(bedrock, max(vec3(0.03), (stratified - vec3(0.18)) * 1.24 + vec3(0.18)), rockDetail);
               color = mix(color, bedrock * (0.75 + regional.r * 0.45), rock);
               float rockRelief = 1.0 - smoothstep(0.20, 0.92, footprint);
               if (uSurfaceFlags.y > 0.5 && rockRelief > 0.01) {
                 vec3 da = flatNormal(uCliffNormal, rockZY);
                 vec3 b2 = flatNormal(uCliffNormal, rotateSurface(rockXZ) * 0.71 + vec2(0.31, 0.49));
                 vec3 db = mix(flatNormal(uCliffNormal, rockXZ),
                   vec3(0.8 * b2.x - 0.6 * b2.z, 0.0, 0.6 * b2.x + 0.8 * b2.z), tileBlend);
                 vec3 dc = flatNormal(uCliffNormal, rockXY);
                 vec3 ledges = vec3(0.0, da.z, da.x) * w.x + db * w.y + vec3(dc.x, dc.z, 0.0) * w.z;
                 surfaceBump = mix(surfaceBump, ledges * 0.79 * rockRelief, rock);
               }
             }
             if (grit > 0.01) {
               vec2 sandUv = rotateSurface(p.xz) * 0.70;
               float grain = dot(texture2D(uBeach, sandUv).rgb, vec3(0.3, 0.59, 0.11));
               float ridges = texture2D(uBeach, p.xz * 0.163 + vec2(0.39, 0.14)).r;
               float tint = smoothstep(0.09, 0.61, grain * 0.49 + ridges * 0.51);
               vec3 sandColor = mix(vec3(0.44, 0.248, 0.108), vec3(0.77, 0.49, 0.23), tint);
               float wetSand = 1.0 - smoothstep(-0.10, 0.25, p.y);
               sandColor = mix(sandColor, sandColor * vec3(0.62, 0.71, 0.74), wetSand * 0.84);
               color = mix(color, sandColor * (0.84 + 0.29 * regional.r), grit);
               surfaceRoughness = mix(surfaceRoughness, 0.58, wetSand);
               if (uSurfaceFlags.y > 0.5 && useCloseDetail > 0.01) {
                 surfaceBump = mix(surfaceBump, flatNormal(uBeachNormal, sandUv) * 0.22 * useCloseDetail, grit);
               }
             }
             if (gravel > 0.01) {
               vec2 gravelUv = rotateSurface(p.xz) * 0.55;
               float stone = dot(texture2D(uBeach, gravelUv).rgb, vec3(0.24, 0.62, 0.14));
               float scree = texture2D(uCliff, gravelUv * 0.71 + vec2(0.22, 0.41)).r;
               float chips = smoothstep(0.18, 0.57, stone * 0.52 + scree * 0.48);
               vec3 gravelColor = mix(vec3(0.145, 0.115, 0.079), vec3(0.425, 0.363, 0.282), chips);
               color = mix(color, gravelColor, gravel * (1.0 - snow));
               if (uSurfaceFlags.y > 0.5 && useCloseDetail > 0.01) {
                 surfaceBump = mix(surfaceBump, flatNormal(uBeachNormal, gravelUv) * 0.35 * useCloseDetail, gravel);
               }
             }
             if (snow > 0.01) {
               vec2 snowUv = rotateSurface(p.xz) * 0.51;
               float crystal = texture2D(uSnow, snowUv).r;
               float crust = texture2D(uSnow, p.xz * 0.13 + vec2(0.17, 0.48)).g;
               vec3 snowColor = mix(vec3(0.56, 0.64, 0.70), vec3(0.92, 0.93, 0.94),
                 smoothstep(0.26, 0.78, crystal * 0.52 + crust * 0.48));
               color = mix(color, snowColor, snow);
               if (uSurfaceFlags.y > 0.5 && useCloseDetail > 0.01) {
                 surfaceBump = mix(surfaceBump, flatNormal(uSnowNormal, snowUv) * 0.20 * useCloseDetail, snow);
               }
             }
             color = mix(color, vec3(0.080, 0.064, 0.052) * (0.62 + regional.r * 0.62), vSoilCover.z);
             // Use farm and season tint sparingly so the photographed structure stays visible.
             color = mix(color, color * vec3(1.32, 0.95, 0.50), vBiomeMasks.w * 0.64);
             diffuseColor.rgb = mix(diffuseColor.rgb, color, uSurfaceFlags.x * (1.0 - vBiomeMasks.x));
           }

           // Dark volcanic basalt crust between molten lava veins
           if (vBiomeMasks.x > 0.05) {
             float vein = 1.0 - smoothstep(0.026, 0.16, abs(texture2D(uLandscapeDetail, vWorldTerrainPos.xz * 0.038 + uTerrainTime * 0.005).g - 0.5));
             diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.10, 0.08, 0.09), (1.0 - vein) * vBiomeMasks.x * 0.9);
           }`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           if (vBiomeMasks.x > 0.05) {
             float veinGlow = 1.0 - smoothstep(0.026, 0.16, abs(texture2D(uLandscapeDetail, vWorldTerrainPos.xz * 0.038 + uTerrainTime * 0.005).g - 0.5));
             float pulse = 0.82 + 0.25 * sin(uTerrainTime * 2.5 + vWorldTerrainPos.x * 0.5);
             totalEmissiveRadiance += vec3(1.85, 0.52, 0.06) * veinGlow * vBiomeMasks.x * pulse;
           }
`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           roughnessFactor = mix(roughnessFactor, surfaceRoughness, uSurfaceFlags.x);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
           vec3 tangentBump = surfaceBump - worldNormal * dot(surfaceBump, worldNormal);
           normal = normalize(normal + mat3(viewMatrix) * tangentBump * uSurfaceFlags.x);`,
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
           reflectedLight.directDiffuse *= mix(1.0, vExposure.y, uSurfaceFlags.x);
           reflectedLight.directSpecular *= mix(1.0, vExposure.y, uSurfaceFlags.x);
           reflectedLight.indirectDiffuse *= mix(1.0, vExposure.x, uSurfaceFlags.x);`,
        );
    };
    mat.customProgramCacheKey = () => 'genesis-textured-terrain-v9';
    return mat;
  }, [landscapeDetail, meadow, meadowNormal, cliff, cliffNormal, beach, beachNormal, snow, snowNormal, forestFloor, forestNormal]);

  useEffect(() => {
    return () => {
      terrainGeom.dispose();
    };
  }, [terrainGeom]);

  useEffect(() => {
    return () => {
      terrainMaterial.dispose();
    };
  }, [terrainMaterial]);

  useEffect(() => () => landscapeDetail.dispose(), [landscapeDetail]);

  useEffect(() => () => depthBundle.tex.dispose(), [depthBundle]);

  // Heavy Heightfield + Normal + DepthTexture rebuild: ONLY runs when terrain elevation actually changes!
  useEffect(() => {
    const state = worldRef.current;
    const pos = terrainGeom.attributes.position;
    const vertCount = pos.count;
    const stride = segments + 1;

    for (let vz = 0; vz < stride; vz++) {
      const vertZ = (vz / segments - 0.5) * worldSize;
      for (let vx = 0; vx < stride; vx++) {
        const vertX = (vx / segments - 0.5) * worldSize;
        const h = sampleTerrainVertexHeight(state, vertX, vertZ);
        const vIdx = vz * stride + vx;
        if (vIdx < vertCount) {
          pos.setY(vIdx, h);
          depthBundle.heights[vIdx] = h;
        }
      }
    }

    pos.needsUpdate = true;
    terrainGeom.computeVertexNormals();
    terrainGeom.computeBoundingSphere();

  }, [worldRef, terrainGeom, heightRevision, segments, depthBundle]);

  useEffect(() => {
    const attribute = terrainGeom.attributes.aExposure;
    const {heights, data, tex} = depthBundle;
    const values = attribute.array as Float32Array;
    bakeTerrainOcclusion(heights, values, segments + 1, worldSize / segments, terrainSun);
    for (let i = 0; i < heights.length; i++) {
      data[2 * i] = heights[i];
      data[2 * i + 1] = values[2 * i + 1];
    }
    tex.needsUpdate = true;
    attribute.needsUpdate = true;
  }, [terrainGeom, depthBundle, heightRevision, segments, terrainSun, worldSize]);

  // Lightweight Color, Biome & Territory Border sync (no computeVertexNormals!)
  useEffect(() => {
    const state = worldRef.current;
    const pos = terrainGeom.attributes.position;
    const col = terrainGeom.attributes.color;
    const masks = terrainGeom.attributes.aBiomeMasks;
    const soilCover = terrainGeom.attributes.aSoilCover;
    const norm = terrainGeom.attributes.normal;
    const stride = segments + 1;

    const cityPalette: Record<number, [number, number, number]> = {};
    const cities = Object.values(state.cities) as City[];
    for (const c of cities) {
      cityPalette[c.numericId] = hexToRgb01(c.color);
    }

    for (let vz = 0; vz < stride; vz++) {
      const vertZ = (vz / segments - 0.5) * worldSize;
      const gz = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(((vertZ + worldSize * 0.5) / worldSize) * GRID_SIZE)));
      for (let vx = 0; vx < stride; vx++) {
        const vertX = (vx / segments - 0.5) * worldSize;
        const gx = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(((vertX + worldSize * 0.5) / worldSize) * GRID_SIZE)));
        const vIdx = vz * stride + vx;
        const tIdx = gz * GRID_SIZE + gx;
        const h = pos.getY(vIdx);
        const slope = 1 - norm.getY(vIdx);
        const biome = state.biomes[tIdx];
        const fire = state.fires[tIdx];
        const crop = state.crops[tIdx];
        const terr = state.territory[tIdx];

        const patchVar = Math.sin(vx * 0.25 + vz * 0.17) * Math.cos(vx * 0.12 - vz * 0.29);

        let r = 0.3;
        let g = 0.56;
        let b = 0.24;
        let lavaM = 0;
        let snowM = 0;
        let desertM = 0;

        if (h < -0.1) {
          r = 0.60; g = 0.55; b = 0.39;
        } else if (biome === BIOME_ENUM.lava) {
          r = 1.0; g = 0.38; b = 0.06;
          lavaM = 1;
        } else if (biome === BIOME_ENUM.scorched) {
          r = 0.15; g = 0.13; b = 0.12;
        } else if (biome === BIOME_ENUM.sand || biome === BIOME_ENUM.desert) {
          r = 0.77 + patchVar * 0.04; g = 0.63 + patchVar * 0.03; b = 0.38;
          desertM = 1;
        } else {
          const moisture = state.moisture[tIdx];
          const forest = biome === BIOME_ENUM.forest ? 0.85 : state.trees[tIdx] ? 0.35 : 0;
          r = 0.105 + (1 - moisture) * 0.045 - forest * 0.054;
          g = 0.163 + moisture * 0.070 - forest * 0.081;
          b = 0.052 + moisture * 0.021 - forest * 0.022;
          const exposed = Math.min(0.91, Math.max(0, (slope - 0.035) * 3.4))
            * Math.min(1, Math.max(0, (h - 1.15) / 4));
          const highRock = Math.min(0.64, Math.max(0, (h - 11) / 37));
          const rock = Math.max(exposed, highRock);
          r += (0.245 - r) * rock;
          g += (0.212 - g) * rock;
          b += (0.174 - b) * rock;

          const snowLine = 24 + (1 - moisture) * 12 + patchVar * 3;
          snowM = Math.min(0.94, Math.max(0, (h - snowLine) / 20))
            * Math.max(0, 1 - slope * 2.1);
          if (biome === BIOME_ENUM.snow && state.template === 'Frozen North') {
            snowM = Math.max(snowM, 0.79 * Math.max(0, 1 - slope * 1.8));
          }
          r += (0.76 - r) * snowM;
          g += (0.80 - g) * snowM;
          b += (0.83 - b) * snowM;
        }

        if (crop > 0.1 && h > 0) {
          const cultivation = Math.min(0.73, crop * 0.77);
          r += (0.48 - r) * cultivation;
          g += (0.33 - g) * cultivation;
          b += (0.082 - b) * cultivation;
        }

        if (fire > 0.1) {
          r = Math.min(1, r + fire * 0.8);
          g = g * (1 - fire * 0.3) + fire * 0.38;
          b = b * (1 - fire * 0.7);
        }

        // Analytical World Atlas Overlays (Colorblind-friendly scientific shading)
        if (atlasMode === 'fertility' && h > 0) {
          const fert = state.fertility[tIdx] ?? 0.4;
          r = 0.72 * (1 - fert) + 0.14 * fert;
          g = 0.35 * (1 - fert) + 0.85 * fert;
          b = 0.18 * (1 - fert) + 0.32 * fert;
        } else if (atlasMode === 'minerals' && h > 0) {
          const starV = Math.min(1, state.starIron?.[tIdx] ?? 0);
          const oreV = Math.min(1, state.ore[tIdx] ?? 0);
          if (starV > 0.05) {
            r = 0.22 + starV * 0.25;
            g = 0.65 + starV * 0.35;
            b = 0.85 + starV * 0.15;
          } else {
            r = 0.22 + oreV * 0.78;
            g = 0.24 + oreV * 0.62;
            b = 0.28 * (1 - oreV);
          }
        } else if (atlasMode === 'climate' && h > 0) {
          const m = state.moisture[tIdx] ?? 0.5;
          r = 0.88 * (1 - m) + 0.12 * m;
          g = 0.48 * (1 - m) + 0.72 * m;
          b = 0.16 * (1 - m) + 0.94 * m;
        } else if (atlasMode === 'hazard' && h > 0) {
          const hz = Math.min(1, (state.fires[tIdx] ?? 0) + (state.pollution[tIdx] ?? 0));
          r = 0.25 + hz * 0.75;
          g = 0.48 * (1 - hz);
          b = 0.32 * (1 - hz);
        } else if ((atlasMode === 'military' || atlasMode === 'frontline') && h > 0) {
          if (terr > 0 && cityPalette[terr]) {
            const rgb = cityPalette[terr];
            const neighborDiff =
              (gx > 0 && state.territory[gz * GRID_SIZE + (gx - 1)] > 0 && state.territory[gz * GRID_SIZE + (gx - 1)] !== terr) ||
              (gx < GRID_SIZE - 1 && state.territory[gz * GRID_SIZE + (gx + 1)] > 0 && state.territory[gz * GRID_SIZE + (gx + 1)] !== terr) ||
              (gz > 0 && state.territory[(gz - 1) * GRID_SIZE + gx] > 0 && state.territory[(gz - 1) * GRID_SIZE + gx] !== terr) ||
              (gz < GRID_SIZE - 1 && state.territory[(gz + 1) * GRID_SIZE + gx] > 0 && state.territory[(gz + 1) * GRID_SIZE + gx] !== terr);
            if (atlasMode === 'frontline' && neighborDiff) {
              r = 1.0; g = 0.82; b = 0.12;
            } else {
              r = rgb[0] * (atlasMode === 'frontline' ? 0.75 : 1.0);
              g = rgb[1] * (atlasMode === 'frontline' ? 0.75 : 1.0);
              b = rgb[2] * (atlasMode === 'frontline' ? 0.75 : 1.0);
            }
          } else {
            r = 0.22; g = 0.24; b = 0.28;
          }
        } else if (atlasMode === 'territory' && state.mode === 'versus_bot' && state.matchPhase === 'setup' && h > -0.1 && terr === 0) {
          // Clearly display initial Player vs Rival God territorial division during Preparation!
          const zId = state.setupZone[tIdx];
          if (zId === 1 || zId === 2) {
            const zRgb = zId === 1 ? [0.15, 0.39, 0.92] : [0.86, 0.15, 0.15];
            const isFrontier =
              (gx > 0 && state.setupZone[gz * GRID_SIZE + (gx - 1)] !== zId) ||
              (gx < GRID_SIZE - 1 && state.setupZone[gz * GRID_SIZE + (gx + 1)] !== zId);
            const blend = isFrontier ? 0.43 : 0.075;
            r = r + (zRgb[0] - r) * blend;
            g = g + (zRgb[1] - g) * blend;
            b = b + (zRgb[2] - b) * blend;
          }
        } else if ((showBorders || atlasMode === 'territory') && terr > 0 && cityPalette[terr] && h > -0.1) {
          const rgb = cityPalette[terr];
          const isEdge =
            (gx > 0 && state.territory[gz * GRID_SIZE + (gx - 1)] !== terr) ||
            (gx < GRID_SIZE - 1 && state.territory[gz * GRID_SIZE + (gx + 1)] !== terr) ||
            (gz > 0 && state.territory[(gz - 1) * GRID_SIZE + gx] !== terr) ||
            (gz < GRID_SIZE - 1 && state.territory[(gz + 1) * GRID_SIZE + gx] !== terr);
          const blend = atlasMode === 'territory' ? (isEdge ? 0.88 : 0.40) : (isEdge ? 0.16 : 0);
          r = r + (rgb[0] - r) * blend;
          g = g + (rgb[1] - g) * blend;
          b = b + (rgb[2] - b) * blend;
        }

        col.setXYZ(vIdx, r, g, b);
        masks.setXYZW(vIdx, lavaM, snowM, desertM, crop);
        soilCover.setXYZ(vIdx, biome === BIOME_ENUM.gravel ? 1 : 0,
          biome === BIOME_ENUM.forest ? 1 : 0,
          biome === BIOME_ENUM.scorched ? 0.92 : Math.min(0.55, fire * 0.68));
      }
    }
    col.needsUpdate = true;
    masks.needsUpdate = true;
    soilCover.needsUpdate = true;
  }, [worldRef, terrainGeom, heightRevision, terrainRevision, segments, showBorders, atlasMode]);

  const waterUniforms = useMemo(
    () => ({
      uDepthTex: {value: depthBundle.tex},
      uLandscapeDetail: {value: landscapeDetail},
      uDepthGrid: {value: depthBundle.tex.image.width},
      uWaterDetail: {value: 1},
      uWorldSize: {value: worldSize},
      uSunDir: {value: new THREE.Vector3(0.6, 0.7, 0.4).normalize()},
      uTime: {value: 0},
      uSkyColor: {value: new THREE.Color(skyHorizonColor)},
      uFogColor: {value: new THREE.Color(skyFogColor)},
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [depthBundle, landscapeDetail],
  );

  useFrame(({clock}) => {
    const t = clock.getElapsedTime();
    timeUniformRef.current.value = t;
    if (!waterMatRef.current) return;
    waterMatRef.current.uniforms.uWorldSize.value = worldRef.current.worldSize || WORLD_SIZE;
    waterMatRef.current.uniforms.uTime.value = t;
    waterMatRef.current.uniforms.uWaterDetail.value = waterQuality === 'low' ? 0 : 1;
    waterMatRef.current.uniforms.uSunDir.value.copy(sunDir).normalize();
    waterMatRef.current.uniforms.uSkyColor.value.set(skyHorizonColor);
    waterMatRef.current.uniforms.uFogColor.value.set(skyFogColor);
  });

  return (
    <group>
      <mesh
        geometry={terrainGeom}
        material={terrainMaterial}
        receiveShadow
        onPointerMove={onPointerMove}
        onPointerOut={onPointerOut}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onClick={onClick}
      />

      {atlasMode === 'natural' && waterQuality === 'high' && <ShallowWaterFish worldRef={worldRef} heightRevision={heightRevision} />}
      <mesh position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[9000, 9000]} />
        <shaderMaterial
          ref={waterMatRef}
          vertexShader={WATER_VERT}
          fragmentShader={WATER_FRAG}
          uniforms={waterUniforms}
          transparent
          depthWrite={false}
        />
      </mesh>

      <mesh position={[0, -4.45, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[9000, 9000]} />
        <meshStandardMaterial color="#071b3b" roughness={0.9} />
      </mesh>
    </group>
  );
}
