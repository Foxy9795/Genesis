import React, {useMemo} from 'react';
import * as THREE from 'three';

export function StarfieldBackdrop({count = 2400}: {count?: number}) {
  const {positions, colors} = useMemo(() => {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    let s = 918273;
    const rand = () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const spectralColors = [
      new THREE.Color('#cad8ff'),
      new THREE.Color('#eef2ff'),
      new THREE.Color('#fff4d8'),
      new THREE.Color('#ffd2a1'),
    ];

    for (let i = 0; i < count; i++) {
      const u = rand();
      const v = rand();
      const theta = 2 * Math.PI * u;
      const phi =
        i < count * 0.42
          ? Math.PI / 2 + (rand() - 0.5) * 0.28
          : Math.acos(2 * v - 1);
      const dist = 280 + rand() * 140;
      pos[i * 3] = dist * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = dist * Math.cos(phi);
      pos[i * 3 + 2] = dist * Math.sin(phi) * Math.sin(theta);

      const c = spectralColors[Math.floor(rand() * spectralColors.length)];
      const lum = 0.4 + rand() * 0.6;
      col[i * 3] = c.r * lum;
      col[i * 3 + 1] = c.g * lum;
      col[i * 3 + 2] = c.b * lum;
    }
    return {positions: pos, colors: col};
  }, [count]);

  return (
    <points frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-color" args={[colors, 3]} />
      </bufferGeometry>
      <pointsMaterial size={1.2} vertexColors sizeAttenuation transparent opacity={0.95} />
    </points>
  );
}
