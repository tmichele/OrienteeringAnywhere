import './style.css';
import { loadWorldData, type WorldData } from './data/worlddata';
import { Game, type GameResult } from './game/game';
import { insideBBox, RADIUS_MAX, RADIUS_MIN, VENETO, type Area } from './geo';
import { Menu } from './ui/menu';
import { makeBoard } from './net/board';
import { raceArea, raceFromUrl, raceUrl, formatTime, type Race, type RaceInfo } from './net/race';
import { askName, BoardPanel, playerName, raceTitle, renderTimes, shareRace } from './ui/social';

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
    if (where === 'review' && current === 'result') newChallenge();
    else if (where === 'idle' && current === 'menu' && !overlayOpen()) {
      const a = menu.area();
      if (a) void play(a, sharedRace ?? undefined);
    }
  },
});

const overlayOpen = () => !$('name-dialog').classList.contains('hidden') || !$('board').classList.contains('hidden');

// ---------------------------------------------------------------- gare condivise e classifica
const board = makeBoard();
/** Gara arrivata da un link o scelta in classifica: si gioca con il suo seme e la sua partenza. */
let sharedRace: Race | null = (() => {
  const r = raceFromUrl(location.search);
  return r && insideBBox({ lat: r.lat, lon: r.lon }, VENETO) && r.r >= RADIUS_MIN && r.r <= RADIUS_MAX ? r : null;
})();
/** Gara in corso (o appena finita). */
let lastRace: RaceInfo | null = null;

const menu = new Menu(sharedRace ? raceArea(sharedRace) : initialArea(), (a) => void play(a, sharedRace ?? undefined));
menu.onEdit = () => {
  if (sharedRace) setShared(null);
};

function setShared(r: Race | null): void {
  sharedRace = r;
  menu.lockMode(r ? r.mode : null);
  const box = $('shared-race');
  box.classList.toggle('hidden', !r);
  if (!r) {
    const url = new URL(location.href);
    url.searchParams.delete('gara');
    url.searchParams.delete('modo');
    history.replaceState(null, '', url);
    return;
  }
  const info = $('shared-race-info');
  info.textContent = raceTitle({ ...r, place: '' });
  board
    .race(r)
    .then((row) => {
      if (sharedRace !== r) return;
      info.textContent = row
        ? `${raceTitle(row)} — record ${formatTime(row.best)} di ${row.bestName} (${row.plays} ${row.plays === 1 ? 'arrivo' : 'arrivi'})`
        : `${raceTitle({ ...r, place: '' })} — nessuno l'ha ancora finita`;
    })
    .catch(() => {});
}
$('shared-race-clear').addEventListener('click', () => setShared(null));

const boardPanel = new BoardPanel(board, (row) => {
  setShared(row);
  menu.setArea(raceArea(row));
  void play(raceArea(row), row);
});
$('open-board').addEventListener('click', () => boardPanel.open());

function showName(n: string): void {
  $('player-name').textContent = n;
}
$('rename').addEventListener('click', () => void askName(playerName()).then(showName));
{
  const n = playerName();
  if (n) showName(n);
  else void askName(null).then(showName);
}
if (sharedRace) setShared(sharedRace);

/** Avvia la sfida (quella condivisa se c'è) e ricorda la gara per la classifica. */
function startRace(race?: Race): void {
  if (!world) return;
  show('game');
  game.start(race ? { seed: race.seed, mode: race.mode } : undefined);
  const c = world.area.center;
  lastRace = { lat: c.lat, lon: c.lon, r: world.area.radius, seed: game.raceSpec.seed, mode: game.raceSpec.mode, place: world.place ?? '' };
}

async function play(area0: Area, race?: Race): Promise<void> {
  if (current === 'loading') return; // evita doppi avvii (clic + tasto)
  // centro arrotondato come nei link: chi apre la gara condivisa ricostruisce lo stesso identico mondo
  const area: Area = { center: { lat: +area0.center.lat.toFixed(5), lon: +area0.center.lon.toFixed(5) }, radius: area0.radius };
  localStorage.setItem('oa:lastArea', JSON.stringify(area));
  const url = new URL(location.href);
  url.searchParams.set('lat', area.center.lat.toFixed(5));
  url.searchParams.set('lon', area.center.lon.toFixed(5));
  url.searchParams.set('r', String(area.radius));
  if (race) {
    url.searchParams.set('gara', String(race.seed));
    url.searchParams.set('modo', race.mode);
  } else {
    url.searchParams.delete('gara');
    url.searchParams.delete('modo');
  }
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
    startRace(race);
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
  $('result-title').textContent = r.found ? 'Lanterna trovata!' : 'Ecco dov’era la lanterna';
  const ratio = r.straight > 0 ? r.distance / r.straight : 0;
  $('share-note').classList.add('hidden');
  void raceBoard(r);
  $('result-stats').innerHTML = `
    <dt>Partenza</dt><dd>${game.raceSpec.mode === 'risveglio' ? 'risveglio' : 'paracadute'}</dd>
    <dt>Tempo</dt><dd>${formatTime(r.time)}</dd>
    <dt>Percorso</dt><dd>${Math.round(r.distance)} m</dd>
    <dt>Linea d’aria</dt><dd>${Math.round(r.straight)} m</dd>
    ${r.found ? `<dt>Efficienza</dt><dd>${ratio > 0 ? Math.round((100 / ratio)) : 0}%</dd>` : ''}`;
  show('result');
}

$('loading-cancel').addEventListener('click', backToMenu);
$('resume').addEventListener('click', () => game.resume());
$('giveup').addEventListener('click', () => game.finish(false));
$('to-menu').addEventListener('click', backToMenu);
/** Nuova sfida nella stessa area: un'altra lanterna, non più la gara condivisa. */
function newChallenge(): void {
  if (sharedRace) setShared(null);
  startRace();
}
$('again').addEventListener('click', newChallenge);
$('retry').addEventListener('click', () => {
  if (lastRace) startRace(lastRace);
});
$('share').addEventListener('click', async () => {
  if (!lastRace) return;
  const note = $('share-note');
  const text = `Sfida di orienteering: ${raceTitle(lastRace)}.${lastFound ? ` Il mio tempo: ${formatTime(lastFound)}.` : ''} Riesci a fare meglio?`;
  const msg = await shareRace(raceUrl(lastRace, location.href), text);
  note.textContent = msg;
  note.classList.toggle('hidden', !msg);
});

/** Tempo dell'ultima lanterna trovata (per il messaggio di sfida). */
let lastFound = 0;

/** Classifica della gara appena finita: registra il tempo (se la lanterna è stata trovata) e la mostra. */
async function raceBoard(r: GameResult): Promise<void> {
  const race = lastRace;
  const box = $('race-board');
  const rank = $('race-rank');
  const top = $('race-top');
  lastFound = r.found ? r.time : 0;
  if (!race) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  top.innerHTML = '';
  const name = playerName();
  try {
    if (r.found && name && r.time >= 3) {
      rank.textContent = 'Registro il tempo…';
      const { rank: pos, total } = await board.submit(race, { name, time: r.time, distance: r.distance });
      rank.textContent = `${pos === 1 ? '🥇 Record della gara! ' : ''}Sei ${pos}° su ${total} ${total === 1 ? 'arrivo' : 'arrivi'}.${board.online ? '' : ' (classifica salvata solo su questo dispositivo)'}`;
    } else {
      rank.textContent = r.found ? 'Tempo non registrato.' : 'Senza lanterna il tempo non entra in classifica.';
    }
    if (lastRace !== race) return;
    renderTimes(top, await board.top(race, 10), r.found && name ? { name, time: Math.round(r.time * 10) / 10 } : undefined);
  } catch (e) {
    rank.textContent = e instanceof Error ? e.message : 'Classifica non raggiungibile.';
  }
}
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
