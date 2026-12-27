import * as THREE from 'three';
import { EffectComposer, EffectPass, HueSaturationEffect, RenderPass, SMAAEffect, SMAAPreset, ToneMappingEffect, ToneMappingMode, VignetteEffect } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

/**
 * Resa finale dell'immagine: scena, occlusione ambientale (N8AO: ombre morbide dove gli oggetti si
 * toccano, sotto gli alberi, negli angoli delle case), antialiasing SMAA, mappatura dei toni e una
 * leggera vignettatura. Sui dispositivi modesti niente occlusione.
 */
export class Pipeline {
  private composer: EffectComposer;
  private ao: N8AOPostPass | null = null;

  constructor(
    private renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    lowEnd: boolean,
  ) {
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    this.composer.addPass(new RenderPass(scene, camera));
    if (!lowEnd) {
      const ao = new N8AOPostPass(scene, camera, 1, 1);
      const c = ao.configuration;
      c.aoRadius = 2.2;
      c.distanceFalloff = 1.2;
      c.intensity = 1.6;
      c.halfRes = true;
      c.color = new THREE.Color(0x101808);
      ao.setQualityMode('Low');
      this.ao = ao;
      this.composer.addPass(ao);
    }
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });
    const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.38 });
    // colori un po' meno saturi: verdi da prato vero, non da cartone animato
    const sat = new HueSaturationEffect({ saturation: -0.12 });
    this.composer.addPass(new EffectPass(camera, new SMAAEffect({ preset: lowEnd ? SMAAPreset.LOW : SMAAPreset.HIGH }), tone, sat, vignette));
  }

  setSize(w: number, h: number): void {
    this.composer.setSize(w, h, false);
  }

  /** L'occlusione ha senso solo a terra: dall'alto, durante la caduta, non si vede e costa. */
  setAo(on: boolean): void {
    if (this.ao) this.ao.enabled = on;
  }

  render(dt: number): void {
    this.composer.render(dt);
  }

  get gl(): THREE.WebGLRenderer {
    return this.renderer;
  }
}
