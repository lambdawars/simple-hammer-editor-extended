import { PerspectiveCamera, Vector3, Raycaster, Vector2, Box3 } from 'three';
import { GAME_VIEW, clampGameDistance, gameCameraPosition, gameGroundAxes, gamePitch, gameYaw, zoomGameDistance } from './gameView.ts';

/**
 * Editor camera for a Z-up world.
 * - Right mouse drag (or Shift + middle drag where a host pane doesn't pass right drags): look around; while it
 *   is held WASD flies, E/Space up, Q down (as in Unity, so the same letters pick the gizmo mode otherwise).
 *   Arrow keys fly at any time. Shift is faster.
 * - Middle mouse drag: pan. Alt + left drag: orbit around the point under the cursor.
 * - Wheel: dolly towards the cursor.
 */
export class CameraControls {
  readonly camera: PerspectiveCamera;
  private dom: HTMLElement;
  /** Where right-button looking starts: the canvas, or a viewport that also contains its overlays. */
  private root: HTMLElement;
  enabled = true;
  yaw = 0;
  pitch = -0.6;
  speed = 900;
  /** In-game RTS camera view: fixed pitch/yaw/lens, panning a ground target and zooming along the view ray. */
  game = false;
  readonly gameTarget = new Vector3();
  gameDist: number = GAME_VIEW.defaultDist;
  private keys = new Set<string>();
  private mode: 'none' | 'look' | 'pan' | 'orbit' = 'none';
  private last = new Vector2();
  private orbitPivot = new Vector3();
  private orbitDist = 0;
  /** Returns the world point under a screen position, used for dolly and orbit targets. */
  pick: (ndc: Vector2) => Vector3 | null = () => null;
  /** The page rectangle the camera draws into (a pane of the quad view, or the whole canvas). */
  rect: () => DOMRect = () => this.dom.getBoundingClientRect();
  onChange: () => void = () => {};

  constructor(camera: PerspectiveCamera, dom: HTMLElement, root: HTMLElement = dom) {
    this.camera = camera;
    this.dom = dom;
    this.root = root;
    camera.up.set(0, 0, 1);
    root.addEventListener('contextmenu', this.onContext);
    root.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.apply();
  }

  get isNavigating(): boolean {
    return this.mode !== 'none';
  }

  /** The right mouse button is held: the letter keys fly instead of acting as shortcuts. */
  get isLooking(): boolean {
    return this.mode === 'look';
  }

  /** Adds a held flight key (used by dialogs that capture the keyboard before it reaches the window). */
  press(e: KeyboardEvent): void {
    for (const code of flightCodes(e)) this.keys.add(code);
    if (e.key === 'Shift' && this.mode === 'look') lockForShiftDrag(this.dom);
  }

  /** Releases a held flight key. */
  release(e: KeyboardEvent): void {
    for (const code of flightCodes(e)) this.keys.delete(code);
  }

  dispose(): void {
    this.root.removeEventListener('contextmenu', this.onContext);
    this.root.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    this.dom.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.keys.clear();
    this.mode = 'none';
  }

  forward(): Vector3 {
    const cp = Math.cos(this.pitch);
    return new Vector3(cp * Math.cos(this.yaw), cp * Math.sin(this.yaw), Math.sin(this.pitch));
  }

  apply(): void {
    const c = this.camera;
    c.lookAt(c.position.clone().add(this.forward()));
    c.updateMatrixWorld();
    this.onChange();
  }

  /** Positions the camera at the fixed game angle looking at `gameTarget` from `gameDist`. */
  applyGame(): void {
    this.yaw = gameYaw();
    this.pitch = gamePitch();
    this.camera.position.copy(gameCameraPosition(this.gameTarget, this.gameDist));
    this.apply();
  }

  /** Frames a box in the game camera: keeps its fixed angle, centres on the box and zooms to fit it. */
  frameGame(box: Box3): void {
    const center = box.getCenter(new Vector3()), size = box.getSize(new Vector3());
    const radius = Math.max(size.x, size.y, size.z * 1.5) * 0.6 + 64;
    const halfFov = (this.camera.fov * Math.PI) / 360;
    this.gameTarget.copy(center);
    this.gameDist = clampGameDistance(radius / Math.sin(halfFov));
    this.applyGame();
  }

  lookAt(target: Vector3): void {
    const d = target.clone().sub(this.camera.position);
    this.yaw = Math.atan2(d.y, d.x);
    this.pitch = Math.atan2(d.z, Math.hypot(d.x, d.y));
    this.apply();
  }

  /** Frames a bounding box from a three-quarter view. */
  frame(box: Box3): void {
    const center = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3());
    const r = Math.max(size.x, size.y, size.z * 2) * 0.6 + 64;
    this.camera.position.set(center.x - r * 0.75, center.y - r * 0.75, center.z + r * 0.8);
    this.lookAt(center);
  }

  private ndc(e: PointerEvent | WheelEvent): Vector2 {
    const r = this.rect();
    return new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  private onContext = (e: Event) => {
    if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select')) return;
    e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (isTyping(e) || e.ctrlKey || e.metaKey) return;
    this.press(e);
  };

  private onKeyUp = (e: KeyboardEvent) => this.release(e);

  private onBlur = () => this.keys.clear();

  private onDown = (e: PointerEvent) => {
    if (!this.enabled) return;
    if (this.root !== this.dom && (e.target as HTMLElement | null)?.closest?.('input, textarea, select, button, a, .mission-vp')) return;
    // The preventDefault below keeps focus where it was, so a form field used last would keep the keyboard
    // and the fly keys would be ignored until a left click.
    const focused = document.activeElement as HTMLElement | null;
    if (focused && isTextField(focused)) focused.blur();
    if (this.game) {
      // Fixed-angle RTS camera: right or middle drag pan the ground; left click still belongs to the tools.
      if (e.button === 2 || e.button === 1) this.mode = 'pan';
      else return;
    } else if (e.button === 2) this.mode = 'look';
    else if (e.button === 1) this.mode = e.shiftKey ? 'look' : 'pan';
    else if (e.button === 0 && e.altKey) {
      this.mode = 'orbit';
      const hit = this.pick(this.ndc(e));
      this.orbitPivot.copy(hit ?? this.camera.position.clone().addScaledVector(this.forward(), 1024));
      this.orbitDist = this.camera.position.distanceTo(this.orbitPivot);
    } else return;
    e.preventDefault();
    this.last.set(e.clientX, e.clientY);
    try { this.dom.setPointerCapture(e.pointerId); } catch { /* the pointer may be gone already */ }
    if (!this.game && this.mode === 'look' && e.button === 2 && e.shiftKey) lockForShiftDrag(this.dom);
  };

  private onMove = (e: PointerEvent) => {
    if (this.mode === 'none') return;
    const { x: dx, y: dy } = dragDelta(this.dom, e, this.last);
    if (this.mode === 'pan' && this.game) {
      const r = this.rect();
      const perPx = (2 * Math.tan((this.camera.fov * Math.PI) / 360) * this.gameDist) / Math.max(1, r.height);
      const { forward, right } = gameGroundAxes(this.yaw);
      this.gameTarget.addScaledVector(right, -dx * perPx);
      this.gameTarget.addScaledVector(forward, (dy * perPx) / Math.max(0.2, Math.sin(-this.pitch)));
      this.applyGame();
    } else if (this.mode === 'look' || this.mode === 'orbit') {
      this.yaw -= dx * 0.004;
      this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - dy * 0.004));
      if (this.mode === 'orbit') {
        this.camera.position.copy(this.orbitPivot).addScaledVector(this.forward(), -this.orbitDist);
      }
      this.apply();
    } else if (this.mode === 'pan') {
      const scale = Math.max(1, this.camera.position.z) * 0.002 + 0.6;
      const right = new Vector3().crossVectors(this.forward(), this.camera.up).normalize();
      const up = new Vector3().crossVectors(right, this.forward()).normalize();
      this.camera.position.addScaledVector(right, -dx * scale).addScaledVector(up, dy * scale);
      this.apply();
    }
  };

  private onUp = (e: PointerEvent) => {
    if (this.mode === 'look' && e.button === 2) unlockAfterDrag();
    if (this.mode !== 'none' && [0, 1, 2].includes(e.button)) this.mode = 'none';
  };

  private onWheel = (e: WheelEvent) => {
    if (!this.enabled) return;
    e.preventDefault();
    if (this.game) {
      this.gameDist = zoomGameDistance(this.gameDist, e.deltaY);
      this.applyGame();
      return;
    }
    const ndc = this.ndc(e);
    const ray = new Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = this.pick(ndc);
    const dist = hit ? hit.distanceTo(this.camera.position) : 1500;
    const step = Math.sign(-e.deltaY) * Math.max(16, dist * 0.18);
    this.camera.position.addScaledVector(ray.ray.direction, hit ? Math.min(step, dist - 16) : step);
    this.apply();
  };

  /** Advances keyboard fly movement (or ground panning in Game view); returns true if the camera moved. */
  update(dt: number): boolean {
    if (!this.enabled) return false;
    const k = this.keys;
    if (this.game) {
      const { forward, right } = gameGroundAxes(this.yaw);
      const move = new Vector3();
      if (k.has('KeyW') || k.has('ArrowUp')) move.add(forward);
      if (k.has('KeyS') || k.has('ArrowDown')) move.sub(forward);
      if (k.has('KeyD') || k.has('ArrowRight')) move.add(right);
      if (k.has('KeyA') || k.has('ArrowLeft')) move.sub(right);
      if (move.lengthSq() === 0) return false;
      const fast = k.has('ShiftLeft') || k.has('ShiftRight') ? 3 : 1;
      this.gameTarget.addScaledVector(move.normalize(), Math.max(700, this.gameDist * 1.3) * fast * dt);
      this.applyGame();
      return true;
    }
    const f = this.forward();
    const right = new Vector3().crossVectors(f, this.camera.up).normalize();
    const move = new Vector3();
    const fly = this.mode === 'look';
    if ((fly && k.has('KeyW')) || k.has('ArrowUp')) move.add(f);
    if ((fly && k.has('KeyS')) || k.has('ArrowDown')) move.sub(f);
    if ((fly && k.has('KeyD')) || k.has('ArrowRight')) move.add(right);
    if ((fly && k.has('KeyA')) || k.has('ArrowLeft')) move.sub(right);
    if (fly && (k.has('KeyE') || k.has('Space'))) move.z += 1;
    if (fly && k.has('KeyQ')) move.z -= 1;
    if (move.lengthSq() === 0) return false;
    const fast = k.has('ShiftLeft') || k.has('ShiftRight') ? 3 : 1;
    this.camera.position.addScaledVector(move.normalize(), this.speed * fast * dt);
    this.apply();
    return true;
  }
}

/** Flight key codes for an event: the physical code and the key's letter (covers keyboard layouts and IMEs). */
function flightCodes(e: KeyboardEvent): string[] {
  const out = new Set<string>();
  if (e.code) out.add(e.code);
  const k = e.key;
  if (k === 'Shift') out.add('ShiftLeft');
  else if (k === ' ' || k === 'Spacebar') out.add('Space');
  else if (k.startsWith('Arrow')) out.add(k);
  else if (k.length === 1) out.add('Key' + k.toUpperCase());
  return [...out];
}

/** Whether the key is one of the flight keys (WASD/Q/E/Space/arrows/Shift). */
export function isFlightKey(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey) return false;
  return flightCodes(e).some((c) => c === 'KeyW' || c === 'KeyA' || c === 'KeyS' || c === 'KeyD' || c === 'KeyQ' || c === 'KeyE' || c === 'Space' || c.startsWith('Arrow') || c === 'ShiftLeft' || c === 'ShiftRight');
}

/** Keys the Game view uses to pan its camera, so they don't trigger tool shortcuts while it is on. */
export function isGamePanKey(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey) return false;
  return flightCodes(e).some((c) => c === 'KeyW' || c === 'KeyA' || c === 'KeyS' || c === 'KeyD' || c.startsWith('Arrow') || c === 'ShiftLeft' || c === 'ShiftRight');
}

let unlockTimer = 0;

/**
 * Locks the pointer during a Shift + right drag. Firefox opens its own context menu on Shift + right
 * click and ignores preventDefault, but it never opens one while the pointer is locked.
 */
export function lockForShiftDrag(dom: HTMLElement): void {
  clearTimeout(unlockTimer);
  if (document.pointerLockElement === dom) return;
  try {
    Promise.resolve(dom.requestPointerLock()).catch(() => {});
  } catch {
    // Without the lock the drag still works; Firefox just shows its menu.
  }
}

/** Releases the lock shortly after the button is released, so the contextmenu event that follows still sees it. */
export function unlockAfterDrag(): void {
  clearTimeout(unlockTimer);
  unlockTimer = window.setTimeout(() => {
    if (document.pointerLockElement) document.exitPointerLock();
  }, 150);
}

/** Mouse movement since the last event; a locked pointer reports movement instead of a position. */
export function dragDelta(dom: HTMLElement, e: PointerEvent, last: Vector2): Vector2 {
  const d = document.pointerLockElement === dom
    ? new Vector2(e.movementX, e.movementY)
    : new Vector2(e.clientX - last.x, e.clientY - last.y);
  last.set(e.clientX, e.clientY);
  return d;
}

export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && isTextField(t);
}

/** Form fields that take keys (the fly keys are ignored while one has focus). */
export function isTextField(t: HTMLElement): boolean {
  if (!(t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return false;
  // (A field inside a closed dialog is not taking keys, even if the browser left it as the active element.)
  return !t.closest?.('[hidden]');
}
