import {useFrame} from '@react-three/fiber';
import {useEffect, useMemo, useRef} from 'react';
import * as THREE from 'three';
import type {Ship} from '../types';
import {buildSurfaceGeometry} from './Architecture';
import models from './assets/RiverTrader.json';
import {useSurfaceTextures} from './SurfaceTextures';

const WOOD = ['oak-color', 'oak-normal'] as const;

// Wake lies on the surface while the hull moves independently beneath it.
const WAKE_VERTEX = `
  varying vec2 vWake;
  void main() {
    vWake = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const WAKE_FRAGMENT = `
  uniform float uTime;
  uniform float uStrength;
  varying vec2 vWake;
  void main() {
    float aft = vWake.y;
    float across = abs(2.0 * vWake.x - 1.0);
    float arm = abs(across - 0.14 - aft * 0.69);
    float crest = 1.0 - smoothstep(0.015, 0.09 + 0.04 * aft, arm);
    float trailing = (1.0 - smoothstep(0.045, 0.30, across)) * (1.0 - smoothstep(0.13, 0.76, aft));
    float waves = 0.42 + 0.58 * smoothstep(-0.15, 0.68, sin(aft * 34.0 + across * 11.0 - uTime * 5.0));
    float feather = smoothstep(0.0, 0.09, aft) * (1.0 - smoothstep(0.45, 1.0, aft));
    gl_FragColor = vec4(vec3(0.43, 0.58, 0.57), uStrength * feather * waves * (0.43 * crest + 0.28 * trailing));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function useRiverTrader() {
  const [oak, grain] = useSurfaceTextures(WOOD);
  const geometry = useMemo(() => [buildSurfaceGeometry(models.near), buildSurfaceGeometry(models.far)], []);
  const materials = useMemo(() => {
    const finish = (color: string, params: THREE.MeshStandardMaterialParameters = {}) =>
      new THREE.MeshStandardMaterial({color, vertexColors: true, roughness: .89, ...params});
    return [
      finish('#65432a', {map: oak, normalMap: grain, normalScale: new THREE.Vector2(.34, .34), roughness: .68}),
      finish('#b48d5f', {map: oak, normalMap: grain, normalScale: new THREE.Vector2(.41, .41)}),
      finish('#d9c6a1'),
      finish('#92674b'),
      finish('#33271e'),
      finish('#584e40', {roughness: .67, metalness: .36}),
      finish('#897653'),
    ];
  }, [oak, grain]);
  useEffect(() => () => geometry.forEach((item) => item.dispose()), [geometry]);
  useEffect(() => () => materials.forEach((item) => item.dispose()), [materials]);
  return {geometry, materials};
}

export function RiverTrader({ship, assets}: {ship: Ship; assets: ReturnType<typeof useRiverTrader>}) {
  const pivot = useRef<THREE.Group>(null);
  const last = useRef({x: ship.x, z: ship.z, speed: 0});
  const art = useMemo(() => {
    const lod = new THREE.LOD();
    const dye = assets.materials[3].clone();
    dye.color.set(ship.color).lerp(new THREE.Color('#806044'), .34);
    const materials = assets.materials.slice();
    materials[3] = dye;
    assets.geometry.forEach((geometry, level) => {
      const mesh = new THREE.Mesh(geometry, materials);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      lod.addLevel(mesh, level === 0 ? 0 : 68, .1);
    });
    lod.scale.setScalar(.92);
    return {lod, dye};
  }, [assets.geometry, assets.materials, ship.color]);
  useEffect(() => () => art.dye.dispose(), [art]);

  const wake = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: WAKE_VERTEX,
    fragmentShader: WAKE_FRAGMENT,
    uniforms: {uTime: {value: 0}, uStrength: {value: 0}},
    transparent: true,
    depthWrite: false,
  }), []);
  useEffect(() => () => wake.dispose(), [wake]);

  useFrame(({clock}, dt) => {
    if (!pivot.current) return;
    const previous = last.current;
    const speed = Math.hypot(ship.x - previous.x, ship.z - previous.z) / Math.max(.001, dt);
    previous.speed = THREE.MathUtils.damp(previous.speed, Math.min(speed, 8), 5, dt);
    previous.x = ship.x;
    previous.z = ship.z;
    const time = clock.elapsedTime;
    const phase = (ship.x + ship.z) * .12 + time * 1.65;
    pivot.current.position.set(ship.x, 0, ship.z);
    pivot.current.rotation.y = ship.heading;
    art.lod.position.y = Math.sin(phase) * .043;
    art.lod.rotation.set(Math.cos(phase * .85) * .016, 0, Math.sin(phase + .7) * .052);
    wake.uniforms.uTime.value = time;
    wake.uniforms.uStrength.value = Math.min(.84, previous.speed * .20);
  });

  return (
    <group ref={pivot} position={[ship.x, 0, ship.z]} rotation={[0, ship.heading, 0]}>
      <primitive object={art.lod} />
      <mesh material={wake} position={[0, .016, -4.15]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
        <planeGeometry args={[4.6, 6.5]} />
      </mesh>
    </group>
  );
}


