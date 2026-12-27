import * as THREE from 'three';

/**
 * Volta celeste: azzurro più intenso allo zenit che sfuma nella foschia dell'orizzonte (dello stesso
 * colore della nebbia, così i rilievi lontani si fondono nel cielo) e un alone attorno al sole.
 */
export class SkyDome {
  readonly mesh: THREE.Mesh;
  readonly horizon = new THREE.Color();
  readonly zenith = new THREE.Color();
  private readonly uniforms: Record<string, THREE.IUniform>;

  constructor(sunDir: THREE.Vector3) {
    this.uniforms = {
      uHorizon: { value: this.horizon },
      uZenith: { value: this.zenith },
      uSunDir: { value: sunDir.clone().normalize() },
      uGlow: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      vertexShader: `
varying vec3 vDir;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`,
      fragmentShader: `
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform vec3 uSunDir;
uniform float uGlow;
varying vec3 vDir;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(smoothstep(0.0, 1.0, h), 0.55));
  float s = max(dot(d, uSunDir), 0.0);
  col += vec3(1.0, 0.93, 0.78) * (pow(s, 6.0) * 0.16 + pow(s, 48.0) * 0.32) * uGlow;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
    this.mesh.name = 'sky';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }

  /** Segue la camera, sempre dietro a tutto. glow: 0 col sole coperto dalle nuvole. */
  update(camera: THREE.PerspectiveCamera, glow: number): void {
    this.mesh.position.copy(camera.position);
    this.mesh.scale.setScalar(camera.far * 0.9);
    this.uniforms.uGlow.value = glow;
  }
}
