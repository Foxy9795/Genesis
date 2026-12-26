import {useEffect, useMemo} from 'react';
import * as THREE from 'three';
import meshes from './assets/Architecture.json';
import {useSurfaceTextures} from './SurfaceTextures';

type BuildingModel = keyof typeof meshes.near;
const NAMES: BuildingModel[] = ['cottage', 'barn', 'tower'];
const SURFACES = [
  'fieldstone-color', 'fieldstone-normal', 'fieldstone-rough',
  'oak-color', 'oak-normal', 'oak-rough',
  'lime-color', 'lime-normal', 'lime-rough',
  'tiles-color', 'tiles-normal', 'cliff-color', 'cliff-normal',
] as const;

export function buildSurfaceGeometry(packet: typeof meshes.near.cottage) {
  const geometry = new THREE.BufferGeometry();
  const count = packet.shade.length;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colors.fill(packet.shade[i], i * 3, i * 3 + 3);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(packet.positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(packet.normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(packet.uv, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const indices: number[] = [];
  packet.triangles.forEach(({indices: indicesForMaterial}, material) => {
    if (!indicesForMaterial.length) return;
    geometry.addGroup(indices.length, indicesForMaterial.length, material);
    indices.push(...indicesForMaterial);
  });
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

export function useArchitecture() {
  const maps = useSurfaceTextures(SURFACES);
  const [stone, stoneNormal, stoneRoughness, wood, woodNormal, woodRoughness, lime, limeNormal, limeRoughness,
    tile, tileNormal, cliff, cliffNormal] = maps;
  const geometry = useMemo(() => ({
    cottage: [buildSurfaceGeometry(meshes.near.cottage), buildSurfaceGeometry(meshes.far.cottage)],
    barn: [buildSurfaceGeometry(meshes.near.barn), buildSurfaceGeometry(meshes.far.barn)],
    tower: [buildSurfaceGeometry(meshes.near.tower), buildSurfaceGeometry(meshes.far.tower)],
  }), []);
  const materials = useMemo(() => {
    const surface = (params: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({
      vertexColors: true, ...params,
    });
    return [
      surface({map: stone, normalMap: stoneNormal, roughnessMap: stoneRoughness,
        normalScale: new THREE.Vector2(.55, .55), color: '#ece1d1', roughness: .91}),
      surface({map: wood, normalMap: woodNormal, roughnessMap: woodRoughness,
        normalScale: new THREE.Vector2(.50, .50), color: '#9d8268', roughness: .96}),
      surface({map: lime, normalMap: limeNormal, roughnessMap: limeRoughness,
        normalScale: new THREE.Vector2(.49, .49), color: '#e9d9b8', roughness: 1}),
      surface({map: tile, normalMap: tileNormal, normalScale: new THREE.Vector2(.57, .57),
        color: '#a2abc1', roughness: .89}),
      surface({color: '#263336', roughness: .26, metalness: .10, envMapIntensity: .62}),
      surface({color: '#524737', roughness: .73, metalness: .57}),
      surface({map: cliff, normalMap: cliffNormal, normalScale: new THREE.Vector2(.42, .42),
        color: '#a19b8a', roughness: .97}),
    ];
  }, [stone, stoneNormal, stoneRoughness, wood, woodNormal, woodRoughness, lime, limeNormal, limeRoughness,
    tile, tileNormal, cliff, cliffNormal]);
  useEffect(() => () => {
    for (const name of NAMES) geometry[name].forEach((mesh) => mesh.dispose());
  }, [geometry]);
  const distantMaterials = useMemo(() => materials.map((material) => {
    const distant = material.clone();
    distant.normalMap = distant.roughnessMap = null;
    return distant;
  }), [materials]);
  useEffect(() => () => {
    [...materials, ...distantMaterials].forEach((material) => material.dispose());
  }, [materials, distantMaterials]);
  return {geometry, materials, distantMaterials};
}

export function Architecture({model, assets, castShadow}: {
  model: BuildingModel;
  castShadow: boolean;
  assets: ReturnType<typeof useArchitecture>;
}) {
  const modelGeometry = assets.geometry[model];
  const lod = useMemo(() => {
    const building = new THREE.LOD();
    const detailed = new THREE.Mesh(modelGeometry[0], assets.materials);
    const distance = new THREE.Mesh(modelGeometry[1], assets.distantMaterials);
    for (const mesh of [detailed, distance]) {
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
    }
    building.addLevel(detailed, 0);
    building.addLevel(distance, model === 'tower' ? 80 : 62, .12);
    building.rotation.y = Math.PI;
    return building;
  }, [model, modelGeometry, assets.materials, assets.distantMaterials, castShadow]);
  return <primitive object={lod} />;
}
