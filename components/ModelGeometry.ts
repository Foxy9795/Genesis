import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import humanFigure from './assets/HumanFigure.json';

export function makeHumanFigure(detail: keyof typeof humanFigure) {
  const createPart = ({positions, normals, colors, triangles}: typeof humanFigure.near.coat) => {
    const geometry = new THREE.BufferGeometry();
    const albedo = new Float32Array(colors.length / 4 * 3);
    const dye = new Float32Array(colors.length / 4);
    for (let i = 0; i < dye.length; i++) {
      albedo.set(colors.slice(i * 4, i * 4 + 3), i * 3);
      dye[i] = colors[i * 4 + 3];
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(albedo, 3));
    geometry.setAttribute('aDye', new THREE.BufferAttribute(dye, 1));
    geometry.setIndex(triangles);
    return geometry;
  };
  const {coat, head, arm, leg, helmet, shield} = humanFigure[detail];
  return {coat: createPart(coat), head: createPart(head), arm: createPart(arm),
    leg: createPart(leg), helmet: createPart(helmet), shield: createPart(shield)};
}

export function makeHumanMaterial(roughness: number, metalness = 0) {
  const material = new THREE.MeshStandardMaterial({vertexColors: true, roughness, metalness});
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aDye;')
      .replace('#include <color_vertex>', `#include <color_vertex>
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb = color * mix(vec3(1.0), instanceColor, aDye);
        #endif`);
  };
  material.customProgramCacheKey = () => 'genesis-figure-dye';
  return material;
}

export function dragonWingGeometry(side: number): THREE.BufferGeometry {
  const profile = [
    [0, 0, 0], [0.84, 0.21, -0.60], [1.64, 0.38, -0.80], [3.00, 0.26, 0.02],
    [2.03, 0.17, 0.09], [2.2, 0.03, 1.05], [1.46, 0.08, 0.47], [1.29, -0.1, 1.22],
    [0.67, -0.09, 0.68], [0, -0.15, 0.92],
  ];
  const points = profile.map(([x, y, z]) => new THREE.Vector3(x * side, y, z));
  const web = new THREE.BufferGeometry().setFromPoints(points);
  web.setIndex([0, 1, 2, 0, 2, 6, 2, 3, 4, 2, 4, 5, 2, 5, 6, 0, 6, 8, 6, 7, 8, 0, 8, 9]);
  web.computeVertexNormals();
  const colors = new Float32Array(profile.length * 3);
  profile.forEach((_, i) => new THREE.Color(i === 2 || i === 4 || i === 6 ? '#aca190' : '#716253').toArray(colors, i * 3));
  web.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return web;
}

export function wheatGeometry(): THREE.BufferGeometry {
  const stems = [
    [-0.13, -0.06, 0.42, 0.16], [0.04, 0.12, 0.59, -0.12],
    [0.16, -0.08, 0.47, -0.18], [-0.02, -0.14, 0.52, 0.05],
  ];
  const wheat = stems.flatMap(([x, z, height, tilt]) => {
    const offset = x - Math.sin(tilt) * height * 0.49;
    const stalk = new THREE.CylinderGeometry(0.014, 0.012, height, 3)
      .translate(0, height / 2, 0).rotateZ(tilt).translate(x, -0.27, z);
    const head = new THREE.ConeGeometry(0.042, 0.18, 4).rotateZ(tilt)
      .translate(offset, height - 0.25, z);
    return [stalk, head];
  });
  const geometry = mergeGeometries(wheat);
  wheat.forEach((part) => part.dispose());
  return geometry;
}


function cutoutCards(cards: {center: THREE.Vector3; side: THREE.Vector3; rise: THREE.Vector3; flip: boolean}[],
  [u0, v0, u1, v1]: [number, number, number, number]): THREE.BufferGeometry {
  const positions: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];
  for (const {center, side, rise, flip} of cards) {
    const start = positions.length / 3;
    const bottom = center.clone().addScaledVector(rise, -0.5);
    const top = center.clone().addScaledVector(rise, 0.5);
    for (const point of [bottom.clone().sub(side), bottom.add(side), top.clone().add(side), top.sub(side)]) {
      positions.push(point.x, point.y, point.z);
    }
    uv.push(flip ? u1 : u0, v0, flip ? u0 : u1, v0, flip ? u0 : u1, v1, flip ? u1 : u0, v1);
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function grassTuftGeometry(): THREE.BufferGeometry {
  const cards = Array.from({length: 3}, (_, i) => {
    const angle = i * 2.39996;
    const width = 0.16 + i * 0.022;
    const height = 0.22 + i * 0.043;
    return {
      center: new THREE.Vector3(Math.cos(angle) * .06, height / 2, Math.sin(angle) * .06),
      side: new THREE.Vector3(-Math.sin(angle) * width, 0, Math.cos(angle) * width),
      rise: new THREE.Vector3(Math.cos(angle) * .052, height, Math.sin(angle) * .052),
      flip: i === 1,
    };
  });
  return cutoutCards(cards, [0.197, 0.101, 0.50, 0.252]);
}


export function grassBladesGeometry(): THREE.BufferGeometry {
  const blades: number[] = [];
  for (let i = 0; i < 8; i++) {
    const angle = i * 2.39996;
    const x = Math.cos(angle), z = Math.sin(angle);
    const start = 0.075 + (i % 3) * 0.028;
    const height = 0.13 + (i % 5) * 0.041;
    const width = 0.018 + (i % 2) * 0.005;
    blades.push(x * start + z * width, 0, z * start - x * width,
      x * start - z * width, 0, z * start + x * width,
      x * (start + 0.087), height, z * (start + 0.087));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(blades, 3));
  geometry.computeVertexNormals();
  return geometry;
}
