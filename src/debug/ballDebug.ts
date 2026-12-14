// TEMPORARY debug controls for testing ball physics before players can hit the ball.
// To remove them later: delete this file and the two lines in main.ts that mention ballDebug.
// Their keys go through debugMode.ts, separate from the gameplay input (src/input/keyboard.ts).

import { GameClock } from '../core/gameClock';
import { RECEIVE } from '../gameplay/actionConfig';
import { flightSeconds, velocityToArrive } from '../gameplay/launchSolver';
import { PlayerState } from '../gameplay/playerState';
import { startServe } from '../gameplay/serve';
import { CpuController } from '../input/cpuController';
import { BallState, Point3, launchBall, resetBall } from '../physics/ballState';
import { createDebugPanel, onDebugKey, onDebugOff } from './debugMode';

// Preset speeds were tuned for GRAVITY = 14 and BALL_RADIUS = 0.15 (src/world/constants.ts). If you change either,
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
  { key: 'Digit4', label: 'Net graze (clips the top)', from: LAUNCH_POINT, velocity: { x: 0, y: 6.6, z: -8 }, spin: { x: -6, y: 0, z: 2 } },
  { key: 'Digit5', label: 'Fast shot into the net body', from: { x: 0, y: 1.2, z: 4 }, velocity: { x: 0, y: 1.5, z: -14 }, spin: { x: -15, y: 0, z: 0 } },
  { key: 'Digit6', label: 'Out of bounds (past sideline)', from: LAUNCH_POINT, velocity: { x: 4.5, y: 8, z: -3 }, spin: { x: 4, y: 6, z: -4 } },
];

/** Serves by the red player, for practising the receive. `x` is where they serve from, so where the ball goes. */
const RED_SERVES: { key: string; label: string; x: number | null }[] = [
  { key: 'Digit7', label: 'Red serves to the left', x: -2.4 },
  { key: 'Digit8', label: 'Red serves to the middle', x: 0 },
  { key: 'Digit9', label: 'Red serves to the right', x: 2.4 },
  { key: 'Digit0', label: 'Red serves anywhere', x: null },
];
const PASS_SPIN: Point3 = { x: 6, y: 0, z: 0 };

/** Where the pretend teammate stands when passing to the setter (keys V and B). */
const PASS_FROM: Point3 = { x: 1.5, y: 0.8, z: 5.5 };

type Vec3Tuple = [number, number, number];

/** What you can type in the browser console: ballDebug.launch({ velocity: [x, y, z], spin: [x, y, z] }) */
interface ConsoleApi {
  launch(options: { velocity: Vec3Tuple; spin?: Vec3Tuple; from?: Vec3Tuple }): void;
  reset(from?: Vec3Tuple): void;
}

export function installBallDebug(
  state: BallState,
  clock: GameClock,
  opponent: PlayerState,
  opponentController: CpuController,
): void {
  const toPoint = (tuple: Vec3Tuple): Point3 => ({ x: tuple[0], y: tuple[1], z: tuple[2] });

  const launchFrom = (from: Point3, velocity: Point3, spin: Point3): void => {
    resetBall(state, from); // clears the landing and net records for a fresh test
    launchBall(state, velocity, spin);
  };

  const passToSetter = (to: Point3, apex: number): void => {
    launchFrom(PASS_FROM, velocityToArrive(PASS_FROM, to, flightSeconds(PASS_FROM.y, apex, to.y)), PASS_SPIN);
    state.lastTouch = { kind: 'receive', half: 'human', by: null, number: 1 };
  };

  // The same good pass on the other side of the net, so the red team attacks: for practising the block.
  const passToRedSetter = (): void => {
    const { x, height, netDistance } = RECEIVE.target;
    const from = { x: -PASS_FROM.x, y: PASS_FROM.y, z: -PASS_FROM.z };
    const to = { x: -x, y: height, z: -netDistance };
    launchFrom(from, velocityToArrive(from, to, flightSeconds(from.y, RECEIVE.apexHeight.best, to.y)), PASS_SPIN);
    state.lastTouch = { kind: 'receive', half: 'ai', by: null, number: 1 };
  };

  onDebugKey((code) => {
    if (code === 'KeyR') {
      resetBall(state, LAUNCH_POINT);
    } else if (code === 'KeyV') {
      const { x, height, netDistance } = RECEIVE.target;
      passToSetter({ x, y: height, z: netDistance }, RECEIVE.apexHeight.best);
    } else if (code === 'KeyB') {
      const to = { x: Math.random() * 4 - 2, y: RECEIVE.target.height, z: 1 + Math.random() * 3 };
      passToSetter(to, 3.2 + Math.random() * 1.2);
    } else if (code === 'KeyG') {
      passToRedSetter();
    } else if (code === 'KeyU') {
      opponentController.servesPerfectly = !opponentController.servesPerfectly;
    } else if (code === 'KeyT') {
      clock.timeScale = clock.timeScale === 1 ? SLOW_MOTION_SCALE : 1;
    } else {
      const preset = PRESETS.find((candidate) => candidate.key === code);
      if (preset) launchFrom(preset.from, preset.velocity, preset.spin);

      const serve = RED_SERVES.find((candidate) => candidate.key === code);
      if (serve) {
        opponentController.serveX = serve.x;
        startServe(opponent, state);
      }
    }
  });

  onDebugOff(() => {
    clock.timeScale = 1;
    opponentController.serveX = null;
    opponentController.servesPerfectly = false;
  });

  const consoleApi: ConsoleApi = {
    launch: ({ velocity, spin = [0, 0, 0], from }) =>
      launchFrom(from ? toPoint(from) : LAUNCH_POINT, toPoint(velocity), toPoint(spin)),
    reset: (from) => resetBall(state, from ? toPoint(from) : LAUNCH_POINT),
  };
  (window as unknown as { ballDebug: ConsoleApi }).ballDebug = consoleApi;

  // On-screen help and live readout.
  const overlay = createDebugPanel('top:8px;left:8px;');

  const helpText = [
    'BALL DEBUG (temporary)',
    ...PRESETS.map((preset) => `${preset.key.replace('Digit', '')}  ${preset.label}`),
    ...RED_SERVES.map((serve) => `${serve.key.replace('Digit', '')}  ${serve.label}`),
    'U  Red serves always float: on / off',
    'V  Teammate pass to the setter',
    'B  Teammate pass, off target',
    'G  Red team attacks (practise the block)',
    'R  Reset to launch point',
    'T  Toggle slow motion (everything)',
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
      `phase: ${state.phase}${clock.timeScale < 1 ? '   [SLOW MOTION]' : ''}\n` +
      `pos:   ${fmt(position.x)} ${fmt(position.y)} ${fmt(position.z)}\n` +
      `speed: ${velocity.length().toFixed(2)} m/s\n` +
      `over court: ${state.isOverCourt ? 'yes' : 'no'}\n` +
      `red always floats: ${opponentController.servesPerfectly ? 'ON' : 'off'}\n` +
      `net touches: ${state.netContactCount}\n` +
      `first sand contact: ${landingText}`;
    requestAnimationFrame(refresh);
  };
  requestAnimationFrame(refresh);
}
