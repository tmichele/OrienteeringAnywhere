import { TouchControls } from './touch';

/**
 * Input unificato: joypad (Gamepad API, mappatura standard) più tastiera e mouse come riserva.
 *
 * Joypad: levetta sinistra = muoversi, levetta destra = guardarsi intorno,
 * A / grilletto destro = correre, B = saltare, X = arrampicarsi / entrare, Y o Back = mappa, LB (tenuto) = binocolo, RB = segnaposto, R3 = prima / terza persona, croce su/giù = zoom della mappa, Start = pausa, A = conferma nei menu.
 * Tastiera: WASD o frecce, Shift = correre, Spazio = saltare, E = arrampicarsi / entrare, M o Tab = mappa, B o tasto destro del mouse (tenuto) = binocolo, Q = segnaposto, V = prima / terza persona, + / - = zoom della mappa, mouse = guardare (clic per catturarlo), Esc/P = pausa.
 * Touch: pulsanti Cammina / Corri / Salta e levetta della visuale sullo schermo (vedi touch.ts).
 */
export interface InputState {
  /** Movimento: x = destra, y = avanti, in [-1, 1]. */
  moveX: number;
  moveY: number;
  /** Rotazione della visuale in radianti per questo fotogramma. */
  lookYaw: number;
  lookPitch: number;
  run: boolean;
  jump: boolean; // premuto in questo fotogramma: salto (scavalca fossi e ruscelli)
  confirm: boolean; // premuto in questo fotogramma
  padConfirm: boolean; // A del joypad premuto in questo fotogramma (per i pulsanti delle schermate)
  pause: boolean; // premuto in questo fotogramma
  map: boolean; // premuto in questo fotogramma: apre/chiude la mappa
  action: boolean; // premuto in questo fotogramma: arrampicarsi, entrare, scendere, uscire
  bino: boolean; // in questo fotogramma il binocolo va alzato o abbassato
  mark: boolean; // premuto in questo fotogramma: segnaposto (nel mondo o sulla mappa)
  view: boolean; // premuto in questo fotogramma: prima / terza persona
  /** Su/giù nelle schermate con pulsanti (frecce, croce del joypad): +1, -1 o 0. */
  nav: number;
  /** Zoom della mappa: +1, -1 o 0 (premuto in questo fotogramma). */
  zoom: number;
  /**
   * Levetta destra del joypad, o quella della visuale su touch (sposta la carta ingrandita con la mappa aperta;
   * su touch guida anche il paracadute e cambia piano e finestra negli edifici).
   */
  stickRX: number;
  stickRY: number;
  gamepadName: string | null;
}

const DEADZONE = 0.18;
const STICK_LOOK_SPEED = 2.4; // rad/s a levetta piena
const MOUSE_SENS = 0.0022; // rad per pixel

function deadzone(x: number, y: number): [number, number] {
  const m = Math.hypot(x, y);
  if (m < DEADZONE) return [0, 0];
  const k = Math.min(1, (m - DEADZONE) / (1 - DEADZONE)) / m;
  return [x * k, y * k];
}

export class Input {
  private keys = new Set<string>();
  private mouseDX = 0;
  private mouseDY = 0;
  private prevButtons: boolean[] = [];
  private keyPauseEdge = false;
  private keyConfirmEdge = false;
  private keyMapEdge = false;
  private keyActionEdge = false;
  private binoEdge = false;
  private markEdge = false;
  private viewEdge = false;
  private jumpEdge = false;
  private navEdge = 0;
  private zoomEdge = 0;
  readonly touch = new TouchControls();

  constructor(private readonly canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      // sui pulsanti e nei campi (menu, pausa, fine partita) Tab e frecce fanno il loro lavoro
      const inControl = document.activeElement instanceof HTMLElement && document.activeElement.matches('button, select, input, textarea, summary, a');
      if (e.code === 'Tab' && !inControl) e.preventDefault();
      if (e.repeat) return;
      if (e.code === 'ArrowUp') this.navEdge = 1;
      if (e.code === 'ArrowDown') this.navEdge = -1;
      if (inControl && e.code === 'Tab') return;
      this.keys.add(e.code);
      if (e.code === 'Escape' || e.code === 'KeyP') this.keyPauseEdge = true;
      // su un pulsante o un campo Invio/Spazio lo azionano da soli: niente conferma generica in più
      if ((e.code === 'Enter' || e.code === 'Space') && !inControl) this.keyConfirmEdge = true;
      if (e.code === 'Space') this.jumpEdge = true;
      if (e.code === 'KeyM' || e.code === 'Tab') this.keyMapEdge = true;
      if (e.code === 'KeyE' || e.code === 'KeyF') this.keyActionEdge = true;
      if (e.code === 'KeyB') this.binoEdge = true;
      if (e.code === 'KeyQ') this.markEdge = true;
      if (e.code === 'KeyV') this.viewEdge = true;
      if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.code === 'BracketRight') this.zoomEdge = 1;
      if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.code === 'Slash') this.zoomEdge = -1;
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    // tasto destro tenuto premuto = binocolo
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 2) this.binoEdge = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) this.binoEdge = true;
    });
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === this.canvas) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
      }
    });
  }

  requestPointerLock(): void {
    if (document.pointerLockElement !== this.canvas) this.canvas.requestPointerLock?.()?.catch?.(() => {});
  }

  releasePointerLock(): void {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  private gamepad(): Gamepad | null {
    const pads = navigator.getGamepads?.() ?? [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  read(dt: number): InputState {
    const k = this.keys;
    let mx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let my = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    let run = k.has('ShiftLeft') || k.has('ShiftRight');
    let yaw = -this.mouseDX * MOUSE_SENS;
    let pitch = -this.mouseDY * MOUSE_SENS;
    this.mouseDX = this.mouseDY = 0;
    let confirm = this.keyConfirmEdge;
    let pause = this.keyPauseEdge;
    let map = this.keyMapEdge;
    let action = this.keyActionEdge;
    let bino = this.binoEdge;
    let mark = this.markEdge;
    let view = this.viewEdge;
    let jump = this.jumpEdge;
    this.jumpEdge = false;
    let zoom = this.zoomEdge;
    let nav = this.navEdge;
    this.navEdge = 0;
    let padConfirm = false;
    let stickRX = 0;
    let stickRY = 0;
    this.keyConfirmEdge = this.keyPauseEdge = this.keyMapEdge = this.keyActionEdge = this.binoEdge = this.markEdge = this.viewEdge = false;
    this.zoomEdge = 0;

    const gp = this.gamepad();
    if (gp) {
      const [lx, ly] = deadzone(gp.axes[0] ?? 0, gp.axes[1] ?? 0);
      const [rx, ry] = deadzone(gp.axes[2] ?? 0, gp.axes[3] ?? 0);
      if (lx || ly) {
        mx = lx;
        my = -ly;
      }
      yaw -= rx * STICK_LOOK_SPEED * dt;
      pitch -= ry * STICK_LOOK_SPEED * 0.7 * dt;
      const pressed = (i: number) => !!gp.buttons[i]?.pressed;
      const edge = (i: number) => pressed(i) && !this.prevButtons[i];
      run ||= pressed(0) || (gp.buttons[7]?.value ?? 0) > 0.3 || pressed(10);
      confirm ||= edge(0);
      padConfirm = edge(0);
      pause ||= edge(9);
      map ||= edge(3) || edge(8);
      action ||= edge(2);
      jump ||= edge(1);
      // LB tenuto premuto: alza alla pressione, abbassa al rilascio
      const lb = pressed(4);
      if (lb !== !!this.prevButtons[4]) bino = !bino;
      mark ||= edge(5);
      view ||= edge(11); // pressione della levetta destra
      if (edge(12)) zoom = nav = 1;
      if (edge(13)) zoom = nav = -1;
      stickRX = rx;
      stickRY = ry;
      this.prevButtons = gp.buttons.map((b) => b.pressed);
    }

    const t = this.touch;
    if (t.move.x || t.move.y) {
      mx = t.move.x;
      my = -t.move.y;
    }
    yaw -= t.look.x * STICK_LOOK_SPEED * dt;
    pitch -= t.look.y * STICK_LOOK_SPEED * 0.7 * dt;
    run ||= t.run;
    pause ||= t.takePause();
    map ||= t.takeMap();
    action ||= t.takeAction();
    bino ||= t.takeBino();
    mark ||= t.takeMark();
    view ||= t.takeView();
    jump ||= t.takeJump();
    if (!gp && t.enabled) {
      stickRX = t.look.x;
      stickRY = t.look.y;
    }

    const m = Math.hypot(mx, my);
    if (m > 1) {
      mx /= m;
      my /= m;
    }
    return { moveX: mx, moveY: my, lookYaw: yaw, lookPitch: pitch, run, jump, confirm, padConfirm, pause, map, action, bino, mark, view, nav, zoom, stickRX, stickRY, gamepadName: gp?.id ?? null };
  }
}
