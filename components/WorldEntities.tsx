import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {RiverTrader, useRiverTrader} from './RiverTrader';
import {buildSurfaceGeometry, useArchitecture} from './Architecture';
import woodland from './assets/Woodland.json';
import mossBoulder from './assets/MossBoulder.json';
import bulrush from './assets/Bulrush.json';
import {GroundedArchitecture} from './GroundedArchitecture';
import {FloodWater} from './FloodWater';
import {blockingBuilding, buildingRadius, buildingScale, indexBuildingFootprints} from '../sim/buildingFootprints';
import {Html} from '@react-three/drei';
import {useFrame} from '@react-three/fiber';
import React, {useEffect, useMemo, useRef} from 'react';
import * as THREE from 'three';
import {dragonWingGeometry, grassBladesGeometry, grassTuftGeometry, makeHumanFigure, makeHumanMaterial, wheatGeometry} from './ModelGeometry';
import {useSurfaceTextures} from './SurfaceTextures';
import {BuildingContactShadows} from './BuildingContactShadows';
import {SettlementRoads} from './SettlementRoads';
import {
  BIOME_ENUM,
  GRID_SIZE,
  gridToWorld,
  RACE_CONFIG,
  sampleRenderedTerrainHeight,
  sampleGroundSupport,
  sampleWorldHeight,
  WORLD_SIZE,
} from '../sim/worldBoxGen';
import {getEnemyIntel} from '../sim/worldBoxSim';
import type {Building, City, Unit, WorldBoxState} from '../types';

const WOOD_TEXTURES = ['bark-color', 'bark-normal', 'broadleaf-cutout', 'silver-fir-cutout', 'grass-cutout', 'moss-boulder-color', 'moss-boulder-normal', 'broadleaf-distance-cutout', 'fir-distance-cutout'] as const;
const BUILDING_TEXTURES = ['stonework-color', 'stonework-normal', 'tiles-color', 'tiles-normal'] as const;

const MAX_FLORA = 4500;
const MAX_HUMANOIDS = 2400;
const MAX_BEASTS = 800;
const MAX_PROJECTILES = 400;
const CONTACT_SHADOW_VERTEX = `
  varying vec2 vContact;
  void main() {
    vContact = uv * 2.0 - 1.0;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;
const CONTACT_SHADOW_FRAGMENT = `
  varying vec2 vContact;
  void main() {
    float r = dot(vContact, vContact);
    float opacity = (0.27 * (1.0 - smoothstep(0.08, 0.86, r))) +
                    (0.24 * (1.0 - smoothstep(0.02, 0.30, r)));
    gl_FragColor = vec4(0.009, 0.013, 0.018, opacity);
    #include <colorspace_fragment>
  }
`;
const HUMAN_SKIN_TONES = ['#e9bc9e', '#c99270', '#a87052', '#87573e'];

function markInstancedRange(mesh: THREE.InstancedMesh, count: number, withColor = true): void {
  mesh.count = count;
  if (count <= 0) return;
  const matAttr = mesh.instanceMatrix;
  if (typeof matAttr.clearUpdateRanges === 'function') {
    matAttr.clearUpdateRanges();
    matAttr.addUpdateRange(0, count * 16);
  }
  matAttr.needsUpdate = true;
  if (withColor && mesh.instanceColor) {
    const colAttr = mesh.instanceColor;
    if (typeof colAttr.clearUpdateRanges === 'function') {
      colAttr.clearUpdateRanges();
      colAttr.addUpdateRange(0, count * 3);
    }
    colAttr.needsUpdate = true;
  }
}
const POOL_EXPLOSIONS = 16;
const POOL_LIGHTNINGS = 6;
const POOL_METEORS = 6;

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const tmpObj = new THREE.Object3D();
const tmpCol = new THREE.Color();
const tmpTip = new THREE.Vector3();
const tmpMat4 = new THREE.Matrix4();
const tmpPos = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpScale = new THREE.Vector3();
const tmpEuler = new THREE.Euler();

const FLORA_SECTORS = 12;

interface FloraBatch {
  mesh: THREE.InstancedMesh;
  matrices: Float32Array;
  colors?: Float32Array;
  sectors: number[][];
  visible: string;
}

function prepareFloraBatch(mesh: THREE.InstancedMesh, count: number, worldSize: number): FloraBatch {
  const matrices = (mesh.instanceMatrix.array as Float32Array).slice(0, count * 16);
  const colors = (mesh.instanceColor?.array as Float32Array | undefined)?.slice(0, count * 3);
  const sectors = Array.from({length: FLORA_SECTORS ** 2}, () => [] as number[]);
  const sectorAxis = (value: number) => Math.max(0, Math.min(FLORA_SECTORS - 1,
    Math.floor((value / worldSize + 0.5) * FLORA_SECTORS),
  ));
  for (let index = 0; index < count; index++) {
    const x = sectorAxis(matrices[index * 16 + 12]);
    const z = sectorAxis(matrices[index * 16 + 14]);
    sectors[z * FLORA_SECTORS + x].push(index);
  }
  return {mesh, matrices, colors, sectors, visible: '-'};
}

type GroveSelection = {x: number; z: number; radiusSq: number; inside: boolean};

function renderVisibleFlora(batch: FloraBatch, visibleSectors: readonly number[], grove?: GroveSelection): void {
  const sectors = visibleSectors.filter((index) => batch.sectors[index].length);
  const key = sectors.join(',') + (grove ? `:${grove.x},${grove.z},${grove.radiusSq},${grove.inside}` : '');
  if (batch.visible === key) return;
  batch.visible = key;
  const matrixBuffer = batch.mesh.instanceMatrix.array as Float32Array;
  const colorBuffer = batch.mesh.instanceColor?.array as Float32Array | undefined;
  let count = 0;
  for (const sector of sectors) {
    for (const index of batch.sectors[sector]) {
      if (grove) {
        const dx = batch.matrices[index * 16 + 12] - grove.x;
        const dz = batch.matrices[index * 16 + 14] - grove.z;
        if ((dx * dx + dz * dz < grove.radiusSq) !== grove.inside) continue;
      }
      matrixBuffer.set(batch.matrices.subarray(index * 16, index * 16 + 16), count * 16);
      if (batch.colors && colorBuffer) colorBuffer.set(batch.colors.subarray(index * 3, index * 3 + 3), count * 3);
      count++;
    }
  }
  markInstancedRange(batch.mesh, count);
}

function reedGeometry() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(bulrush.positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(bulrush.colors, 3));
  geometry.setIndex(bulrush.indices);
  geometry.computeVertexNormals();
  return geometry;
}

function distantTreeGeometry(width: number, height: number, center: number) {
  const panels = [0, Math.PI / 2].map((angle) =>
    new THREE.PlaneGeometry(width, height).translate(0, center, 0).rotateY(angle));
  const tree = mergeGeometries(panels);
  panels.forEach((panel) => panel.dispose());
  return tree;
}

function InstancedFloraAndProps({
  worldRef,
  floraRevision,
  buildingLayout,
  vegetationDensity,
  treeShadows,
  terrainSegments,
}: {
  worldRef: React.MutableRefObject<WorldBoxState>;
  floraRevision: number;
  buildingLayout: string;
  vegetationDensity: number;
  treeShadows: boolean;
  terrainSegments: number;
}) {
  const [bark, barkNormal, leaves, needles, grass, rockPhoto, rockRelief, oakDistant, firDistant] = useSurfaceTextures(WOOD_TEXTURES);
  const props = useMemo(() => ({
    wheat: wheatGeometry(), detailedGrass: grassTuftGeometry(), distantGrass: grassBladesGeometry(),
    stone: buildSurfaceGeometry(mossBoulder), reeds: reedGeometry(),
  }), []);
  const forest = useMemo(() => ({
    oakNear: buildSurfaceGeometry(woodland.near.broadleaf),
    oakFar: distantTreeGeometry(6.62 * 402 / 640, 6.62, 2.86),
    firNear: buildSurfaceGeometry(woodland.near.fir),
    firFar: distantTreeGeometry(7.60 * 388 / 640, 7.60, 3.34),
  }), []);
  useEffect(() => () => {
    for (const geometry of [...Object.values(forest), ...Object.values(props)]) geometry.dispose();
  }, [forest, props]);
  const windTime = useRef({value: 0});
  const forestMaterials = useMemo(() => {
    const trunk = new THREE.MeshStandardMaterial({
      map: bark, normalMap: barkNormal, color: '#aa967a', roughness: .93, vertexColors: true,
      normalScale: new THREE.Vector2(.46, .46),
    });
    const canopy = (map: THREE.Texture, tint: string) => {
      const material = new THREE.MeshStandardMaterial({
        map, color: tint, vertexColors: true, side: THREE.DoubleSide, roughness: .92,
        alphaTest: .40, emissive: '#101809', emissiveIntensity: .20,
      });
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uWindTime = windTime.current;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\n uniform float uWindTime;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            vec2 root = instanceMatrix[3].xz;
            float sway = sin(dot(root, vec2(0.28, 0.17)) + uWindTime * 1.58);
            transformed.x += sway * max(0.0, position.y - 0.9) * 0.018;
            transformed.z += sway * max(0.0, position.y - 1.1) * 0.011;`);
      };
      material.customProgramCacheKey = () => 'genesis-canopy-wind';
      return [trunk, material];
    };
    const distant = (map: THREE.Texture) => new THREE.MeshBasicMaterial({
      map, color: '#d4d6c5', side: THREE.DoubleSide, alphaTest: .39, toneMapped: false,
    });
    return {oakNear: canopy(leaves, '#e4dfb3'), oakFar: distant(oakDistant),
      firNear: canopy(needles, '#bcccab'), firFar: distant(firDistant)};
  }, [bark, barkNormal, leaves, needles, oakDistant, firDistant]);
  useEffect(() => () => {
    const materials = new Set(Object.values(forestMaterials).flatMap<THREE.Material>((material) => Array.isArray(material) ? material : [material]));
    for (const material of materials) material.dispose();
  }, [forestMaterials]);

  const grassMaterials = useMemo(() => [
    new THREE.MeshStandardMaterial({color: '#778454', roughness: .93, side: THREE.DoubleSide}),
    new THREE.MeshStandardMaterial({map: grass, color: '#e7ebcc', roughness: .93, alphaTest: .4, side: THREE.DoubleSide}),
  ], [grass]);
  useEffect(() => () => grassMaterials.forEach((material) => material.dispose()), [grassMaterials]);

  const batches = useRef<FloraBatch[]>([]);
  const groundCover = useRef<FloraBatch>();
  const reedBed = useRef<FloraBatch>();
  const reedRef = useRef<THREE.InstancedMesh>(null);
  const groves = useRef<{near: FloraBatch[]; far: FloraBatch[]}>();
  const view = useMemo(() => ({
    frustum: new THREE.Frustum(),
    projection: new THREE.Matrix4(),
    bounds: new THREE.Box3(),
    sectors: [] as number[],
    groundSectors: [] as number[],
    groundLook: new THREE.Vector3(),
    visible: '',
    groundVisible: '',
    nearGroves: [] as number[],
    detailedGrass: false,
  }), []);
  useFrame(({clock, camera}) => {
    windTime.current.value = clock.getElapsedTime();
    const worldSize = worldRef.current.worldSize || WORLD_SIZE;
    const span = worldSize / FLORA_SECTORS;
    view.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    view.frustum.setFromProjectionMatrix(view.projection);
    view.sectors.length = 0;
    // Keep offscreen trees that can still cast shadows into the view.
    const halfWorld = worldSize / 2;
    const margin = 28;
    for (let z = 0; z < FLORA_SECTORS; z++) {
      for (let x = 0; x < FLORA_SECTORS; x++) {
        view.bounds.min.set(x * span - halfWorld - margin, -5, z * span - halfWorld - margin);
        view.bounds.max.set((x + 1) * span - halfWorld + margin, 145, (z + 1) * span - halfWorld + margin);
        if (view.frustum.intersectsBox(view.bounds)) view.sectors.push(z * FLORA_SECTORS + x);
      }
    }
    const visible = view.sectors.join(',');
    if (view.visible !== visible) {
      view.visible = visible;
      for (const batch of batches.current) renderVisibleFlora(batch, view.sectors);
    }
    const groundAtCamera = sampleRenderedTerrainHeight(worldRef.current, camera.position.x, camera.position.z, terrainSegments);
    const clearance = camera.position.y - Math.max(0, groundAtCamera);
    camera.getWorldDirection(view.groundLook);
    const advance = Math.max(0, clearance / Math.max(0.25, -view.groundLook.y));
    const gx = camera.position.x + view.groundLook.x * advance;
    const gz = camera.position.z + view.groundLook.z * advance;
    if (groves.current) {
      const x = Math.round(gx / 6) * 6;
      const z = Math.round(gz / 6) * 6;
      const detail = clearance < 44;
      const region = {x, z, radiusSq: 37 ** 2, inside: true};
      view.nearGroves.length = 0;
      if (detail) for (const sector of view.sectors) {
        const sx = (sector % FLORA_SECTORS + .5) * span - halfWorld;
        const sz = (Math.floor(sector / FLORA_SECTORS) + .5) * span - halfWorld;
        if (Math.hypot(sx - x, sz - z) < 37 + span * .71) view.nearGroves.push(sector);
      }
      for (const batch of groves.current.near) {
        renderVisibleFlora(batch, view.nearGroves, detail ? region : undefined);
      }
      for (const batch of groves.current.far) {
        renderVisibleFlora(batch, view.sectors, detail ? {...region, inside: false} : undefined);
      }
    }
    if (!groundCover.current) return;
    const detailedGrass = clearance < (view.detailedGrass ? 24 : 20);
    if (view.detailedGrass !== detailedGrass) {
      view.detailedGrass = detailedGrass;
      groundCover.current.mesh.geometry = detailedGrass ? props.detailedGrass : props.distantGrass;
      groundCover.current.mesh.material = grassMaterials[detailedGrass ? 1 : 0];
    }
    view.groundSectors.length = 0;
    if (camera.position.y < 145) {
      const reach = 68 + span * 0.72;
      for (const sector of view.sectors) {
        const x = (sector % FLORA_SECTORS + 0.5) * span - halfWorld;
        const z = (Math.floor(sector / FLORA_SECTORS) + 0.5) * span - halfWorld;
        if (Math.hypot(x - gx, z - gz) < reach) view.groundSectors.push(sector);
      }
    }
    const groundVisible = view.groundSectors.join(',');
    if (view.groundVisible !== groundVisible) {
      view.groundVisible = groundVisible;
      renderVisibleFlora(groundCover.current, view.groundSectors);
      if (reedBed.current) renderVisibleFlora(reedBed.current, view.groundSectors);
    }
  });

  const oakNear = useRef<THREE.InstancedMesh>(null);
  const oakFar = useRef<THREE.InstancedMesh>(null);
  const firNear = useRef<THREE.InstancedMesh>(null);
  const firFar = useRef<THREE.InstancedMesh>(null);
  const palmTrunkRef = useRef<THREE.InstancedMesh>(null);
  const palmCrownRef = useRef<THREE.InstancedMesh>(null);
  const palmCrownBRef = useRef<THREE.InstancedMesh>(null);
  const rockRef = useRef<THREE.InstancedMesh>(null);
  const wheatRef = useRef<THREE.InstancedMesh>(null);
  const fireRef = useRef<THREE.InstancedMesh>(null);
  const fireTime = useRef({value: 0});
  useFrame(({clock}) => { fireTime.current.value = clock.elapsedTime; });
  const tuftRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const state = worldRef.current;
    const footprints = indexBuildingFootprints(state.buildings);
    const oaks = oakFar.current;
    const oaksClose = oakNear.current;
    const firs = firFar.current;
    const firsClose = firNear.current;
    const palmTrunks = palmTrunkRef.current;
    const palmCrowns = palmCrownRef.current;
    const palmCrownsB = palmCrownBRef.current;
    const rocks = rockRef.current;
    const wheats = wheatRef.current;
    const reeds = reedRef.current;
    const fires = fireRef.current;
    const tufts = tuftRef.current;
    if (
      !oaks || !oaksClose || !firs || !firsClose ||
      !palmTrunks ||
      !palmCrowns ||
      !palmCrownsB ||
      !rocks ||
      !wheats || !reeds ||
      !fires ||
      !tufts
    ) {
      return;
    }

    let oakCount = 0;
    let pineCount = 0;
    let palmCount = 0;
    let rockCount = 0;
    let wheatCount = 0;
    let reedCount = 0;
    let fireCount = 0;
    let tuftCount = 0;

    const ws = state.worldSize || WORLD_SIZE;
    const tileSpan = ws / GRID_SIZE;

    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        const idx = gz * GRID_SIZE + gx;
        const tree = state.trees[idx];
        const crop = state.crops[idx];
        const fire = state.fires[idx];
        const biome = state.biomes[idx];
        const h = state.heights[idx];
        const bank = !tree && h > -.45 && h < 1.25 && gx > 0 && gz > 0 && gx < GRID_SIZE-1 && gz < GRID_SIZE-1 &&
          state.moisture[idx] > .45 && Math.min(state.heights[idx-1], state.heights[idx+1],
            state.heights[idx-GRID_SIZE], state.heights[idx+GRID_SIZE]) < .03 &&
          biome !== BIOME_ENUM.snow && biome !== BIOME_ENUM.lava && biome !== BIOME_ENUM.scorched;
        if (!bank && (h <= 0.15 || (!tree && crop <= 0.1 && fire <= 0.15 &&
            biome !== BIOME_ENUM.mountain && biome !== BIOME_ENUM.plains &&
            biome !== BIOME_ENUM.gravel && biome !== BIOME_ENUM.sand))) continue;

        const {x, z} = gridToWorld(gx, gz, ws);
        const hash = Math.sin(gx * 12.9898 + gz * 78.233) * 43758.5453;
        const frac = hash - Math.floor(hash);
        const hash2 = Math.sin(gx * 45.164 + gz * 19.831) * 28411.312;
        const frac2 = hash2 - Math.floor(hash2);
        // Full tile-span organic jitter breaks up rigid grids into natural forest clusters
        const jx = x + (frac - 0.5) * tileSpan * 0.88;
        const jz = z + (frac2 - 0.5) * tileSpan * 0.88;
        const y = sampleRenderedTerrainHeight(state, jx, jz, terrainSegments);
        if (bank && y > -.27 && y < .76 && fire < .15 && crop <= .1 && reedCount < 3200 &&
            !blockingBuilding(footprints, jx, jz, jx, jz, .65)) {
          tmpObj.position.set(jx, y - .025, jz);
          tmpObj.rotation.set(0, frac2 * Math.PI * 2, 0);
          tmpObj.scale.set(.82 + frac * .69, .77 + frac2 * .65, .82 + frac * .69);
          tmpObj.updateMatrix();
          reeds.setMatrixAt(reedCount++, tmpObj.matrix);
        }
        if (y <= 0.15) continue;

        if (fire > 0.15 && fireCount < 1200) {
          const sc = 1.0 + fire * 1.35;
          tmpObj.position.set(jx, y + 0.04, jz);
          tmpObj.rotation.set(0, frac * 6.28, 0);
          tmpObj.scale.set(sc, sc * 1.45, sc);
          tmpObj.updateMatrix();
          fires.setMatrixAt(fireCount, tmpObj.matrix);
          fireCount++;
        }

        // Render the effects on occupied ground, but keep trees, stones and crops out of structures.
        if (blockingBuilding(footprints, jx, jz, jx, jz, tree ? 2 : 0.30)) continue;

        if (crop > 0.1 && wheatCount < 1600) {
          const height = .56 + crop * .82;
          tmpObj.position.set(jx, y + .27 * height, jz);
          tmpObj.rotation.set(0, frac * 3.14, 0);
          tmpObj.scale.set(1.05, height, 1.05);
          tmpObj.updateMatrix();
          wheats.setMatrixAt(wheatCount, tmpObj.matrix);
          tmpCol.setRGB(.12 + .40 * crop, .24 + .13 * crop, .065 + .03 * frac2);
          wheats.setColorAt(wheatCount, tmpCol);
          wheatCount++;
        }

        const exposedSlope = tree > 0 && (
          Math.abs(sampleRenderedTerrainHeight(state, jx + 1.2, jz, terrainSegments) - y) > 1.6 ||
          Math.abs(sampleRenderedTerrainHeight(state, jx, jz + 1.2, terrainSegments) - y) > 1.6
        );
        const skipThin = exposedSlope || (vegetationDensity < 0.99 && frac > vegetationDensity);
        if (tree === 1 && !skipThin) {
          if (oakCount < MAX_FLORA) {
            const size = .64 + frac2 * .66;
            tmpObj.position.set(jx, y, jz);
            tmpObj.rotation.set(0, frac * Math.PI * 2, 0);
            tmpObj.scale.set(size * (.91 + frac * .18), size, size);
            tmpObj.updateMatrix();
            oaks.setMatrixAt(oakCount++, tmpObj.matrix);
          }
        } else if (tree === 2 && !skipThin) {
          if (pineCount < MAX_FLORA) {
            const size = .70 + frac2 * .68;
            tmpObj.position.set(jx, y, jz);
            tmpObj.rotation.set(0, frac * Math.PI * 2, 0);
            tmpObj.scale.set(size * .95, size, size * .95);
            tmpObj.updateMatrix();
            firs.setMatrixAt(pineCount++, tmpObj.matrix);
          }
        } else if (tree === 3 && !skipThin) {
          if (palmCount < 1400) {
            const sc = 0.85 + frac * 0.45 * 1.68;
            const lean = 0.18;
            const rotY = frac * 6.28;
            const trunkHalfH = 0.725 * 1.45 * sc;
            tmpObj.rotation.set(lean, rotY, 0, 'YXZ');
            tmpTip.set(0, trunkHalfH, 0).applyEuler(tmpObj.rotation);
            tmpObj.position.set(jx + tmpTip.x, y - 0.15 + tmpTip.y, jz + tmpTip.z);
            tmpObj.scale.set(sc, sc * 1.45, sc);
            tmpObj.updateMatrix();
            palmTrunks.setMatrixAt(palmCount, tmpObj.matrix);

            tmpTip.set(0, trunkHalfH * 2.0, 0).applyEuler(tmpObj.rotation);
            tmpObj.position.set(jx + tmpTip.x, y - 0.15 + tmpTip.y, jz + tmpTip.z);
            tmpObj.rotation.set(0.14, rotY, 0.08);
            tmpObj.scale.set(sc, sc, sc);
            tmpObj.updateMatrix();
            palmCrowns.setMatrixAt(palmCount, tmpObj.matrix);

            tmpObj.rotation.set(-0.14, rotY + Math.PI * 0.5, -0.08);
            tmpObj.updateMatrix();
            palmCrownsB.setMatrixAt(palmCount, tmpObj.matrix);
            palmCount++;
          }
        } else if (rockCount < 1200 && (
          biome === BIOME_ENUM.mountain && frac > .84 ||
          biome === BIOME_ENUM.gravel && frac > .91 ||
          biome === BIOME_ENUM.sand && frac > .975
        )) {
          const sc = biome === BIOME_ENUM.sand ? .08 + frac2 * .16 :
            biome === BIOME_ENUM.gravel ? .17 + frac2 * .25 : .25 + frac2 * .82;
          tmpObj.position.set(jx, y + sc * 0.22, jz);
          tmpObj.rotation.set(frac * 2, frac * 5, frac);
          tmpObj.scale.set(sc, sc * 0.78, sc);
          tmpObj.updateMatrix();
          rocks.setMatrixAt(rockCount, tmpObj.matrix);
          rockCount++;
        } else if (biome === BIOME_ENUM.plains && crop === 0 && state.moisture[idx] > 0.22 &&
            frac > 0.38 + Math.max(0, 0.58 - state.fertility[idx]) && tuftCount < 16000) {
          tmpObj.position.set(jx, y + 0.015, jz);
          tmpObj.rotation.set(0, frac2 * 6.28, 0);
          tmpObj.scale.set(1.1 + 0.85 * frac2, 0.75 + frac2 * 1.34, 1.1 + 0.85 * frac2);
          tmpObj.updateMatrix();
          tufts.setMatrixAt(tuftCount, tmpObj.matrix);
          tmpCol.set(frac > 0.96 ? '#eadba4' : frac > 0.93 ? '#d5dda2' : '#c3d095');
          tufts.setColorAt(tuftCount, tmpCol);
          tuftCount++;
        }
      }
    }

    const meshes: [THREE.InstancedMesh, number][] = [
      [palmTrunks, palmCount], [palmCrowns, palmCount], [palmCrownsB, palmCount],
      [rocks, rockCount], [wheats, wheatCount], [fires, fireCount],
    ];
    const oakBatch = prepareFloraBatch(oaks, oakCount, ws);
    const firBatch = prepareFloraBatch(firs, pineCount, ws);
    groves.current = {
      near: [{...oakBatch, mesh: oaksClose}, {...firBatch, mesh: firsClose}],
      far: [oakBatch, firBatch],
    };
    for (const batch of groves.current.near) renderVisibleFlora(batch, []);
    for (const batch of groves.current.far) renderVisibleFlora(batch, view.sectors);
    batches.current = meshes.map(([mesh, count]) => prepareFloraBatch(mesh, count, ws));
    for (const batch of batches.current) renderVisibleFlora(batch, view.sectors);
    groundCover.current = prepareFloraBatch(tufts, tuftCount, ws);
    reedBed.current = prepareFloraBatch(reeds, reedCount, ws);
    renderVisibleFlora(reedBed.current, view.groundSectors);
    renderVisibleFlora(groundCover.current, view.groundSectors);
    view.groundVisible = '-';
    view.visible = '-';
  }, [worldRef, floraRevision, buildingLayout, vegetationDensity, terrainSegments, view]);

  return (
    <group>
      <instancedMesh ref={oakNear} args={[forest.oakNear, forestMaterials.oakNear, MAX_FLORA]} count={0}
        frustumCulled={false} castShadow={treeShadows} receiveShadow />
      <instancedMesh ref={oakFar} args={[forest.oakFar, forestMaterials.oakFar, MAX_FLORA]} count={0} frustumCulled={false} />
      <instancedMesh ref={firNear} args={[forest.firNear, forestMaterials.firNear, MAX_FLORA]} count={0}
        frustumCulled={false} castShadow={treeShadows} receiveShadow />
      <instancedMesh ref={firFar} args={[forest.firFar, forestMaterials.firFar, MAX_FLORA]} count={0} frustumCulled={false} />

      <instancedMesh ref={palmTrunkRef} args={[undefined, undefined, 1400]} frustumCulled={false} castShadow>
        <cylinderGeometry args={[0.07, 0.13, 1.45, 6]} />
        <meshStandardMaterial color="#785838" roughness={0.92} />
      </instancedMesh>
      <instancedMesh ref={palmCrownRef} args={[undefined, undefined, 1400]} frustumCulled={false} castShadow>
        <boxGeometry args={[1.65, 0.12, 0.36]} />
        <meshStandardMaterial color="#3b9c40" roughness={0.8} />
      </instancedMesh>
      <instancedMesh ref={palmCrownBRef} args={[undefined, undefined, 1400]} frustumCulled={false} castShadow>
        <boxGeometry args={[1.65, 0.12, 0.36]} />
        <meshStandardMaterial color="#48ad4d" roughness={0.8} />
      </instancedMesh>

      <instancedMesh ref={rockRef} args={[undefined, undefined, 1200]} frustumCulled={false} receiveShadow>
        <primitive object={props.stone} attach="geometry" />
        <meshStandardMaterial map={rockPhoto} normalMap={rockRelief} color="#d3cbbb" roughness={.92} />
      </instancedMesh>
      <instancedMesh ref={wheatRef} args={[undefined, undefined, 1600]} frustumCulled={false}>
        <primitive object={props.wheat} attach="geometry" />
        <meshStandardMaterial roughness={0.92} />
      </instancedMesh>
      <instancedMesh ref={reedRef} args={[props.reeds, undefined, 3200]} count={0} frustumCulled={false} receiveShadow>
        <meshStandardMaterial vertexColors side={THREE.DoubleSide} roughness={.88} />
      </instancedMesh>
      <instancedMesh ref={fireRef} args={[undefined, undefined, 1200]} frustumCulled={false}>
        <planeGeometry args={[1.55, 1.7, 1, 4]} />
        <shaderMaterial side={THREE.DoubleSide} transparent depthWrite={false}
          uniforms={{uTime: fireTime.current}}
          vertexShader={FLAME_VERTEX} fragmentShader={FLAME_FRAGMENT} />
      </instancedMesh>
      <instancedMesh ref={tuftRef} args={[undefined, undefined, 16000]} material={grassMaterials[0]} frustumCulled={false}>
        <primitive object={props.distantGrass} attach="geometry" />
      </instancedMesh>
    </group>
  );
}

/** GPU-instanced articulated figures for citizens, soldiers, archers and animals. */
function InstancedUnitsRenderer({
  worldRef,
  canSelectUnit,
  playerColor,
  botColor,
  terrainSegments,
  onSelectUnit,
}: {
  worldRef: React.MutableRefObject<WorldBoxState>;
  canSelectUnit: boolean;
  playerColor: string;
  botColor: string;
  terrainSegments: number;
  onSelectUnit: (id: string) => void;
}) {
  const figure = useMemo(() => ({near: makeHumanFigure('near'), far: makeHumanFigure('far')}), []);
  const cloth = useMemo(() => makeHumanMaterial(0.84), []);
  const face = useMemo(() => makeHumanMaterial(0.69), []);
  const equipment = useMemo(() => makeHumanMaterial(0.52, 0.16), []);
  const unitCull = useMemo(() => ({
    frustum: new THREE.Frustum(), matrix: new THREE.Matrix4(), bounds: new THREE.Sphere(),
    worldBounds: new THREE.Sphere(new THREE.Vector3(0, 40, 0)),
  }), []);
  const detail = useRef<'near' | 'far'>('far');
  useEffect(() => () => {
    Object.values(figure.near).forEach((part) => part.dispose());
    Object.values(figure.far).forEach((part) => part.dispose());
    [cloth, face, equipment].forEach((material) => material.dispose());
  }, [figure, cloth, face, equipment]);
  const hTorsoRef = useRef<THREE.InstancedMesh>(null);
  const hHeadRef = useRef<THREE.InstancedMesh>(null);
  const hLegLRef = useRef<THREE.InstancedMesh>(null);
  const hLegRRef = useRef<THREE.InstancedMesh>(null);
  const hArmLRef = useRef<THREE.InstancedMesh>(null);
  const hArmRRef = useRef<THREE.InstancedMesh>(null);
  const hWeaponRef = useRef<THREE.InstancedMesh>(null);
  const hShieldRef = useRef<THREE.InstancedMesh>(null);
  const hHelmetRef = useRef<THREE.InstancedMesh>(null);
  const hCrownRef = useRef<THREE.InstancedMesh>(null);
  const hTeamRingRef = useRef<THREE.InstancedMesh>(null);
  const contactRef = useRef<THREE.InstancedMesh>(null);

  const bBodyRef = useRef<THREE.InstancedMesh>(null);
  const bHeadRef = useRef<THREE.InstancedMesh>(null);
  const bLegFLRef = useRef<THREE.InstancedMesh>(null);
  const bLegFRRef = useRef<THREE.InstancedMesh>(null);
  const bLegBLRef = useRef<THREE.InstancedMesh>(null);
  const bLegBRRef = useRef<THREE.InstancedMesh>(null);
  const bTeamRingRef = useRef<THREE.InstancedMesh>(null);

  const humanoidIdsRef = useRef<string[]>([]);
  const beastIdsRef = useRef<string[]>([]);
  const colorCacheRef = useRef<Map<string, THREE.Color>>(new Map());
  const getCachedColor = (hex: string): THREE.Color => {
    let c = colorCacheRef.current.get(hex);
    if (!c) {
      c = new THREE.Color(hex);
      colorCacheRef.current.set(hex, c);
    }
    return c;
  };

  // Pre-initialize instanceColor buffers & limb hip/shoulder pivots on mount
  useEffect(() => {
    tmpCol.set('#ffffff');
    const coloredMeshes = [
      hTorsoRef.current,
      hHeadRef.current,
      hArmLRef.current,
      hArmRRef.current,
      hWeaponRef.current,
      hShieldRef.current,
      hHelmetRef.current,
      hCrownRef.current,
      hTeamRingRef.current,
      bBodyRef.current,
      bHeadRef.current,
      bTeamRingRef.current,
    ];
    for (const m of coloredMeshes) {
      if (m) {
        m.setColorAt(0, tmpCol);
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
    }
    // Shift limb cylinder geometries down by half-length once so rotation pivots cleanly at hip/shoulder
    const shiftOnce = (geo: THREE.BufferGeometry | undefined, dy: number) => {
      if (!geo || geo.userData.__pivoted) return;
      geo.translate(0, dy, 0);
      geo.userData.__pivoted = true;
    };
    shiftOnce(bLegFLRef.current?.geometry, -0.34);
    shiftOnce(bLegFRRef.current?.geometry, -0.34);
    shiftOnce(bLegBLRef.current?.geometry, -0.34);
    shiftOnce(bLegBRRef.current?.geometry, -0.34);
  }, []);

  const setPart = (
    mesh: THREE.InstancedMesh,
    idx: number,
    ux: number,
    uy: number,
    uz: number,
    yaw: number,
    sx: number,
    sy: number,
    sz: number,
    lx: number,
    ly: number,
    lz: number,
    rotX = 0,
    rotZ = 0,
  ) => {
    tmpEuler.set(rotX, yaw, rotZ, 'YXZ');
    tmpQuat.setFromEuler(tmpEuler);
    tmpTip.set(lx * sx, ly * sy, lz * sz).applyAxisAngle(UP_AXIS, yaw);
    tmpPos.set(ux + tmpTip.x, uy + tmpTip.y, uz + tmpTip.z);
    tmpScale.set(sx, sy, sz);
    tmpMat4.compose(tmpPos, tmpQuat, tmpScale);
    mesh.setMatrixAt(idx, tmpMat4);
  };

  useFrame(({clock, camera}) => {
    const t = clock.getElapsedTime();
    const state = worldRef.current;
    const camX = camera.position.x;
    const camZ = camera.position.z;

    const hTorso = hTorsoRef.current;
    const hHead = hHeadRef.current;
    const hLegL = hLegLRef.current;
    const hLegR = hLegRRef.current;
    const hArmL = hArmLRef.current;
    const hArmR = hArmRRef.current;
    const hWeapon = hWeaponRef.current;
    const hShield = hShieldRef.current;
    const hHelmet = hHelmetRef.current;
    const hCrown = hCrownRef.current;
    const hTeamRing = hTeamRingRef.current;
    const contact = contactRef.current;

    const bBody = bBodyRef.current;
    const bHead = bHeadRef.current;
    const bLegFL = bLegFLRef.current;
    const bLegFR = bLegFRRef.current;
    const bLegBL = bLegBLRef.current;
    const bLegBR = bLegBRRef.current;
    const bTeamRing = bTeamRingRef.current;

    if (
      !hTorso || !hHead || !hLegL || !hLegR || !hArmL || !hArmR || !hWeapon || !hShield || !hHelmet || !hCrown || !hTeamRing ||
      !bBody || !bHead || !bLegFL || !bLegFR || !bLegBL || !bLegBR || !bTeamRing || !contact
    ) {
      return;
    }

    unitCull.frustum.setFromProjectionMatrix(unitCull.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    unitCull.worldBounds.radius = (state.worldSize || WORLD_SIZE) * 0.75 + 160;
    hTorso.boundingSphere = unitCull.worldBounds;
    bBody.boundingSphere = unitCull.worldBounds;
    const groundAtCamera = sampleRenderedTerrainHeight(state, camX, camZ, terrainSegments);
    const near = camera.position.y - Math.max(0, groundAtCamera) < (detail.current === 'near' ? 55 : 48);
    const next = near ? 'near' : 'far';
    if (next !== detail.current) {
      detail.current = next;
      const parts = figure[next];
      hTorso.geometry = parts.coat;
      hHead.geometry = parts.head;
      hLegL.geometry = hLegR.geometry = parts.leg;
      hArmL.geometry = hArmR.geometry = parts.arm;
      hHelmet.geometry = parts.helmet;
      hShield.geometry = parts.shield;
    }

    let hCount = 0;
    let wCount = 0;
    let sCount = 0;
    let cCount = 0;
    let helmetCount = 0;
    let rCount = 0;
    let bCount = 0;
    let brCount = 0;
    let contactCount = 0;
    const hIds = humanoidIdsRef.current;
    const bIds = beastIdsRef.current;

    for (let i = 0; i < state.units.length; i++) {
      const u = state.units[i];
      if (u.hp <= 0 || u.kind === 'dragon' || u.kind === 'ufo') continue;

      const yaw = u.heading + Math.PI;
      const dCamSq = (u.x - camX) * (u.x - camX) + (u.z - camZ) * (u.z - camZ);
      const isDistantLod = dCamSq > 220000;
      const groundY = Math.max(-0.22, sampleGroundSupport(state, u.x, u.z, yaw,
        isDistantLod ? 0 : 0.35, terrainSegments)) + 0.025;
      // Extra radius retains nearby off-screen casters and keeps the view edge stable.
      unitCull.bounds.center.set(u.x, groundY + 0.8, u.z);
      unitCull.bounds.radius = 10;
      if (!unitCull.frustum.intersectsSphere(unitCull.bounds)) continue;

      const moving = u.state === 'walk' || u.state === 'run';
      const swingSpeed = u.state === 'run' ? 14 : 9.5;
      const swingAmp = !isDistantLod && moving ? (u.state === 'run' ? 0.62 : 0.42) : 0;
      const swing = swingAmp > 0 ? Math.sin(t * swingSpeed + i * 1.1) * swingAmp : 0;
      const isGiant = u.traits.includes('Giant');
      const giantScale = isGiant ? 1.32 : 1.0;
      const showContact = near && dCamSq < 108 * 108 && groundY > 0.09;

      if (u.kind === 'sheep' || u.kind === 'wolf' || u.kind === 'bear') {
        if (bCount >= MAX_BEASTS) continue;
        bIds[bCount] = u.id;
        const sz = (u.kind === 'bear' ? 0.68 : u.kind === 'wolf' ? 0.48 : 0.44) * giantScale;
        if (showContact) {
          setPart(contact, contactCount++, u.x, groundY + 0.025, u.z, yaw,
            sz * 0.65, sz * 1.1, 1, 0, 0, 0, -Math.PI / 2);
        }
        const kFaction = u.kingdomId ? state.kingdoms[u.kingdomId]?.faction : null;
        const kCol = u.kingdomId ? state.kingdoms[u.kingdomId]?.color : null;
        const bodyCol = kCol
          ? kCol
          : u.kind === 'sheep'
            ? '#f8fafc'
            : u.kind === 'wolf'
              ? '#64748b'
              : '#5c3a21';
        const headCol = kCol ? kCol : u.kind === 'sheep' ? '#334155' : bodyCol;

        setPart(bBody, bCount, u.x, groundY, u.z, yaw, sz, sz, sz, 0, 0.82, 0);
        bBody.setColorAt(bCount, u.hitFlashTimer > 0 ? getCachedColor('#ffffff') : getCachedColor(bodyCol));

        setPart(bHead, bCount, u.x, groundY, u.z, yaw, sz, sz, sz, 0, 1.02, -0.78);
        bHead.setColorAt(bCount, getCachedColor(headCol));

        setPart(bLegFL, bCount, u.x, groundY, u.z, yaw, sz, sz, sz, -0.26, 0.68, -0.42, swing);
        setPart(bLegFR, bCount, u.x, groundY, u.z, yaw, sz, sz, sz, 0.26, 0.68, -0.42, -swing);
        setPart(bLegBL, bCount, u.x, groundY, u.z, yaw, sz, sz, sz, -0.26, 0.68, 0.42, -swing);
        setPart(bLegBR, bCount, u.x, groundY, u.z, yaw, sz, sz, sz, 0.26, 0.68, 0.42, swing);

        if (u.kingdomId) {
          setPart(bTeamRing, brCount, u.x, groundY + 0.06, u.z, 0, sz * 1.4, sz * 1.4, sz * 1.4, 0, 0, 0, -Math.PI / 2, 0);
          bTeamRing.setColorAt(brCount, getCachedColor(kFaction === 'player' ? playerColor : kFaction === 'bot' ? botColor : bodyCol));
          brCount++;
        }
        bCount++;
      } else {
        if (hCount >= MAX_HUMANOIDS) continue;
        hIds[hCount] = u.id;
        const isRace = u.kind === 'human' || u.kind === 'elf' || u.kind === 'dwarf' || u.kind === 'orc';
        const skin = isRace ? RACE_CONFIG[u.kind as keyof typeof RACE_CONFIG].skin : '#e2e8f0';
        const kObj = u.kingdomId ? state.kingdoms[u.kingdomId] : null;
        const kFaction = kObj?.faction ?? null;
        const outfit = kFaction === 'player' ? playerColor : kFaction === 'bot' ? botColor : kObj?.color ?? '#475569';
        const roleScaleBonus =
          u.role === 'king' || u.role === 'heavy'
            ? 1.18
            : u.role === 'soldier' || u.role === 'archer'
              ? 1.1
              : 1.0;
        const baseScale = (u.kind === 'dwarf' ? 0.52 : u.kind === 'orc' ? 0.64 : 0.56) * roleScaleBonus * giantScale;
        const build = u.kind === 'orc' ? 1.23 : u.kind === 'dwarf' ? 1.19 : u.kind === 'elf' ? 0.91 : 1;
        const sx = baseScale * build * (u.role === 'heavy' ? 1.11 : 1);
        const sy = baseScale;
        const sz = baseScale;
        if (showContact) {
          setPart(contact, contactCount++, u.x, groundY + 0.025, u.z, yaw,
            sx * 0.71, sz * 0.52, 1, 0, 0, 0, -Math.PI / 2);
        }

        const isWinding = u.windupTimer > 0;
        const isAttacking = u.actionTimer > 0;
        const isBlocking = u.blockTimer > 0;
        const isWorkerAct =
          isAttacking &&
          (u.role === 'farmer' || u.role === 'miner' || u.role === 'builder' || u.role === 'scholar');
        const attackPhase = isAttacking ? Math.sin((0.48 - u.actionTimer) * 14.0) : 0;
        const torsoLean = isWinding
          ? -0.14
          : isAttacking
            ? (isWorkerAct ? 0.18 : 0.28) * Math.max(0, attackPhase)
            : u.retreating
              ? -0.18
              : 0;

        const armSwingR = isWinding
          ? -1.75
          : isAttacking
            ? isWorkerAct
              ? -1.1 + Math.sin(t * 14 + i) * 0.65
              : -1.45 + attackPhase * 1.25
            : swing;
        const armSwingL = isBlocking
          ? -1.15
          : isAttacking && u.role === 'archer'
            ? -0.95
            : -swing;

        setPart(hTorso, hCount, u.x, groundY, u.z, yaw, sx, sy, sz, 0, 1.43, 0, torsoLean, 0);
        tmpCol.copy(getCachedColor(u.hitFlashTimer > 0 ? '#fca5a5' : outfit)).lerp(getCachedColor('#a39a87'), 0.43);
        hTorso.setColorAt(hCount, tmpCol);

        const faceSkin = u.kind === 'human'
          ? HUMAN_SKIN_TONES[u.id.charCodeAt(u.id.length - 1) % HUMAN_SKIN_TONES.length]
          : skin;
        setPart(hHead, hCount, u.x, groundY, u.z, yaw, sx, sy, sz, 0, 2.025, -torsoLean * 0.26);
        hHead.setColorAt(hCount, getCachedColor(u.hitFlashTimer > 0 ? '#ffffff' : faceSkin));

        setPart(hLegL, hCount, u.x, groundY, u.z, yaw, sx, sy, sz, -0.128, 0.988, 0, swing);
        setPart(hLegR, hCount, u.x, groundY, u.z, yaw, sx, sy, sz, 0.128, 0.988, 0, -swing);

        setPart(hArmL, hCount, u.x, groundY, u.z, yaw, sx, sy, sz, -0.276, 1.69, -torsoLean * 0.21, armSwingL);
        hArmL.setColorAt(hCount, tmpCol);

        setPart(hArmR, hCount, u.x, groundY, u.z, yaw, sx, sy, sz, 0.276, 1.69, -torsoLean * 0.21, armSwingR);
        hArmR.setColorAt(hCount, tmpCol);

        // Weapons, Bows & Worker Tools with distinct role colors & lunge/slash arcs
        const isCombatRole = u.role === 'soldier' || u.role === 'heavy' || u.role === 'archer' || u.role === 'scout' || u.role === 'king' || u.kind === 'skeleton';
        if (!isDistantLod && (isCombatRole || u.role === 'miner' || u.role === 'builder' || u.role === 'farmer' || u.role === 'scholar')) {
          const isArch = u.role === 'archer';
          const isWorker = !isCombatRole;
          const handAngle = isArch ? armSwingL : armSwingR;
          const handY = 1.69 - Math.cos(handAngle) * 0.60;
          const handZ = -Math.sin(handAngle) * 0.60 - torsoLean * 0.21 - 0.045;
          setPart(
            hWeapon,
            wCount,
            u.x,
            groundY,
            u.z,
            yaw,
            sx,
            sy,
            sz * (u.role === 'heavy' || u.traits.includes('Champion') ? 1.35 : 1.0),
            isArch ? -0.29 : 0.29,
            handY,
            handZ,
            isArch ? 0.25 : Math.PI * 0.45 + armSwingR,
          );
          const toolCol =
            u.role === 'farmer'
              ? '#eab308'
              : u.role === 'miner'
                ? '#94a3b8'
                : u.role === 'scholar'
                  ? '#38bdf8'
                  : isWorker
                    ? '#b45309'
                    : isArch
                      ? '#d97706'
                      : isAttacking
                        ? '#fef08a'
                        : u.gearTier === 2
                          ? '#7dd3fc'
                          : '#e2e8f0';
          hWeapon.setColorAt(wCount, getCachedColor(toolCol));
          wCount++;
        }

        // Shields on Heavy Guards, Soldiers & Kings (visibly raise & glow gold on block!)
        if (u.role === 'heavy' || u.role === 'soldier' || u.role === 'king') {
          const shieldRaise = isBlocking ? 1.50 : 1.30;
          const shieldForward = isBlocking ? -0.44 : -0.32;
          setPart(
            hShield,
            sCount,
            u.x,
            groundY,
            u.z,
            yaw,
            sx * (u.role === 'heavy' ? 1.25 : 0.95),
            sy * (u.role === 'heavy' ? 1.25 : 0.95),
            sz,
            -0.38,
            shieldRaise,
            shieldForward,
            isBlocking ? -0.22 : 0.08,
          );
          hShield.setColorAt(sCount, getCachedColor(isBlocking ? '#fde047' : outfit));
          sCount++;
        }

        // Distinct High-Contrast Faction Ring at feet (never yellow!)
        if (isCombatRole) {
          setPart(hTeamRing, rCount, u.x, groundY + 0.07, u.z, 0, sx, sy, sz, 0, 0, 0, -Math.PI / 2, 0);
          hTeamRing.setColorAt(rCount, getCachedColor(kFaction === 'player' ? playerColor : kFaction === 'bot' ? botColor : outfit));
          rCount++;
        }

        const champion = u.traits.includes('Champion');
        const crowned = u.role === 'king' || champion;
        const helmet = u.role === 'heavy' || u.role === 'soldier';
        if (crowned) {
          setPart(hCrown, cCount, u.x, groundY, u.z, yaw, sx * 0.66, sy * 0.72, sz * 0.66,
            0, 2.224, -torsoLean * 0.26);
          hCrown.setColorAt(cCount, getCachedColor(champion ? '#38bdf8' : '#facc15'));
          cCount++;
        } else if (helmet && !isDistantLod) {
          setPart(hHelmet, helmetCount, u.x, groundY, u.z, yaw, sx, sy, sz, 0, 2.114, -torsoLean * 0.26);
          hHelmet.setColorAt(helmetCount++, getCachedColor(u.gearTier === 2 ? '#8acde1' : u.gearTier === 1 ? '#8496a6' : '#796c60'));
        }

        hCount++;
      }
    }

    markInstancedRange(hTorso, hCount, true);
    markInstancedRange(hHead, hCount, true);
    markInstancedRange(hLegL, hCount, false);
    markInstancedRange(hLegR, hCount, false);
    markInstancedRange(hArmL, hCount, true);
    markInstancedRange(hArmR, hCount, true);
    markInstancedRange(hWeapon, wCount, true);
    markInstancedRange(hShield, sCount, true);
    markInstancedRange(hHelmet, helmetCount, true);
    markInstancedRange(hCrown, cCount, true);
    markInstancedRange(hTeamRing, rCount, true);
    markInstancedRange(contact, contactCount, false);

    markInstancedRange(bBody, bCount, true);
    markInstancedRange(bHead, bCount, true);
    markInstancedRange(bLegFL, bCount, false);
    markInstancedRange(bLegFR, bCount, false);
    markInstancedRange(bLegBL, bCount, false);
    markInstancedRange(bLegBR, bCount, false);
    markInstancedRange(bTeamRing, brCount, true);
  });

  return (
    <group>
      <instancedMesh ref={contactRef} args={[undefined, undefined, MAX_HUMANOIDS + MAX_BEASTS]} frustumCulled={false} renderOrder={-1}>
        <planeGeometry args={[2, 2]} />
        <shaderMaterial vertexShader={CONTACT_SHADOW_VERTEX} fragmentShader={CONTACT_SHADOW_FRAGMENT}
          transparent depthWrite={false} toneMapped={false} />
      </instancedMesh>
      {/* GPU Instanced Humanoid Citizens, Soldiers, Archers & Kings */}
      <instancedMesh
        ref={hTorsoRef}
        args={[undefined, undefined, MAX_HUMANOIDS]}
        frustumCulled={false}
        castShadow
        receiveShadow
        onClick={
          canSelectUnit
            ? (e) => {
                if (e.instanceId !== undefined && humanoidIdsRef.current[e.instanceId]) {
                  e.stopPropagation();
                  onSelectUnit(humanoidIdsRef.current[e.instanceId]);
                }
              }
            : undefined
        }>
        <primitive object={figure.far.coat} attach="geometry" />
        <primitive object={cloth} attach="material" />
      </instancedMesh>
      <instancedMesh ref={hHeadRef} args={[undefined, undefined, MAX_HUMANOIDS]} frustumCulled={false} castShadow receiveShadow>
        <primitive object={figure.far.head} attach="geometry" />
        <primitive object={face} attach="material" />
      </instancedMesh>
      <instancedMesh ref={hLegLRef} args={[undefined, undefined, MAX_HUMANOIDS]} frustumCulled={false} castShadow receiveShadow>
        <primitive object={figure.far.leg} attach="geometry" />
        <primitive object={cloth} attach="material" />
      </instancedMesh>
      <instancedMesh ref={hLegRRef} args={[undefined, undefined, MAX_HUMANOIDS]} frustumCulled={false} castShadow receiveShadow>
        <primitive object={figure.far.leg} attach="geometry" />
        <primitive object={cloth} attach="material" />
      </instancedMesh>
      <instancedMesh ref={hArmLRef} args={[undefined, undefined, MAX_HUMANOIDS]} frustumCulled={false} receiveShadow>
        <primitive object={figure.far.arm} attach="geometry" />
        <primitive object={cloth} attach="material" />
      </instancedMesh>
      <instancedMesh ref={hArmRRef} args={[undefined, undefined, MAX_HUMANOIDS]} frustumCulled={false} receiveShadow>
        <primitive object={figure.far.arm} attach="geometry" />
        <primitive object={cloth} attach="material" />
      </instancedMesh>
      <instancedMesh ref={hWeaponRef} args={[undefined, undefined, MAX_HUMANOIDS]} frustumCulled={false}>
        <boxGeometry args={[0.07, 0.82, 0.12]} />
        <meshStandardMaterial metalness={0.8} roughness={0.25} />
      </instancedMesh>
      <instancedMesh ref={hShieldRef} args={[undefined, undefined, MAX_HUMANOIDS]} frustumCulled={false} receiveShadow>
        <primitive object={figure.far.shield} attach="geometry" />
        <primitive object={equipment} attach="material" />
      </instancedMesh>
      <instancedMesh ref={hHelmetRef} args={[undefined, undefined, MAX_HUMANOIDS]} frustumCulled={false} receiveShadow>
        <primitive object={figure.far.helmet} attach="geometry" />
        <primitive object={equipment} attach="material" />
      </instancedMesh>
      <instancedMesh ref={hCrownRef} args={[undefined, undefined, MAX_HUMANOIDS]} frustumCulled={false}>
        <cylinderGeometry args={[0.24, 0.18, 0.16, 6]} />
        <meshStandardMaterial metalness={0.85} roughness={0.2} />
      </instancedMesh>
      <instancedMesh ref={hTeamRingRef} args={[undefined, undefined, MAX_HUMANOIDS]} frustumCulled={false}>
        <ringGeometry args={[0.50, 0.56, 18]} />
        <meshBasicMaterial side={THREE.DoubleSide} />
      </instancedMesh>

      {/* GPU Instanced Quadruped Wildlife (Sheep, Wolves, Bears) */}
      <instancedMesh
        ref={bBodyRef}
        args={[undefined, undefined, MAX_BEASTS]}
        frustumCulled={false}
        castShadow
        onClick={
          canSelectUnit
            ? (e) => {
                if (e.instanceId !== undefined && beastIdsRef.current[e.instanceId]) {
                  e.stopPropagation();
                  onSelectUnit(beastIdsRef.current[e.instanceId]);
                }
              }
            : undefined
        }>
        <boxGeometry args={[0.85, 0.72, 1.35]} />
        <meshStandardMaterial roughness={0.9} />
      </instancedMesh>
      <instancedMesh ref={bHeadRef} args={[undefined, undefined, MAX_BEASTS]} frustumCulled={false} castShadow>
        <boxGeometry args={[0.54, 0.48, 0.56]} />
        <meshStandardMaterial roughness={0.85} />
      </instancedMesh>
      <instancedMesh ref={bLegFLRef} args={[undefined, undefined, MAX_BEASTS]} frustumCulled={false}>
        <cylinderGeometry args={[0.1, 0.08, 0.68, 5]} />
        <meshStandardMaterial color="#334155" />
      </instancedMesh>
      <instancedMesh ref={bLegFRRef} args={[undefined, undefined, MAX_BEASTS]} frustumCulled={false}>
        <cylinderGeometry args={[0.1, 0.08, 0.68, 5]} />
        <meshStandardMaterial color="#334155" />
      </instancedMesh>
      <instancedMesh ref={bLegBLRef} args={[undefined, undefined, MAX_BEASTS]} frustumCulled={false}>
        <cylinderGeometry args={[0.1, 0.08, 0.68, 5]} />
        <meshStandardMaterial color="#334155" />
      </instancedMesh>
      <instancedMesh ref={bLegBRRef} args={[undefined, undefined, MAX_BEASTS]} frustumCulled={false}>
        <cylinderGeometry args={[0.1, 0.08, 0.68, 5]} />
        <meshStandardMaterial color="#334155" />
      </instancedMesh>
      <instancedMesh ref={bTeamRingRef} args={[undefined, undefined, MAX_BEASTS]} frustumCulled={false}>
        <ringGeometry args={[0.42, 0.62, 14]} />
        <meshBasicMaterial side={THREE.DoubleSide} />
      </instancedMesh>
    </group>
  );
}

function BuildingMesh({b, groundY, kingdomColor, textures, architecture, shadows, world, segments, terrainRevision}: {
  b: Building; groundY: number; kingdomColor: string; textures: THREE.Texture[];
  architecture: ReturnType<typeof useArchitecture>; shadows: boolean;
  world: WorldBoxState; segments: number; terrainRevision: number;
}) {
  const [stone, stoneNormal, tiles, tilesNormal] = textures;
  const roofColor = useMemo(() => new THREE.Color('#433a31').lerp(new THREE.Color(kingdomColor), 0.5), [kingdomColor]);
  if (b.kind === 'campfire') {
    return (
      <group position={[b.x, groundY, b.z]} scale={buildingScale(b.kind)}>
        <mesh position={[0, -0.02, 0]} castShadow>
          <cylinderGeometry args={[0.52, 0.68, 0.55, 8]} />
          <meshStandardMaterial color="#78716c" roughness={0.95} />
        </mesh>
        <mesh position={[0, 0.42, 0]}>
          <coneGeometry args={[0.28, 0.52, 6]} />
          <meshBasicMaterial color="#fb923c" />
        </mesh>
        <mesh position={[0.85, 1.20, 0]}>
          <cylinderGeometry args={[0.06, 0.09, 2.4, 6]} />
          <meshStandardMaterial color="#514032" roughness={0.86} />
        </mesh>
        <mesh position={[1.15, 2.05, 0]}>
          <boxGeometry args={[0.68, 0.48, 0.05]} />
          <meshStandardMaterial color={kingdomColor} roughness={0.9} />
        </mesh>
      </group>
    );
  }
  if (b.kind === 'mine') {
    return (
      <group position={[b.x, groundY, b.z]} scale={buildingScale(b.kind)}>
        <mesh position={[0, 0.52, 0]} castShadow receiveShadow>
          <dodecahedronGeometry args={[0.85, 0]} />
          <meshStandardMaterial color="#57534e" roughness={0.92} />
        </mesh>
        <mesh position={[0, 0.45, 0.52]} castShadow>
          <boxGeometry args={[0.7, 0.65, 0.45]} />
          <meshStandardMaterial color="#78350f" roughness={0.9} />
        </mesh>
        <mesh position={[0.42, 0.65, 0.25]}>
          <octahedronGeometry args={[0.24, 0]} />
          <meshStandardMaterial color="#facc15" metalness={0.8} roughness={0.2} emissive="#ca8a04" emissiveIntensity={0.4} />
        </mesh>
      </group>
    );
  }
  if (b.kind === 'market') {
    return (
      <group position={[b.x, groundY, b.z]} scale={buildingScale(b.kind)}>
        <mesh position={[0, -0.06, 0]} receiveShadow>
          <boxGeometry args={[1.75, 0.52, 1.5]} />
          <meshStandardMaterial color="#78716c" roughness={0.9} />
        </mesh>
        <mesh position={[0, 0.6, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.4, 0.8, 1.1]} />
          <meshStandardMaterial color="#b48a5a" roughness={0.86} />
        </mesh>
        <mesh position={[0, 1.15, 0]} castShadow>
          <boxGeometry args={[1.7, 0.24, 1.38]} />
          <meshStandardMaterial color={kingdomColor} roughness={0.65} />
        </mesh>
        <mesh position={[0, 1.28, 0]}>
          <boxGeometry args={[0.55, 0.06, 1.4]} />
          <meshStandardMaterial color="#fef3c7" roughness={0.7} />
        </mesh>
        <mesh position={[0, 1.48, 0]}>
          <octahedronGeometry args={[0.24, 0]} />
          <meshStandardMaterial color="#facc15" metalness={0.88} roughness={0.18} />
        </mesh>
      </group>
    );
  }
  if (b.kind === 'dock') {
    return (
      <group position={[b.x, 0.14, b.z]}>
        <mesh position={[0, 0.1, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.65, 0.22, 2.6]} />
          <meshStandardMaterial color="#7c5331" roughness={0.9} />
        </mesh>
        {[
          [-0.65, -1.05],
          [0.65, -1.05],
          [-0.65, 1.05],
          [0.65, 1.05],
        ].map(([px, pz], pi) => (
          <mesh key={pi} position={[px, -0.95, pz]}>
            <cylinderGeometry args={[0.09, 0.1, 2.1, 6]} />
            <meshStandardMaterial color="#4a2e16" roughness={0.95} />
          </mesh>
        ))}
        <mesh position={[-0.45, 0.34, 0.5]} castShadow>
          <boxGeometry args={[0.42, 0.36, 0.42]} />
          <meshStandardMaterial color="#a16207" roughness={0.85} />
        </mesh>
        <mesh position={[0.58, 0.62, 0.9]}>
          <cylinderGeometry args={[0.04, 0.05, 0.9, 6]} />
          <meshStandardMaterial color="#3f2814" />
        </mesh>
        <mesh position={[0.58, 1.12, 0.9]}>
          <sphereGeometry args={[0.12, 8, 8]} />
          <meshBasicMaterial color="#fde047" />
        </mesh>
        <mesh position={[0, 0.72, -0.95]}>
          <cylinderGeometry args={[0.07, 0.07, 1.25, 6]} />
          <meshStandardMaterial color="#5c3a21" />
        </mesh>
        <mesh position={[0.3, 1.08, -0.95]}>
          <boxGeometry args={[0.55, 0.36, 0.05]} />
          <meshStandardMaterial color={kingdomColor} />
        </mesh>
      </group>
    );
  }
  if (b.kind === 'farm' || b.kind === 'tower' || b.kind === 'house') {
    const model = b.kind === 'farm' ? 'barn' : b.kind === 'house' ? 'cottage' : 'tower';
    return <GroundedArchitecture building={b} world={world} segments={segments} terrainRevision={terrainRevision}
      model={model} assets={architecture} color={kingdomColor} shadows={shadows} />;
  }
  if (b.kind === 'granary') {
    return (
      <group position={[b.x, groundY, b.z]} scale={buildingScale(b.kind)}>
        <mesh position={[0, -0.06, 0]} receiveShadow>
          <cylinderGeometry args={[0.92, 1.02, 0.5, 10]} />
          <meshStandardMaterial color="#78716c" roughness={0.92} />
        </mesh>
        <mesh position={[0, 0.75, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.76, 0.84, 1.35, 10]} />
          <meshStandardMaterial color="#d6b37c" roughness={0.86} />
        </mesh>
        <mesh position={[0, 1.65, 0]} castShadow>
          <coneGeometry args={[0.92, 0.75, 10]} />
          <meshStandardMaterial color="#ca8a04" roughness={0.78} />
        </mesh>
      </group>
    );
  }
  if (b.kind === 'academy') {
    return (
      <group position={[b.x, groundY, b.z]} scale={buildingScale(b.kind)}>
        <mesh position={[0, -0.06, 0]} receiveShadow>
          <boxGeometry args={[1.95, 0.54, 1.75]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.85} />
        </mesh>
        <mesh position={[0, 0.72, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.6, 1.1, 1.4]} />
          <meshStandardMaterial color="#f1f5f9" roughness={0.8} />
        </mesh>
        <mesh position={[0, 1.45, 0]} castShadow>
          <sphereGeometry args={[0.68, 12, 10]} />
          <meshStandardMaterial color={kingdomColor} roughness={0.55} />
        </mesh>
      </group>
    );
  }
  if (b.kind === 'workshop') {
    return (
      <group position={[b.x, groundY, b.z]} scale={buildingScale(b.kind)}>
        <mesh position={[0, -0.06, 0]} receiveShadow>
          <boxGeometry args={[1.7, 0.52, 1.45]} />
          <meshStandardMaterial color="#57534e" roughness={0.92} />
        </mesh>
        <mesh position={[0, 0.58, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.4, 0.9, 1.15]} />
          <meshStandardMaterial color="#78716c" roughness={0.88} />
        </mesh>
        <mesh position={[0.45, 1.25, -0.25]} castShadow>
          <cylinderGeometry args={[0.16, 0.22, 1.1, 8]} />
          <meshStandardMaterial color="#292524" roughness={0.9} />
        </mesh>
        <mesh position={[0.45, 1.85, -0.25]}>
          <sphereGeometry args={[0.14, 8, 8]} />
          <meshBasicMaterial color="#fb923c" />
        </mesh>
      </group>
    );
  }
  if (b.kind === 'sanctuary') {
    return (
      <group position={[b.x, groundY, b.z]} scale={buildingScale(b.kind)}>
        <mesh position={[0, -0.04, 0]} receiveShadow>
          <cylinderGeometry args={[1.05, 1.18, 0.52, 8]} />
          <meshStandardMaterial map={stone} normalMap={stoneNormal} color="#8f8576" roughness={0.92} />
        </mesh>
        <mesh position={[0, 0.85, 0]} castShadow>
          <cylinderGeometry args={[0.45, 0.58, 1.45, 8]} />
          <meshStandardMaterial map={stone} normalMap={stoneNormal} color="#b6a395" roughness={0.88} />
        </mesh>
        <mesh position={[0, 1.95, 0]}>
          <octahedronGeometry args={[0.38, 0]} />
          <meshStandardMaterial color="#3f90a2" emissive="#137b8d" emissiveIntensity={0.20} />
        </mesh>
      </group>
    );
  }
  if (b.kind === 'shelter') {
    return (
      <group position={[b.x, groundY, b.z]} scale={buildingScale(b.kind)}>
        <mesh position={[0, 0.42, 0]} castShadow receiveShadow>
          <sphereGeometry args={[0.98, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5]} />
          <meshStandardMaterial color="#475569" roughness={0.88} metalness={0.25} />
        </mesh>
        <mesh position={[0, 0.3, 0.88]}>
          <boxGeometry args={[0.46, 0.5, 0.22]} />
          <meshStandardMaterial color="#1e293b" />
        </mesh>
      </group>
    );
  }
  if (b.kind === 'barracks') {
    return (
      <group position={[b.x, groundY, b.z]} scale={buildingScale(b.kind)}>
        <mesh position={[0, -0.06, 0]} receiveShadow>
          <boxGeometry args={[1.85, 0.58, 1.6]} />
          <meshStandardMaterial color="#475569" roughness={0.9} />
        </mesh>
        <mesh position={[0, 0.7, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.55, 1.05, 1.3]} />
          <meshStandardMaterial map={stone} normalMap={stoneNormal} color="#9b8d80" roughness={0.92} />
        </mesh>
        <mesh position={[-0.75, 0.95, 0.62]} castShadow>
          <cylinderGeometry args={[0.24, 0.28, 1.5, 8]} />
          <meshStandardMaterial map={stone} normalMap={stoneNormal} color="#ac9a88" roughness={0.92} />
        </mesh>
        <mesh position={[0.75, 0.95, 0.62]} castShadow>
          <cylinderGeometry args={[0.24, 0.28, 1.5, 8]} />
          <meshStandardMaterial map={stone} normalMap={stoneNormal} color="#ac9a88" roughness={0.92} />
        </mesh>
        <mesh position={[0, 1.48, 0]} rotation={[0, Math.PI / 4, 0]} castShadow>
          <coneGeometry args={[1.25, 0.72, 4]} />
          <meshStandardMaterial map={tiles} normalMap={tilesNormal} color={roofColor} roughness={0.88} />
        </mesh>
        <mesh position={[0, 0.5, 0.66]}>
          <boxGeometry args={[0.42, 0.58, 0.06]} />
          <meshStandardMaterial color="#451a03" roughness={0.9} />
        </mesh>
      </group>
    );
  }
  return null;
}

function BossUnitMesh({
  unit,
  factionColor,
  canSelectUnit,
  onSelect,
  worldRef,
  terrainSegments,
}: {
  unit: Unit;
  factionColor: string | null;
  canSelectUnit: boolean;
  onSelect: (id: string) => void;
  terrainSegments: number;
  worldRef: React.MutableRefObject<WorldBoxState>;
}) {
  const rootRef = useRef<THREE.Group>(null);
  const wingLRef = useRef<THREE.Mesh>(null);
  const wingRRef = useRef<THREE.Mesh>(null);

  const primaryCol = useMemo(() =>
    new THREE.Color('#604b3b').lerp(new THREE.Color(factionColor ?? '#76402f'), 0.44), [factionColor]);
  const wingCol = useMemo(() => primaryCol.clone().multiplyScalar(0.73), [primaryCol]);
  const wingMeshes = useMemo(() => [dragonWingGeometry(-1), dragonWingGeometry(1)], []);
  useEffect(() => () => wingMeshes.forEach((mesh) => mesh.dispose()), [wingMeshes]);

  useFrame(({clock}) => {
    const t = clock.getElapsedTime();
    const u = worldRef.current.units.find((x) => x.id === unit.id);
    if (!u || !rootRef.current) return;
    const g = Math.max(0, sampleRenderedTerrainHeight(worldRef.current, u.x, u.z, terrainSegments));
    rootRef.current.position.set(u.x, g + 7.5 + Math.sin(t * 2.5) * 0.35, u.z);
    rootRef.current.rotation.y = u.heading + Math.PI;
    if (wingLRef.current && wingRRef.current) {
      const flap = Math.sin(t * 7.2) * 0.46;
      wingLRef.current.rotation.z = 0.18 + flap;
      wingRRef.current.rotation.z = -0.18 - flap;
    }
  });

  if (unit.kind === 'ufo') {
    const domeCol = factionColor ?? '#38bdf8';
    return (
      <group
        ref={rootRef}
        position={[unit.x, unit.y, unit.z]}
        onClick={
          canSelectUnit
            ? (e) => {
                e.stopPropagation();
                onSelect(unit.id);
              }
            : undefined
        }>
        <mesh castShadow>
          <cylinderGeometry args={[0.75, 1.6, 0.44, 18]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.85} roughness={0.2} />
        </mesh>
        <mesh position={[0, 0.36, 0]}>
          <sphereGeometry args={[0.64, 16, 12]} />
          <meshStandardMaterial color={domeCol} emissive={domeCol} emissiveIntensity={0.65} transparent opacity={0.88} />
        </mesh>
        <mesh position={[0, -0.22, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[1.15, 0.09, 8, 24]} />
          <meshBasicMaterial color={domeCol} />
        </mesh>
      </group>
    );
  }

  return (
    <group
      ref={rootRef}
      position={[unit.x, unit.y, unit.z]}
      onClick={
        canSelectUnit
          ? (e) => {
              e.stopPropagation();
              onSelect(unit.id);
            }
          : undefined
      }>
      <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
        <capsuleGeometry args={[0.56, 1.75, 6, 10]} />
        <meshStandardMaterial color={primaryCol} roughness={0.52} />
      </mesh>
      <mesh position={[0, 0.35, -1.25]} rotation={[0.9, 0, 0]} castShadow>
        <cylinderGeometry args={[0.24, 0.36, 0.9, 8]} />
        <meshStandardMaterial color={primaryCol} roughness={0.52} />
      </mesh>
      <mesh position={[0, 0.58, -1.75]} scale={[0.88, 0.75, 1.4]} castShadow>
        <sphereGeometry args={[0.41, 10, 8]} />
        <meshStandardMaterial color={primaryCol} roughness={0.75} />
      </mesh>
      <mesh position={[-0.22, 0.65, -2.0]}>
        <sphereGeometry args={[0.07, 6, 6]} />
        <meshBasicMaterial color="#fde047" />
      </mesh>
      <mesh position={[0.22, 0.65, -2.0]}>
        <sphereGeometry args={[0.07, 6, 6]} />
        <meshBasicMaterial color="#fde047" />
      </mesh>
      <mesh position={[-0.18, 0.88, -1.55]} rotation={[-0.6, 0, 0.25]}>
        <coneGeometry args={[0.09, 0.62, 6]} />
        <meshStandardMaterial color="#fef08a" />
      </mesh>
      <mesh position={[0.18, 0.88, -1.55]} rotation={[-0.6, 0, -0.25]}>
        <coneGeometry args={[0.09, 0.62, 6]} />
        <meshStandardMaterial color="#fef08a" />
      </mesh>
      <mesh ref={wingLRef} position={[-0.38, 0.27, -0.28]} geometry={wingMeshes[0]} castShadow>
        <meshStandardMaterial color={wingCol} vertexColors side={THREE.DoubleSide} roughness={0.86} />
      </mesh>
      <mesh ref={wingRRef} position={[0.38, 0.27, -0.28]} geometry={wingMeshes[1]} castShadow>
        <meshStandardMaterial color={wingCol} vertexColors side={THREE.DoubleSide} roughness={0.86} />
      </mesh>
      <mesh position={[0, -0.05, 1.65]} rotation={[-Math.PI / 2, 0, 0]} castShadow>
        <coneGeometry args={[0.26, 1.8, 6]} />
        <meshStandardMaterial color={wingCol} />
      </mesh>
    </group>
  );
}

const FLAME_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 center = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    vec2 scale = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
    vec3 right = normalize(vec3(viewMatrix[0].x, 0.0, viewMatrix[2].x));
    vec3 offset = right * position.x * scale.x + vec3(0.0, (position.y + 0.85) * scale.y, 0.0);
    gl_Position = projectionMatrix * viewMatrix * (center + vec4(offset, 0.0));
  }
`;
const FLAME_FRAGMENT = `
  varying vec2 vUv;
  uniform float uTime;
  void main() {
    vec2 p = vUv;
    float sway = sin(p.y * 9.0 - uTime * 8.0) * 0.12 * p.y;
    float width = 0.44 * (1.0 - p.y * 0.88);
    float mask = 1.0 - smoothstep(width * 0.27, width, abs(p.x - 0.5 - sway));
    float tongue = 1.0 - smoothstep(0.03, 0.19 * (1.0 - p.y * 0.7), abs(p.x - 0.30 + sway * 0.6));
    mask = max(mask, tongue * (1.0 - smoothstep(0.35, 0.73, p.y)) * 0.69);
    float flicker = 0.71 + 0.21 * sin(uTime * 10.0 + p.x * 17.0) + 0.08 * cos(uTime * 15.0 + p.y * 19.0);
    float alpha = mask * (1.0 - smoothstep(0.61, 1.0, p.y)) * smoothstep(0.0, 0.13, p.y) * flicker;
    vec3 heat = mix(vec3(1.0, 0.74, 0.18), vec3(0.88, 0.10, 0.01), smoothstep(0.08, 0.90, p.y));
    gl_FragColor = vec4(heat, alpha);
    #include <colorspace_fragment>
  }
`;

const WEATHER_VERTEX = `
  uniform float uTime;
  uniform float uKind;
  varying float vOpacity;
  void main() {
    vec3 p = position;
    float seed = position.z;
    if (uKind > 2.5) {
      float angle = position.x * 6.2832;
      float radius = pow(position.y, 0.63) * mix(0.4, 0.95, seed);
      p = vec3(cos(angle) * radius, seed * 0.65, sin(angle) * radius);
      vOpacity = (1.0 - position.y * 0.78) * (0.76 + 0.24 * sin(uTime * 16.0 + seed * 29.0));
    } else if (uKind > 1.5) {
      float angle = position.x * 6.2832 + uTime * (4.2 - position.y * 2.7);
      float radius = (0.46 + pow(position.y, 0.77) * 3.5) * mix(0.77, 1.27, seed);
      p = vec3(cos(angle) * radius + position.y * position.y * 2.0, 0.2 + position.y * 10.0, sin(angle) * radius);
      vOpacity = (0.92 - position.y * 0.55) * (0.75 + seed * 0.25);
    } else {
      float progress = fract(position.y - uTime * (uKind > 0.5 ? 0.41 : 1.3));
      p = vec3((position.x - 0.5) * 8.6 + sin(uTime * 2.1 + seed * 18.0) * 0.42,
        (progress - 0.45) * 10.5, (seed - 0.5) * 8.6);
      vOpacity = min(progress * 5.0, (1.0 - progress) * 5.0);
    }
    vec4 view = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * view;
    gl_PointSize = clamp((uKind > 2.5 ? 475.0 : uKind > 1.5 ? 680.0 : 160.0) / max(1.0, -view.z), 1.0, 24.0);
  }
`;

const WEATHER_FRAGMENT = `
  uniform float uKind;
  varying float vOpacity;
  void main() {
    vec2 uv = gl_PointCoord * 2.0 - 1.0;
    float soft = 1.0 - smoothstep(0.01, 1.0, dot(uv, uv));
    vec3 color = uKind > 2.5 ? mix(vec3(0.41, 0.25, 0.11), vec3(0.96, 0.33, 0.04), vOpacity)
      : uKind > 1.5 ? vec3(0.117, 0.099, 0.078) : vec3(0.66, 0.81, 0.90);
    if (uKind < 0.5) soft *= 1.0 - smoothstep(0.035, 0.55, abs(uv.x - uv.y * 0.28));
    gl_FragColor = vec4(color, soft * vOpacity * (uKind > 1.5 && uKind < 2.5 ? 0.54 : uKind > 0.5 ? 0.66 : 0.48));
    #include <colorspace_fragment>
  }
`;

const WEATHER_POINTS = Float32Array.from({length: 480}, (_, i) => {
  const hash = Math.sin((i + 1) * 78.233) * 43758.5453;
  return hash - Math.floor(hash);
});

const FUNNEL_POINTS = Float32Array.from({length: 5400}, (_, i) => {
  const hash = Math.sin((i + 241) * 91.7167) * 24638.445;
  return hash - Math.floor(hash);
});

function WeatherParticles({kind, time}: {kind: number; time: {value: number}}) {
  const uniforms = useMemo(() => ({uKind: {value: kind}, uTime: time}), [kind, time]);
  return (
    <points frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[kind === 2 ? FUNNEL_POINTS : WEATHER_POINTS, 3]} />
      </bufferGeometry>
      <shaderMaterial vertexShader={WEATHER_VERTEX} fragmentShader={WEATHER_FRAGMENT}
        uniforms={uniforms} transparent depthWrite={false} />
    </points>
  );
}

const BOLT_POINTS = new Float32Array([
  0, 0, 0, 0.72, 5, -0.4, 0.72, 5, -0.4, -0.55, 10, -0.6,
  -0.55, 10, -0.6, 1.4, 16, 0.1, 1.4, 16, 0.1, 0.8, 22, 0.75,
  0.8, 22, 0.75, 1.6, 28, 1.1, 1.4, 16, 0.1, 3.2, 18, -1.3,
]);

export function WorldEntities({
  worldRef,
  floraRevision,
  heightRevision,
  entityRevision,
  selectedUnitId,
  selectedBuildingId,
  canSelectUnit,
  showCityLabels,
  playerColor,
  botColor,
  vegetationDensity,
  treeShadows,
  terrainSegments = 192,
  fogOfWar,
  onSelectUnit,
}: {
  worldRef: React.MutableRefObject<WorldBoxState>;
  floraRevision: number;
  heightRevision: number;
  entityRevision: number;
  selectedUnitId: string | null;
  selectedBuildingId?: string | null;
  canSelectUnit: boolean;
  showCityLabels: boolean;
  playerColor: string;
  botColor: string;
  vegetationDensity: number;
  treeShadows: boolean;
  terrainSegments?: number;
  fogOfWar: boolean;
  onSelectUnit: (unitId: string) => void;
}) {
  const world = worldRef.current;
  const buildingTextures = useSurfaceTextures(BUILDING_TEXTURES);
  const architecture = useArchitecture();
  const buildingLayout = useMemo(() => world.buildings.filter((b) => b.hp > 0)
    .map((b) => `${b.id}:${b.kind}:${b.x}:${b.z}`).join('|'), [world, entityRevision]);
  const weatherTime = useRef({value: 0});
  const trader = useRiverTrader();
  const tornadoGroupRefs = useRef<Record<string, THREE.Group | null>>({});
  const weatherGroupRefs = useRef<Record<string, THREE.Group | null>>({});
  const projInstRef = useRef<THREE.InstancedMesh>(null);
  const expPoolRefs = useRef<Array<THREE.Group | null>>([]);
  const meteorPoolRefs = useRef<Array<THREE.Group | null>>([]);
  const lightPoolRefs = useRef<Array<THREE.Group | null>>([]);
  const selectedRingRef = useRef<THREE.Mesh>(null);

  useEffect(() => {
    if (projInstRef.current) {
      tmpCol.set('#fde047');
      projInstRef.current.setColorAt(0, tmpCol);
      if (projInstRef.current.instanceColor) projInstRef.current.instanceColor.needsUpdate = true;
    }
  }, []);

  useFrame(({clock}) => {
    const t = clock.getElapsedTime();
    weatherTime.current.value = t;
    const state = worldRef.current;

    if (selectedRingRef.current) {
      const sel = selectedUnitId ? state.units.find((u) => u.id === selectedUnitId) : null;
      if (sel) {
        selectedRingRef.current.visible = true;
        selectedRingRef.current.position.set(sel.x, Math.max(0.08, sampleRenderedTerrainHeight(state, sel.x, sel.z, terrainSegments) + 0.08), sel.z);
        selectedRingRef.current.rotation.z = t * 1.8;
      } else {
        selectedRingRef.current.visible = false;
      }
    }

    const reliefAt = (x: number, z: number) =>
      sampleRenderedTerrainHeight(state, x, z, terrainSegments) - sampleWorldHeight(state, x, z);

    // Zero-Re-Render GPU Instanced Arrows & Tower Bolts
    const pMesh = projInstRef.current;
    if (pMesh) {
      const pCount = Math.min(MAX_PROJECTILES, state.projectiles.length);
      for (let i = 0; i < pCount; i++) {
        const p = state.projectiles[i];
        const yaw = Math.atan2(p.tx - p.x, p.tz - p.z);
        tmpObj.position.set(p.x, p.y + reliefAt(p.x, p.z), p.z);
        tmpObj.rotation.set(0, yaw, 0);
        tmpObj.scale.set(1, 1, 1);
        tmpObj.updateMatrix();
        pMesh.setMatrixAt(i, tmpObj.matrix);
        tmpCol.set(p.color);
        pMesh.setColorAt(i, tmpCol);
      }
      markInstancedRange(pMesh, pCount, true);
    }

    for (const tor of state.tornadoes) {
      const grp = tornadoGroupRefs.current[tor.id];
      if (!grp) continue;
      grp.position.set(tor.x, Math.max(0, sampleRenderedTerrainHeight(state, tor.x, tor.z, terrainSegments)), tor.z);

    }

    for (const wz of state.weatherZones) {
      const grp = weatherGroupRefs.current[wz.id];
      if (!grp) continue;
      grp.position.set(wz.x, Math.max(0, sampleRenderedTerrainHeight(state, wz.x, wz.z, terrainSegments)) + 6.5, wz.z);
    }

    // Pre-allocated Meteor Pool
    for (let i = 0; i < POOL_METEORS; i++) {
      const grp = meteorPoolRefs.current[i];
      if (!grp) continue;
      const m = state.meteors[i];
      if (!m) {
        grp.visible = false;
      } else {
        grp.visible = true;
        grp.position.set(m.x, m.y + reliefAt(m.x, m.z), m.z);
        grp.rotation.x += 0.1;
        grp.rotation.z += 0.08;
      }
    }

    // Pre-allocated Lightning Pool
    for (let i = 0; i < POOL_LIGHTNINGS; i++) {
      const grp = lightPoolRefs.current[i];
      if (!grp) continue;
      const l = state.lightnings[i];
      if (!l) {
        grp.visible = false;
      } else {
        grp.visible = true;
        grp.position.set(l.x, l.y + reliefAt(l.x, l.z), l.z);
      }
    }

    // Pre-allocated Explosion Pool
    for (let i = 0; i < POOL_EXPLOSIONS; i++) {
      const grp = expPoolRefs.current[i];
      if (!grp) continue;
      const ex = state.explosions[i];
      if (!ex) {
        grp.visible = false;
      } else {
        grp.visible = true;
        const p = ex.age / ex.maxAge;
        const sc = (0.3 + p * ex.radius * 0.75) * (ex.isMega ? 1.45 : 1.0);
        grp.position.set(ex.x, ex.y + reliefAt(ex.x, ex.z) + (ex.isMega ? p * 4.5 : p * 1.2), ex.z);
        grp.scale.setScalar(sc);
      }
    }
  });

  const citiesList = useMemo(() => Object.values(world.cities) as City[], [entityRevision, world.cities]);
  const bossUnits = useMemo(
    () => world.units.filter((u) => u.kind === 'dragon' || u.kind === 'ufo'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entityRevision],
  );
  const unclaimedDiscoveries = useMemo(
    () => world.discoveries.filter((d) => !d.claimedByKingdomId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entityRevision],
  );
  const enemyClusters = useMemo(() => {
    if (world.mode !== 'versus_bot' || world.matchPhase !== 'active') return [];
    return getEnemyIntel(world, fogOfWar).clusters.filter((c) => !c.label.includes('(City)'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityRevision, fogOfWar]);
  const playerK = world.playerKingdomId ? world.kingdoms[world.playerKingdomId] : null;

  return (
    <group>
      <InstancedFloraAndProps
        worldRef={worldRef}
        floraRevision={floraRevision + heightRevision}
        buildingLayout={buildingLayout}
        vegetationDensity={vegetationDensity}
        treeShadows={treeShadows}
        terrainSegments={terrainSegments}
      />

      <InstancedUnitsRenderer
        worldRef={worldRef}
        canSelectUnit={canSelectUnit}
        playerColor={playerColor}
        botColor={botColor}
        terrainSegments={terrainSegments}
        onSelectUnit={onSelectUnit}
      />

      {/* Seeded Ancient Ruins & Discovery Points of Interest */}
      {unclaimedDiscoveries.map((dn) => (
        <group key={dn.id} position={[dn.x, Math.max(0.2, sampleRenderedTerrainHeight(world, dn.x, dn.z, terrainSegments)), dn.z]}>
          <mesh position={[0, 1.1, 0]} castShadow>
            <cylinderGeometry args={[0.45, 0.72, 2.2, 6]} />
            <meshStandardMaterial color="#64748b" roughness={0.85} />
          </mesh>
          <mesh position={[0, 3.0, 0]} rotation={[0, Math.PI / 4, 0]}>
            <octahedronGeometry args={[0.52, 0]} />
            <meshStandardMaterial color="#4a9cb1" emissive="#167991" emissiveIntensity={0.27} roughness={0.65} />
          </mesh>
        </group>
      ))}

      {/* GPU Instanced Flying Arrows & Watchtower Bolts (Zero React re-renders) */}
      <instancedMesh ref={projInstRef} args={[undefined, undefined, MAX_PROJECTILES]} frustumCulled={false}>
        <boxGeometry args={[0.16, 0.16, 0.95]} />
        <meshBasicMaterial />
      </instancedMesh>

      {bossUnits.map((bu) => (
        <BossUnitMesh
          key={bu.id}
          unit={bu}
          factionColor={bu.kingdomId ? world.kingdoms[bu.kingdomId]?.color ?? null : null}
          canSelectUnit={canSelectUnit}
          onSelect={onSelectUnit}
          worldRef={worldRef}
          terrainSegments={terrainSegments}
        />
      ))}

      <mesh ref={selectedRingRef} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.55, 0.78, 24]} />
        <meshBasicMaterial color="#38bdf8" side={THREE.DoubleSide} />
      </mesh>

      <SettlementRoads world={world} heightRevision={heightRevision} segments={terrainSegments} />
      <BuildingContactShadows world={world} heightRevision={heightRevision} segments={terrainSegments} />
      {world.buildings.map((b) => {
        const kObj = world.kingdoms[b.kingdomId];
        const kColor =
          kObj?.faction === 'player'
            ? playerColor
            : kObj?.faction === 'bot'
              ? botColor
              : kObj?.color ?? '#38bdf8';
        const groundY = b.kind === 'dock' ? 0.14 : sampleRenderedTerrainHeight(world, b.x, b.z, terrainSegments);
        return (
          <React.Fragment key={b.id}>
            <BuildingMesh b={b} groundY={groundY} kingdomColor={kColor} textures={buildingTextures}
              architecture={architecture} shadows={treeShadows} world={world} segments={terrainSegments} terrainRevision={heightRevision} />
            {selectedBuildingId === b.id && (
              <mesh position={[b.x, groundY + 0.08, b.z]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[Math.max(1.1, buildingRadius(b)), Math.max(1.1, buildingRadius(b)) + 0.28, 24]} />
                <meshBasicMaterial color="#38bdf8" side={THREE.DoubleSide} />
              </mesh>
            )}
          </React.Fragment>
        );
      })}

      {playerK && playerK.rallyTargetX !== null && playerK.rallyTargetZ !== null && (
        <group
          position={[
            playerK.rallyTargetX,
            Math.max(0.1, sampleRenderedTerrainHeight(world, playerK.rallyTargetX, playerK.rallyTargetZ, terrainSegments)),
            playerK.rallyTargetZ,
          ]}>
          <mesh position={[0, 2.1, 0]}>
            <cylinderGeometry args={[0.09, 0.09, 4.2, 8]} />
            <meshStandardMaterial color="#facc15" metalness={0.8} roughness={0.2} />
          </mesh>
          <mesh position={[0.72, 3.6, 0]}>
            <boxGeometry args={[1.4, 0.85, 0.09]} />
            <meshBasicMaterial color="#38bdf8" />
          </mesh>
          <mesh position={[0, 0.12, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[2.2, 2.65, 24]} />
            <meshBasicMaterial color="#38bdf8" side={THREE.DoubleSide} transparent opacity={0.85} />
          </mesh>
        </group>
      )}

      {playerK && playerK.holdTargetX !== null && playerK.holdTargetZ !== null && (
        <group
          position={[
            playerK.holdTargetX,
            Math.max(0.1, sampleRenderedTerrainHeight(world, playerK.holdTargetX, playerK.holdTargetZ, terrainSegments)),
            playerK.holdTargetZ,
          ]}>
          <mesh position={[0, 1.8, 0]}>
            <cylinderGeometry args={[0.09, 0.09, 3.6, 8]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.8} roughness={0.2} />
          </mesh>
          <mesh position={[0, 3.3, 0]}>
            <octahedronGeometry args={[0.55, 0]} />
            <meshBasicMaterial color="#10b981" />
          </mesh>
          <mesh position={[0, 0.12, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[2.6, 3.05, 24]} />
            <meshBasicMaterial color="#10b981" side={THREE.DoubleSide} transparent opacity={0.85} />
          </mesh>
        </group>
      )}

      {/* Enemy Military Group Tracking Beacons (never lose 1-3 remaining soldiers!) */}
      {showCityLabels &&
        enemyClusters.map((ec, idx) => {
          const ey = Math.max(0.4, sampleRenderedTerrainHeight(world, ec.x, ec.z, terrainSegments)) + 4.4;
          return (
            <group key={`ec-${idx}`} position={[ec.x, ey, ec.z]}>
              <mesh>
                <octahedronGeometry args={[0.55, 0]} />
                <meshBasicMaterial color={botColor} />
              </mesh>
              <Html center zIndexRange={[4, 0]}>
                <div
                  className="pointer-events-none select-none px-1.5 py-0.5 rounded text-[9px] font-bold whitespace-nowrap border shadow"
                  style={{backgroundColor: 'rgba(15, 23, 42, 0.92)', borderColor: botColor, color: '#fecaca'}}>
                  ⚔ {ec.count} Mil {ec.hasCommander ? '★' : ''}
                </div>
              </Html>
            </group>
          );
        })}

      {showCityLabels &&
        citiesList.map((city) => {
          const y = Math.max(0.5, sampleRenderedTerrainHeight(world, city.x, city.z, terrainSegments)) + 4.0;
          const k = world.kingdoms[city.kingdomId];
          const badgeCol =
            k?.faction === 'player' ? playerColor : k?.faction === 'bot' ? botColor : city.color;
          const atWar = k && Object.values(k.relations).some((r) => r === 'war');
          const tag = k?.faction === 'player' ? '★ ' : k?.faction === 'bot' ? 'RIVAL ' : '';
          return (
            <Html key={city.id} position={[city.x, y, city.z]} center zIndexRange={[5, 0]}>
              <div
                className="pointer-events-none select-none px-2 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap shadow-lg border"
                style={{
                  backgroundColor: 'rgba(8, 12, 24, 0.92)',
                  borderColor: badgeCol,
                  color: '#f8fafc',
                }}>
                <span style={{color: badgeCol}}>■ </span>
                {tag}
                {city.name} {city.population}/{city.housingCap}
                {city.siege?.blockaded ? <span className="text-amber-300"> · Occupation {city.siege.progress}%</span> :
                  city.siege?.attackers ? <span className="text-rose-300"> · Contested</span> : atWar ? ' ⚔' : ''}
              </div>
            </Html>
          );
        })}

      {world.ships.map((ship) => <RiverTrader key={ship.id} ship={ship} assets={trader} />)}

      {world.floods.length > 0 && <FloodWater world={world} />}
      {world.tornadoes.map((tor) => (
        <group
          key={tor.id}
          ref={(el) => {
            tornadoGroupRefs.current[tor.id] = el;
          }}
          scale={tor.scale}>
          <WeatherParticles kind={2} time={weatherTime.current} />
        </group>
      ))}

      {world.weatherZones.map((wz) => (
        <group
          key={wz.id}
          ref={(el) => {
            weatherGroupRefs.current[wz.id] = el;
          }}
          position={[wz.x, 6.5, wz.z]}>
          <WeatherParticles kind={wz.isSnow ? 1 : 0} time={weatherTime.current} />
        </group>
      ))}

      {Array.from({length: POOL_METEORS}).map((_, idx) => (
        <group
          key={`m-${idx}`}
          ref={(el) => {
            meteorPoolRefs.current[idx] = el;
          }}
          visible={false}>
          <mesh>
            <dodecahedronGeometry args={[1.25, 1]} />
            <meshStandardMaterial color="#292524" emissive="#ea580c" emissiveIntensity={1.25} roughness={0.8} />
          </mesh>
          <mesh scale={1.5}>
            <sphereGeometry args={[1.0, 12, 12]} />
            <meshBasicMaterial color="#fb923c" transparent opacity={0.35} />
          </mesh>
        </group>
      ))}

      {Array.from({length: POOL_LIGHTNINGS}).map((_, idx) => (
        <group
          key={`l-${idx}`}
          ref={(el) => {
            lightPoolRefs.current[idx] = el;
          }}
          visible={false}>
          <lineSegments>
            <bufferGeometry>
              <bufferAttribute attach="attributes-position" args={[BOLT_POINTS, 3]} />
            </bufferGeometry>
            <lineBasicMaterial color="#dceeff" transparent opacity={0.8} />
          </lineSegments>
        </group>
      ))}

      {Array.from({length: POOL_EXPLOSIONS}).map((_, idx) => (
        <group
          key={`e-${idx}`}
          ref={(el) => {
            expPoolRefs.current[idx] = el;
          }}
          visible={false}>
          <WeatherParticles kind={3} time={weatherTime.current} />
        </group>
      ))}
    </group>
  );
}
