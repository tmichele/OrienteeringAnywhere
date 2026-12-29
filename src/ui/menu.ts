import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { insideBBox, VENETO, type Area, type LatLon } from '../geo';
import { graphicsQuality, startMode, type StartMode } from '../game/game';

/** Mappa di selezione: clic per scegliere il centro, cursore per il raggio. */
export class Menu {
  private map: L.Map;
  private circle: L.Circle | null = null;
  private dot: L.CircleMarker | null = null;
  private radiusInput = document.getElementById('radius') as HTMLInputElement;
  private radiusLabel = document.getElementById('radius-label')!;
  private info = document.getElementById('pick-info')!;
  private startBtn = document.getElementById('start') as HTMLButtonElement;
  center: LatLon | null = null;
  /** Chiamata quando chi gioca cambia centro o raggio (la gara condivisa non vale più). */
  onEdit: (() => void) | null = null;

  constructor(initial: Area | null, onStart: (a: Area) => void) {
    const bounds = L.latLngBounds([VENETO.south, VENETO.west], [VENETO.north, VENETO.east]);
    this.map = L.map('map', {
      maxBounds: bounds.pad(0.15),
      minZoom: 8,
      maxZoom: 17,
    });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(this.map);
    L.rectangle(bounds, { color: '#f26a1b', weight: 1, fill: false, dashArray: '6 6', interactive: false }).addTo(this.map);

    if (initial) {
      this.radiusInput.value = String(initial.radius);
      this.map.setView([initial.center.lat, initial.center.lon], 14);
      this.setCenter(initial.center);
    } else {
      this.map.fitBounds(bounds);
    }

    this.map.on('click', (e: L.LeafletMouseEvent) => {
      this.setCenter({ lat: e.latlng.lat, lon: e.latlng.lng });
      this.onEdit?.();
    });
    this.radiusInput.addEventListener('input', () => {
      this.refresh();
      this.onEdit?.();
    });
    const mode = document.getElementById('start-mode') as HTMLSelectElement;
    mode.value = startMode();
    const modeInfo = document.getElementById('start-mode-info')!;
    const describeMode = (this.describeMode = () => {
      modeInfo.innerHTML =
        mode.value === 'risveglio'
          ? 'Apri gli occhi già a terra, in un punto a caso: la lanterna è segnata sulla carta, ma dove sei devi capirlo da te.'
          : 'Durante la caduta vedi <strong>dall’alto</strong> tutta l’area e la lanterna: memorizzale, a terra non potrai più.';
    });
    describeMode();
    mode.addEventListener('change', () => {
      localStorage.setItem('oa-start', mode.value);
      describeMode();
    });
    // qualità grafica: si applica ricaricando la pagina (mantenendo l'area scelta)
    const quality = document.getElementById('quality') as HTMLSelectElement;
    quality.value = graphicsQuality();
    quality.addEventListener('change', () => {
      localStorage.setItem('oa-quality', quality.value);
      const url = new URL(location.href);
      if (this.center) {
        url.searchParams.set('lat', this.center.lat.toFixed(5));
        url.searchParams.set('lon', this.center.lon.toFixed(5));
        url.searchParams.set('r', String(this.radius));
      }
      location.href = url.toString();
    });
    this.startBtn.addEventListener('click', () => {
      const a = this.area();
      if (a) onStart(a);
    });
    this.refresh();
  }

  get radius(): number {
    return Number(this.radiusInput.value);
  }

  area(): Area | null {
    return this.center ? { center: this.center, radius: this.radius } : null;
  }

  private setCenter(p: LatLon): void {
    if (!insideBBox(p, VENETO)) {
      this.info.textContent = 'Per ora si gioca solo in Veneto: scegli un punto dentro il riquadro arancione.';
      return;
    }
    this.center = p;
    this.refresh();
  }

  private refresh(): void {
    const r = this.radius;
    this.radiusLabel.textContent = r >= 1000 ? `${(r / 1000).toFixed(1)} km` : `${r} m`;
    this.startBtn.disabled = !this.center;
    if (!this.center) {
      this.info.textContent = 'Clicca sulla mappa per scegliere il centro dell’area.';
      return;
    }
    const ll: L.LatLngExpression = [this.center.lat, this.center.lon];
    if (!this.circle) {
      this.circle = L.circle(ll, { radius: r, color: '#f26a1b', weight: 2, fillOpacity: 0.12 }).addTo(this.map);
      this.dot = L.circleMarker(ll, { radius: 4, color: '#f26a1b', fillOpacity: 1 }).addTo(this.map);
    } else {
      this.circle.setLatLng(ll).setRadius(r);
      this.dot!.setLatLng(ll);
    }
    this.info.textContent = `Centro: ${this.center.lat.toFixed(5)}, ${this.center.lon.toFixed(5)}`;
  }

  private describeMode: () => void = () => {};

  /** Con una gara condivisa la partenza è quella della gara (e non si cambia); null: quella scelta. */
  lockMode(mode: StartMode | null): void {
    const sel = document.getElementById('start-mode') as HTMLSelectElement;
    sel.value = mode ?? startMode();
    sel.disabled = mode !== null;
    this.describeMode();
  }

  /** Mostra un'area (per esempio quella di una gara scelta in classifica). */
  setArea(a: Area): void {
    this.radiusInput.value = String(a.radius);
    this.map.setView([a.center.lat, a.center.lon], 14);
    this.setCenter(a.center);
  }

  invalidate(): void {
    this.map.invalidateSize();
  }
}
