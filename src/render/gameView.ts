import { Vector3 } from 'three';

/**
 * The in-game strategic camera. The game snaps a player's camera to pitch 65°, yaw 135° (looking north-west) in
 * `GetPlayerSpawnSpot`, uses a 73.74° lens, and lets the player pan across the ground and zoom between close and
 * far limits. The editor's Game view uses the same angle, lens and zoom range.
 */
export const GAME_VIEW = {
  pitchDeg: 65,
  yawDeg: 135,
  fov: 73.74,
  minDist: 500,
  maxDist: 3400,
  defaultDist: 1250,
  zoomStep: 1.12,
} as const;

/** CameraControls pitch for the game angle: negative looks down. */
export const gamePitch = (): number => -(GAME_VIEW.pitchDeg * Math.PI) / 180;
/** Horizontal direction the game camera looks along, as a CameraControls yaw. */
export const gameYaw = (): number => (GAME_VIEW.yawDeg * Math.PI) / 180;

/** Ground-plane directions for the game camera: forward is away from the camera (up-screen), right is screen-right. */
export function gameGroundAxes(yaw = gameYaw()): { forward: Vector3; right: Vector3 } {
  return {
    forward: new Vector3(Math.cos(yaw), Math.sin(yaw), 0),
    right: new Vector3(Math.sin(yaw), -Math.cos(yaw), 0),
  };
}

export function clampGameDistance(distance: number): number {
  return Math.max(GAME_VIEW.minDist, Math.min(GAME_VIEW.maxDist, distance));
}

export function zoomGameDistance(distance: number, deltaY: number): number {
  return clampGameDistance(distance * (deltaY > 0 ? GAME_VIEW.zoomStep : 1 / GAME_VIEW.zoomStep));
}

/** Where the game camera stands when it looks at `target` from `distance` along its fixed angle. */
export function gameCameraPosition(target: Vector3, distance: number): Vector3 {
  const cp = Math.cos(gamePitch()), sp = Math.sin(gamePitch());
  const yaw = gameYaw();
  return new Vector3(
    target.x - cp * Math.cos(yaw) * distance,
    target.y - cp * Math.sin(yaw) * distance,
    target.z - sp * distance,
  );
}
