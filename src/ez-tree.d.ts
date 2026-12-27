// Tipi minimi per i sorgenti di ez-tree (generatore procedurale di alberi, licenza MIT).
declare module 'ez-tree-src/tree' {
  import type * as THREE from 'three';
  export class Tree extends THREE.Group {
    options: Record<string, any>;
    branchesMesh: THREE.Mesh;
    leavesMesh: THREE.Mesh;
    loadFromJson(json: Record<string, any>): void;
    generate(): void;
  }
}
declare module 'ez-tree-src/presets/index' {
  export const TreePreset: Record<string, Record<string, any>>;
  export function loadPreset(name: string): Record<string, any>;
}

// N8AO (occlusione ambientale in spazio schermo, licenza CC0): tipi minimi.
declare module 'n8ao' {
  import type * as THREE from 'three';
  import type { Pass } from 'postprocessing';
  export class N8AOPostPass extends Pass {
    constructor(scene: THREE.Scene, camera: THREE.Camera, width?: number, height?: number);
    configuration: Record<string, any>;
    setQualityMode(mode: 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra'): void;
    setSize(width: number, height: number): void;
  }
}
