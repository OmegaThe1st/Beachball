// TEMPORARY debug controls for testing ball physics before players can hit the ball.
// To remove them later: delete this file and the two lines in main.ts that mention ballDebug.
// They use their own key listener, separate from the gameplay input (src/input/keyboard.ts).

import { BallState, Point3, launchBall, resetBall } from '../physics/ballState';
import { REACH } from '../gameplay/actionConfig';
import { degToRad, velocityToLand } from '../gameplay/launchSolver';
import { PlayerState } from '../gameplay/playerState';
import { HUMAN_START_Z } from '../world/constants';

// Preset speeds were tuned for GRAVITY = 14 (src/world/constants.ts). If you change gravity,
// shots 2, 4 and 6 may need new numbers (4, the net graze, is the most sensitive).
const LAUNCH_POINT: Point3 = { x: 0, y: 1.5, z: 6 }; // on the human's half, clear of the player
const SLOW_MOTION_SCALE = 0.25;

interface DebugPreset {
  key: string; // KeyboardEvent.code
  label: string;
  from: Point3;
  velocity: Point3; // meters per second
  spin: Point3;     // radians per second
}

const PRESETS: DebugPreset[] = [
  { key: 'Digit1', label: 'High lob straight up', from: LAUNCH_POINT, velocity: { x: 0, y: 12, z: 0 }, spin: { x: 8, y: 0, z: 3 } },
  { key: 'Digit2', label: 'Lob over the net', from: LAUNCH_POINT, velocity: { x: 0, y: 11, z: -8 }, spin: { x: -10, y: 0, z: 2 } },
  { key: 'Digit3', label: 'Fast low drive over the net', from: { x: 0, y: 3.2, z: 2.5 }, velocity: { x: 0, y: -1, z: -14 }, spin: { x: -18, y: 0, z: 0 } },
  { key: 'Digit4', label: 'Net graze (clips the top)', from: LAUNCH_POINT, velocity: { x: 0, y: 6.7, z: -8 }, spin: { x: -6, y: 0, z: 2 } },
  { key: 'Digit5', label: 'Fast shot into the net body', from: { x: 0, y: 1.2, z: 4 }, velocity: { x: 0, y: 1.5, z: -14 }, spin: { x: -15, y: 0, z: 0 } },
  { key: 'Digit6', label: 'Out of bounds (past sideline)', from: LAUNCH_POINT, velocity: { x: 4.5, y: 8, z: -3 }, spin: { x: 4, y: 6, z: -4 } },
  // 7-9 feed balls from the AI's side toward the human's start position, for practicing actions.
  // (Velocities were computed with the same launch solver the actions use.)
  { key: 'Digit7', label: 'Feed: soft arc to you (dig)', from: { x: 0, y: 2.2, z: -5 }, velocity: { x: 0, y: 8.3, z: 6.49 }, spin: { x: 3, y: 0, z: 0 } },
  { key: 'Digit8', label: 'Feed: high ball to you (set, spike)', from: { x: 0, y: 2.5, z: -4 }, velocity: { x: 0, y: 9.32, z: 4.55 }, spin: { x: 2, y: 0, z: 0 } },
  { key: 'Digit9', label: 'Feed: hard drive to you (dig)', from: { x: 0, y: 3, z: -7 }, velocity: { x: 0, y: 3.55, z: 12.37 }, spin: { x: 8, y: 0, z: 0 } },
];

// ---------------------------------------------------------------------------
// Receive-test shots (keys Z, X, C). They are launched from where an opponent would hit from
// (the AI's half, about head height) and arc over the net, coming down at dig height so the dig
// can be tested. All three use the same launch solver the actions use.
// ---------------------------------------------------------------------------
const RECEIVE_SOURCE: Point3 = { x: 0, y: 2.4, z: -5 };
const RECEIVE_ANGLE_DEG = 55;
const CORNER_X = 3.2; // deep corners of the human's half, a little inside the lines
const CORNER_Z = 6.0;
const RECEIVE_SPIN: Point3 = { x: 3, y: 0, z: 0 };

interface ShotPreset {
  key: string;
  label: string;
  build(): { from: Point3; velocity: Point3; spin: Point3 };
}

/** A shot that comes down at dig height over the ground point (x, z). */
function shotTowards(x: number, z: number): { from: Point3; velocity: Point3; spin: Point3 } {
  const velocity = velocityToLand(RECEIVE_SOURCE, x, z, degToRad(RECEIVE_ANGLE_DEG), { x: 0, z: 1 }, REACH.dig.height);
  return { from: RECEIVE_SOURCE, velocity, spin: RECEIVE_SPIN };
}

/** Builds the three receive presets. `player` lets "perfect receive" follow wherever you are standing. */
function buildReceivePresets(player: PlayerState | undefined): ShotPreset[] {
  return [
    // "Left" and "right" are from the player's point of view, facing the net: left is -X (screen left).
    { key: 'KeyZ', label: 'Receive test: left corner', build: () => shotTowards(-CORNER_X, CORNER_Z) },
    { key: 'KeyX', label: 'Receive test: right corner', build: () => shotTowards(CORNER_X, CORNER_Z) },
    {
      key: 'KeyC',
      label: 'Receive test: perfect (aimed at you)',
      build: () => {
        // Aim at where YOUR dig contact point is right now. You face the ball while it flies, so that
        // point is dig.forward meters from you, toward the ball's starting spot.
        const px = player ? player.mesh.position.x : 0;
        const pz = player ? player.mesh.position.z : HUMAN_START_Z;
        const dx = RECEIVE_SOURCE.x - px;
        const dz = RECEIVE_SOURCE.z - pz;
        const length = Math.hypot(dx, dz) || 1;
        return shotTowards(px + (dx / length) * REACH.dig.forward, pz + (dz / length) * REACH.dig.forward);
      },
    },
  ];
}

type Vec3Tuple = [number, number, number];

/** What you can type in the browser console: ballDebug.launch({ velocity: [x, y, z], spin: [x, y, z] }) */
interface ConsoleApi {
  launch(options: { velocity: Vec3Tuple; spin?: Vec3Tuple; from?: Vec3Tuple }): void;
  reset(from?: Vec3Tuple): void;
}

export interface BallDebug {
  /** Applies the slow-motion toggle to a frame's delta time. */
  scaleDelta(deltaSeconds: number): number;
}

export function installBallDebug(state: BallState, player?: PlayerState): BallDebug {
  let isSlowMotion = false;

  const toPoint = (tuple: Vec3Tuple): Point3 => ({ x: tuple[0], y: tuple[1], z: tuple[2] });

  const launchFrom = (from: Point3, velocity: Point3, spin: Point3): void => {
    resetBall(state, from); // clears the landing and net records for a fresh test
    launchBall(state, velocity, spin);
  };

  const receivePresets = buildReceivePresets(player);

  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return; // leave browser shortcuts alone

    const receive = receivePresets.find((candidate) => candidate.key === event.code);
    if (receive) {
      const shot = receive.build();
      launchFrom(shot.from, shot.velocity, shot.spin);
      return;
    }

    if (event.code === 'KeyR') {
      resetBall(state, LAUNCH_POINT);
    } else if (event.code === 'KeyT') {
      isSlowMotion = !isSlowMotion;
    } else {
      // The number keys are for choosing a set zone in the game, so these presets need Shift held.
      const preset = event.shiftKey ? PRESETS.find((candidate) => candidate.key === event.code) : undefined;
      if (preset) launchFrom(preset.from, preset.velocity, preset.spin);
    }
  });

  const consoleApi: ConsoleApi = {
    launch: ({ velocity, spin = [0, 0, 0], from }) =>
      launchFrom(from ? toPoint(from) : LAUNCH_POINT, toPoint(velocity), toPoint(spin)),
    reset: (from) => resetBall(state, from ? toPoint(from) : LAUNCH_POINT),
  };
  (window as unknown as { ballDebug: ConsoleApi }).ballDebug = consoleApi;

  // On-screen help and live readout.
  const overlay = document.createElement('pre');
  overlay.style.cssText =
    'position:fixed;top:8px;left:8px;margin:0;padding:8px 10px;background:rgba(0,0,0,0.6);color:#fff;' +
    'font:12px/1.4 monospace;pointer-events:none;border-radius:4px;white-space:pre;';
  document.body.appendChild(overlay);

  const helpText = [
    'BALL DEBUG (temporary)',
    ...PRESETS.map((preset) => `Shift+${preset.key.replace('Digit', '')}  ${preset.label}`),
    ...receivePresets.map((preset) => `${preset.key.replace('Key', '')}  ${preset.label}`),
    'R  Reset to launch point',
    'T  Toggle slow motion',
    'Console: ballDebug.launch({ velocity: [x,y,z], spin: [x,y,z] })',
    '',
  ].join('\n');

  const fmt = (value: number): string => value.toFixed(2).padStart(6);

  const refresh = (): void => {
    const { position, velocity, landing } = state;
    let landingText = 'none yet';
    if (landing) {
      const where = `(${landing.position.x.toFixed(2)}, ${landing.position.z.toFixed(2)})`;
      landingText = `${landing.inBounds ? 'IN' : 'OUT OF BOUNDS'}, ${landing.half} half ${where}`;
    }
    overlay.textContent =
      helpText +
      `phase: ${state.phase}${isSlowMotion ? '   [SLOW MOTION]' : ''}\n` +
      `pos:   ${fmt(position.x)} ${fmt(position.y)} ${fmt(position.z)}\n` +
      `speed: ${velocity.length().toFixed(2)} m/s\n` +
      `over court: ${state.isOverCourt ? 'yes' : 'no'}\n` +
      `net touches: ${state.netContactCount}\n` +
      `first sand contact: ${landingText}`;
    requestAnimationFrame(refresh);
  };
  requestAnimationFrame(refresh);

  return {
    scaleDelta: (deltaSeconds) => (isSlowMotion ? deltaSeconds * SLOW_MOTION_SCALE : deltaSeconds),
  };
}
