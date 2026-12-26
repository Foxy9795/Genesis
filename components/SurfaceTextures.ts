import {useLoader} from '@react-three/fiber';
import * as THREE from 'three';

export function useSurfaceTextures(files: readonly string[]): THREE.Texture[] {
  const textures = useLoader(THREE.TextureLoader, files.map((file) => `${import.meta.env.BASE_URL}materials/${file}.webp`));
  textures.forEach((texture, index) => {
    if (texture.wrapS === THREE.RepeatWrapping) return;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    texture.colorSpace = /-(color|cutout)$/.test(files[index]) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    texture.needsUpdate = true;
  });
  return textures;
}
