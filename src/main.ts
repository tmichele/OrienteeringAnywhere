import './style.css';
import { loadWorldData, type WorldData } from './data/worlddata';
import { Game, startMode, type GameResult } from './game/game';
import { insideBBox, RADIUS_MAX, RADIUS_MIN, VENETO, type Area } from './geo';
import { Menu } from './ui/menu';

const $ = (id: string) => document.getElementById(id)!;
const screens = ['menu', 'loading', 'pause', 'result'] as const;
type Screen = (typeof screens)[number] | 'game';

let current: Screen = 'menu';
function show(s: Screen): void {
  current = s;
  for (const id of screens) $(id).classList.toggle('hidden', id !== s);
  // pausa e fine partita: il fuoco sul pulsante principale (Invio, A del joypad, croce per gli altri)
  if (s === 'pause' || s === 'result') $(s).querySelector<HTMLButtonElement>('button.primary')?.focus({ preventScroll: true });
  else if (document.activeElement instanceof HTMLButtonElement && document.activeElement.closest('.screen')) document.activeElement.blur();
}

/** Area iniziale: dai parametri dell'URL (?lat=…&lon=…&r=…), altrimenti l'ultima giocata. */
function initialArea(): Area | null {
  const q = new URLSearchParams(location.search);
  const lat = parseFloat(q.get('lat') ?? '');
  const lon = parseFloat(q.get('lon') ?? '');
  const r = parseFloat(q.get('r') ?? '');
  const radius = isFinite(r) ? Math.min(RADIUS_MAX, Math.max(RADIUS_MIN, Math.round(r / 100) * 100)) : 800;
  if (isFinite(lat) && isFinite(lon) && insideBBox({ lat, lon }, VENETO)) return { center: { lat, lon }, radius };
  try {
    const saved = JSON.parse(localStorage.getItem('oa:lastArea') ?? 'null') as Area | null;
    if (saved && insideBBox(saved.center, VENETO)) return saved;
  } catch {
    /* ignora */
  }
  return null;
}

let world: WorldData | null = null;
let abort: AbortController | null = null;

const game = new Game($('view') as HTMLCanvasElement, {
  onPause: () => show('pause'),
  onResume: () => show('game'),
  onFinish: (r) => showResult(r),
  onConfirm: (where) => {
    if (where === 'review' && current === 'result') {
      show('game');
      game.start();
    }
    else if (where === 'idle' && current === 'menu') {
      const a = menu.area();
      if (a) void play(a);
    }
  },
});

const menu = new Menu(initialArea(), (a) => void play(a));

async function play(area: Area): Promise<void> {
  if (current === 'loading') return; // evita doppi avvii (clic + tasto)
  localStorage.setItem('oa:lastArea', JSON.stringify(area));
  const url = new URL(location.href);
  url.searchParams.set('lat', area.center.lat.toFixed(5));
  url.searchParams.set('lon', area.center.lon.toFixed(5));
  url.searchParams.set('r', String(area.radius));
  history.replaceState(null, '', url);

  show('loading');
  const status = $('loading-status');
  const actions = $('loading-actions');
  actions.classList.add('hidden');
  abort = new AbortController();
  try {
    const data = await loadWorldData(
      area,
      {
        status: (m) => (status.textContent = m),
        osmFailed: (err) =>
          new Promise<boolean>((resolve) => {
            status.textContent += `\n\n${err.message}\nSenza OpenStreetMap il suolo sarà un prato generico, senza boschi, acque, strade ed edifici.`;
            actions.classList.remove('hidden');
            $('osm-retry').onclick = () => {
              actions.classList.add('hidden');
              resolve(false);
            };
            $('osm-skip').onclick = () => {
              actions.classList.add('hidden');
              resolve(true);
            };
          }),
      },
      abort.signal,
    );
    status.textContent = 'Costruisco il mondo 3D…';
    await new Promise((r) => setTimeout(r, 30)); // lascia aggiornare il testo
    world = data;
    game.setWorld(data);
    show('game');
    game.start();
  } catch (e) {
    if (abort.signal.aborted) return;
    console.error(e);
    status.textContent = `Errore durante il caricamento:\n${e instanceof Error ? e.message : String(e)}`;
  }
}

function backToMenu(): void {
  abort?.abort();
  game.stop();
  show('menu');
  menu.invalidate();
}

function showResult(r: GameResult): void {
  const mm = Math.floor(r.time / 60);
  const ss = Math.floor(r.time % 60);
  $('result-title').textContent = r.found ? 'Lanterna trovata!' : 'Ecco dov’era la lanterna';
  const ratio = r.straight > 0 ? r.distance / r.straight : 0;
  $('result-stats').innerHTML = `
    <dt>Partenza</dt><dd>${startMode() === 'risveglio' ? 'risveglio' : 'paracadute'}</dd>
    <dt>Tempo</dt><dd>${mm}:${String(ss).padStart(2, '0')}</dd>
    <dt>Percorso</dt><dd>${Math.round(r.distance)} m</dd>
    <dt>Linea d’aria</dt><dd>${Math.round(r.straight)} m</dd>
    ${r.found ? `<dt>Efficienza</dt><dd>${ratio > 0 ? Math.round((100 / ratio)) : 0}%</dd>` : ''}`;
  show('result');
}

$('loading-cancel').addEventListener('click', backToMenu);
$('resume').addEventListener('click', () => game.resume());
$('giveup').addEventListener('click', () => game.finish(false));
$('to-menu').addEventListener('click', backToMenu);
$('again').addEventListener('click', () => {
  if (!world) return;
  show('game');
  game.start();
});
$('new-area').addEventListener('click', backToMenu);

// stato del joypad nel menu
const padStatus = $('pad-status');
const updatePad = () => {
  const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p && p.connected);
  padStatus.textContent = pad
    ? `🎮 Joypad collegato: ${pad.id.replace(/\(.*\)/, '').trim()}. Premi A per partire.`
    : 'Nessun joypad rilevato: collegalo e premi un tasto (oppure usa tastiera e mouse).';
};
window.addEventListener('gamepadconnected', updatePad);
window.addEventListener('gamepaddisconnected', updatePad);
updatePad();

show('menu');
