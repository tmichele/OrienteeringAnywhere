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
