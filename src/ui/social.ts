import type { Board, Entry, RaceRow } from '../net/board';
import { cleanName, formatTime, type Race } from '../net/race';

/** Nome del giocatore, gare condivise e classifiche (pannelli dell'interfaccia). */

const $ = (id: string) => document.getElementById(id)!;
const NAME_KEY = 'oa:name';

export function playerName(): string | null {
  return cleanName(localStorage.getItem(NAME_KEY) ?? '');
}

/** Chiede il nome (alla prima visita, o per cambiarlo). */
export function askName(current: string | null): Promise<string> {
  const dlg = $('name-dialog');
  const form = $('name-form') as HTMLFormElement;
  const input = $('name-input') as HTMLInputElement;
  const error = $('name-error');
  input.value = current ?? '';
  error.textContent = '';
  dlg.classList.remove('hidden');
  setTimeout(() => input.focus(), 0);
  return new Promise((resolve) => {
    form.onsubmit = (e) => {
      e.preventDefault();
      const n = cleanName(input.value);
      if (!n) {
        error.textContent = 'Da 2 a 20 caratteri, per favore.';
        input.focus();
        return;
      }
      localStorage.setItem(NAME_KEY, n);
      dlg.classList.add('hidden');
      resolve(n);
    };
  });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const radiusText = (r: number) => (r >= 1000 ? `${(r / 1000).toFixed(1)} km` : `${r} m`);
export const modeText = (m: Race['mode']) => (m === 'risveglio' ? 'risveglio' : 'paracadute');

/** Descrizione breve di una gara: luogo, raggio, partenza. */
export function raceTitle(r: { place: string; r: number; mode: Race['mode']; lat: number; lon: number }): string {
  const where = r.place || `${r.lat.toFixed(3)}, ${r.lon.toFixed(3)}`;
  return `${where} · raggio ${radiusText(r.r)} · ${modeText(r.mode)}`;
}

/** Elenco dei tempi; `me` evidenzia il proprio. */
export function renderTimes(ol: HTMLElement, list: Entry[], me?: { name: string; time: number }): void {
  let marked = false;
  ol.innerHTML = list.length
    ? list
        .map((e) => {
          const mine = !marked && me && e.name === me.name && Math.abs(e.time - me.time) < 0.06;
          if (mine) marked = true;
          return `<li${mine ? ' class="me"' : ''}>${esc(e.name)}<span class="t">${formatTime(e.time)}</span></li>`;
        })
        .join('')
    : '<li class="muted">Ancora nessun tempo.</li>';
}

/** Pannello con l'elenco delle gare: più giocate o più recenti, coi tempi e il pulsante per giocarle. */
export class BoardPanel {
  private order: 'plays' | 'recent' = 'plays';

  constructor(
    private board: Board,
    private onPlay: (r: RaceRow) => void,
  ) {
    $('board-close').addEventListener('click', () => this.close());
    $('board').addEventListener('click', (e) => {
      if (e.target === $('board')) this.close();
    });
    $('board-plays').addEventListener('click', () => this.show('plays'));
    $('board-recent').addEventListener('click', () => this.show('recent'));
  }

  get isOpen(): boolean {
    return !$('board').classList.contains('hidden');
  }

  open(): void {
    $('board').classList.remove('hidden');
    void this.show(this.order);
  }

  close(): void {
    $('board').classList.add('hidden');
  }

  private async show(order: 'plays' | 'recent'): Promise<void> {
    this.order = order;
    $('board-plays').classList.toggle('on', order === 'plays');
    $('board-recent').classList.toggle('on', order === 'recent');
    const list = $('board-list');
    const note = $('board-note');
    note.textContent = this.board.online ? 'Caricamento…' : 'Classifica salvata solo su questo dispositivo.';
    list.innerHTML = '';
    let rows: RaceRow[];
    try {
      rows = await this.board.races(order, 30);
    } catch (e) {
      note.textContent = e instanceof Error ? e.message : 'Classifica non raggiungibile.';
      return;
    }
    if (this.order !== order) return;
    if (this.board.online) note.textContent = rows.length ? '' : 'Nessuna gara finita finora: sii il primo!';
    else if (!rows.length) note.textContent += ' Nessuna gara finita finora.';
    for (const r of rows) {
      const li = document.createElement('li');
      li.innerHTML = `
        <div class="race-row">
          <div class="what">${esc(raceTitle(r))}
            <small>${r.plays} ${r.plays === 1 ? 'arrivo' : 'arrivi'} · record ${formatTime(r.best)} di ${esc(r.bestName)}</small>
          </div>
          <button class="times-btn">Tempi</button>
          <button class="primary play-btn">Gioca</button>
        </div>
        <ol class="times hidden"></ol>`;
      const ol = li.querySelector('ol')!;
      li.querySelector<HTMLButtonElement>('.times-btn')!.onclick = async () => {
        if (!ol.classList.toggle('hidden')) {
          ol.innerHTML = '<li class="muted">Caricamento…</li>';
          try {
            renderTimes(ol, await this.board.top(r, 20), { name: '', time: -1 });
          } catch (e) {
            ol.innerHTML = `<li class="muted">${esc(e instanceof Error ? e.message : 'Errore')}</li>`;
          }
        }
      };
      li.querySelector<HTMLButtonElement>('.play-btn')!.onclick = () => {
        this.close();
        this.onPlay(r);
      };
      list.appendChild(li);
    }
  }
}

/** Condivide l'indirizzo della gara (menu di condivisione del telefono, o copia negli appunti). */
export async function shareRace(url: string, text: string): Promise<string> {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ title: 'Orienteering Anywhere', text, url });
      return '';
    } catch {
      /* annullato: si prova a copiare */
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'Link copiato: incollalo a chi vuoi sfidare.';
  } catch {
    return `Copia questo link: ${url}`;
  }
}
