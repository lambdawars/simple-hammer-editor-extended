import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { GAME_VIEW, clampGameDistance, gameCameraPosition, gameGroundAxes, gamePitch, gameYaw, zoomGameDistance } from '../src/render/gameView.ts';
import { isGamePanKey } from '../src/render/cameraControls.ts';
import { cameraSpawnFor } from '../src/lw/kits.ts';

describe('in-game view', () => {
  it('uses the game camera angle, yaw, lens and zoom range', () => {
    expect(GAME_VIEW).toMatchObject({ pitchDeg: 65, yawDeg: 135, fov: 73.74, minDist: 500, maxDist: 3400 });
    expect((gamePitch() * 180) / Math.PI).toBeCloseTo(-65);
    expect((gameYaw() * 180) / Math.PI).toBeCloseTo(135);
  });

  it('places the camera so it looks down at 65 degrees from yaw 135', () => {
    const target = new Vector3(1000, -500, 200);
    const pos = gameCameraPosition(target, 1250);
    const back = Math.cos((65 * Math.PI) / 180) * 1250;
    expect(pos.x - target.x).toBeCloseTo(Math.SQRT1_2 * back);
    expect(pos.y - target.y).toBeCloseTo(-Math.SQRT1_2 * back);
    expect(pos.z - target.z).toBeCloseTo(Math.sin((65 * Math.PI) / 180) * 1250);
    const look = target.clone().sub(pos).normalize();
    expect(look.z).toBeCloseTo(-Math.sin((65 * Math.PI) / 180));
    // Matches the spawn point the game snaps the player camera to for the same look-at target.
    const spawn = cameraSpawnFor(target, 1200);
    const at = gameCameraPosition(target, 1200 / Math.sin((65 * Math.PI) / 180));
    expect(spawn.x).toBe(Math.round(at.x));
    expect(spawn.y).toBe(Math.round(at.y));
    expect(spawn.z).toBe(Math.round(at.z));
  });

  it('pans along the ground in screen directions and clamps zoom', () => {
    const { forward, right } = gameGroundAxes();
    expect(forward.x).toBeCloseTo(-Math.SQRT1_2);
    expect(forward.y).toBeCloseTo(Math.SQRT1_2);
    expect(right.x).toBeCloseTo(Math.SQRT1_2);
    expect(right.y).toBeCloseTo(Math.SQRT1_2);
    expect(clampGameDistance(100)).toBe(GAME_VIEW.minDist);
    expect(clampGameDistance(99999)).toBe(GAME_VIEW.maxDist);
    expect(zoomGameDistance(1250, 1)).toBeCloseTo(1250 * GAME_VIEW.zoomStep);
    expect(zoomGameDistance(1250, -1)).toBeCloseTo(1250 / GAME_VIEW.zoomStep);
  });

  it('lets the game camera consume WASD, arrows and Shift, but not other tool keys', () => {
    const key = (code: string, k: string) => ({ code, key: k, ctrlKey: false, metaKey: false }) as unknown as KeyboardEvent;
    expect(isGamePanKey(key('KeyW', 'w'))).toBe(true);
    expect(isGamePanKey(key('KeyA', 'a'))).toBe(true);
    expect(isGamePanKey(key('ArrowLeft', 'ArrowLeft'))).toBe(true);
    expect(isGamePanKey(key('KeyQ', 'q'))).toBe(false);
    expect(isGamePanKey(key('KeyE', 'e'))).toBe(false);
    expect(isGamePanKey(key('KeyR', 'r'))).toBe(false);
  });
});
