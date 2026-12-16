/**
 * Prima intersezione di un raggio con il terreno (marcia a passi crescenti, poi bisezione).
 * Restituisce la distanza lungo il raggio, o null se non tocca il suolo entro max.
 */
export function rayTerrain(
  heightAt: (x: number, z: number) => number,
  o: [number, number, number],
  d: [number, number, number],
  max: number,
): number | null {
  const above = (t: number) => o[1] + d[1] * t - heightAt(o[0] + d[0] * t, o[2] + d[2] * t);
  let prev = 0;
  if (above(0) < 0) return 0;
  let t = 0.5;
  while (t <= max) {
    if (above(t) < 0) {
      let a = prev;
      let b = t;
      for (let i = 0; i < 20; i++) {
        const m = (a + b) / 2;
        if (above(m) < 0) b = m;
        else a = m;
      }
      return b;
    }
    prev = t;
    t += Math.max(0.5, t * 0.01);
  }
  return null;
}

/**
 * Quanto un raggio (o, d) manca un oggetto verticale in (x, z), largo r, da y0 a y1.
 * Tolleranza angolare minima (si riconosce anche un campanile lontano) ridotta col binocolo (zoom < 1).
 * Restituisce [errore, distanza orizzontale] o null se il raggio non lo prende.
 */
export function axisAim(
  o: [number, number, number],
  d: [number, number, number],
  x: number,
  z: number,
  y0: number,
  y1: number,
  r: number,
  zoom = 1,
): [number, number] | null {
  const hx = x - o[0];
  const hz = z - o[2];
  const hd = d[0] * d[0] + d[2] * d[2];
  if (hd < 1e-9) return null;
  const t = (hx * d[0] + hz * d[2]) / hd;
  if (t <= 0) return null;
  const side = Math.hypot(o[0] + d[0] * t - x, o[2] + d[2] * t - z);
  const py = o[1] + d[1] * t;
  const dist = Math.hypot(hx, hz);
  const tol = Math.max(r + 0.3, dist * 0.012 * zoom);
  const vErr = py < y0 ? y0 - py : py > y1 ? py - y1 : 0;
  const err = Math.max(0, side - r) + vErr;
  return err < tol ? [err / tol, dist] : null;
}
