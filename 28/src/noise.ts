import * as THREE from 'three';

// A picture of noise, 64 cubed, tiled, for the shaders: one look-up where a hash of eight sines was. (A frame on this
// page is mostly noise: the comb, the grain of the shell, the glints.)
export const NOISE_SIZE = 64;
let texture: THREE.Data3DTexture | undefined;

export function noiseTexture() {
  if (texture) return texture;
  const data = new Uint8Array(NOISE_SIZE ** 3);
  let seed = 7;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  texture = new THREE.Data3DTexture(data, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
  texture.format = THREE.RedFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}
