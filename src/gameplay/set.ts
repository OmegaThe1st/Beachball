import * as THREE from 'three';
import { stepBall } from '../physics/ballPhysics';
import { BallState, Point3, launchBall } from '../physics/ballState';
import { SET, SET_POSITIONS, SET_TEMPOS, TOUCH_LOCKOUT_SECONDS } from './actionConfig';
import { secondsToFallTo } from './ballPrediction';
import { velocityToArrive } from './launchSolver';
import { ContactEvent, ContactVerdict, PlayerState, SetAction, SetChoice, canTouch, forwardOf, sideSign } from './playerState';

const { lerp, clamp } = THREE.MathUtils;

/**
 * Lets the setter choose position and tempo from the moment a teammate's pass goes up until the ball
 * leaves the hands. Every pass starts again from left and slow.
 */
export function updateSetChoice(player: PlayerState, ball: BallState): void {
  const pass = ball.lastTouch;
  if (pass === null || !isSettable(player, ball)) {
    player.setChoice = null;
    return;
  }
  if (player.setChoice?.pass !== pass) {
    player.setChoice = { pass, position: SET_POSITIONS[0], tempo: SET_TEMPOS[0] };
  }
  const choice = player.setChoice;

  while (player.commands.take('cyclePosition') !== null) choice.position = nextOf(SET_POSITIONS, choice.position);
  while (player.commands.take('cycleTempo') !== null) choice.tempo = nextOf(SET_TEMPOS, choice.tempo);
}

/** The option after `current`, going back to the first after the last. */
function nextOf<T>(options: readonly T[], current: T): T {
  return options[(options.indexOf(current) + 1) % options.length];
}

/** Where on the sand to stand for a perfect set of the pass now in the air, or null if there is none to set. */
export function perfectSetSpot(player: PlayerState, ball: BallState): THREE.Vector3 | null {
  if (player.setChoice === null || ball.phase === 'guided') return null;
  const fall = secondsToFallTo(ball, SET.hands.height);
  if (fall === null || fall < 0) return null;
  const spot = ball.position.clone().addScaledVector(ball.velocity, fall).setY(0);
  spot.z += sideSign(player.half) * SET.hands.forward; // a setter waiting for the ball faces the net
  return spot;
}

/** Raises the hands when a pass is about to come down within reach. No key needed: being there is the skill. */
export function tryStartSet(player: PlayerState, ball: BallState): void {
  if (player.setChoice === null || !canTouch(player, ball)) return;
  const meeting = predictMeeting(player, ball);
  if (meeting === null || meeting.time > SET.raiseSeconds) return;
  if (meeting.offset.length() > SET.maxReach + SET.raiseMargin) return;
  player.action = { kind: 'set', phase: 'ready', elapsed: 0, offset: meeting.offset, meet: meeting.point };
}

/** Runs one frame of a set. Returns the contact at the moment the ball leaves the hands. */
export function updateSet(player: PlayerState, ball: BallState, deltaSeconds: number): ContactEvent | null {
  const { action, setChoice } = player;
  if (action.kind !== 'set') return null;

  if (action.phase === 'contact') {
    if (ball.phase === 'guided' && setChoice !== null) return guideBall(player, ball, action, setChoice, deltaSeconds);
    player.action = { kind: 'free' }; // something else took the ball away (a debug reset, for example)
    return null;
  }

  const meeting = setChoice !== null && canTouch(player, ball) ? predictMeeting(player, ball) : null;
  // Twice the margin, so hands that just went up do not flicker down again at the edge of it.
  if (meeting === null || meeting.offset.length() > SET.maxReach + 2 * SET.raiseMargin) {
    player.action = { kind: 'free' };
    return null;
  }
  action.offset.copy(meeting.offset);
  action.meet.copy(meeting.point);
  if (meeting.time <= deltaSeconds && meeting.offset.length() <= SET.maxReach) {
    stepBall(ball, meeting.time); // bring the ball to the exact moment of contact
    ball.phase = 'guided';
    action.phase = 'contact';
  }
  return null;
}

/** A teammate's pass, in the air on this player's side. */
function isSettable(player: PlayerState, ball: BallState): boolean {
  const { lastTouch } = ball;
  return (
    player.role === 'setter' &&
    ball.landing === null &&
    lastTouch?.kind === 'receive' &&
    lastTouch.half === player.half &&
    lastTouch.by !== player && // nobody may touch the ball twice in a row
    ball.position.z * sideSign(player.half) > 0
  );
}

interface Meeting {
  time: number;          // seconds from now, never negative
  offset: THREE.Vector3; // ball minus the hands' usual place, on the ground plane
  point: THREE.Vector3;  // the ball's center, measured from the player's feet
}

/** When and where the falling ball comes to the hands, or null if it already dropped past them. */
function predictMeeting(player: PlayerState, ball: BallState): Meeting | null {
  const fall = secondsToFallTo(ball, SET.hands.height);
  if (fall === null || fall < -SET.lateGraceSeconds) return null;

  const time = Math.max(fall, 0);
  const point = new THREE.Vector3()
    .subVectors(ball.position, player.position)
    .addScaledVector(ball.velocity, time)
    .addScaledVector(player.velocity, -time);
  point.y = fall >= 0 ? SET.hands.height : ball.position.y;

  const forward = forwardOf(player.yaw);
  const offset = new THREE.Vector3(
    point.x - forward.x * SET.hands.forward,
    0,
    point.z - forward.z * SET.hands.forward,
  );
  return { time, offset, point };
}

/**
 * The soft contact. The ball sinks into the hands and is pushed out again along one smooth curve: it
 * keeps the speed it came in with and ends with exactly the speed the set needs. The curve is worked
 * out again every frame from where the ball is now, so changing the choice bends it without a jump.
 */
function guideBall(
  player: PlayerState,
  ball: BallState,
  action: SetAction,
  choice: SetChoice,
  deltaSeconds: number,
): ContactEvent | null {
  const quality = ratePositioning(action.offset.length());
  const forward = forwardOf(player.yaw);
  const release: Point3 = {
    x: player.position.x + forward.x * SET.hands.forward + action.offset.x * SET.releaseOffset,
    y: SET.hands.releaseHeight,
    z: player.position.z + forward.z * SET.hands.forward + action.offset.z * SET.releaseOffset,
  };
  const target = aimPoint(player, choice, action.offset, quality);
  const wanted = velocityToArrive(release, target, SET.flightSeconds[choice.tempo]);

  const { position, velocity } = ball;
  const remaining = SET.contactSeconds - action.elapsed;
  action.elapsed += deltaSeconds;
  if (deltaSeconds < remaining) {
    for (const axis of ['x', 'y', 'z'] as const) {
      const next = followCurve(position[axis], velocity[axis], release[axis], wanted[axis], remaining, deltaSeconds);
      position[axis] = next.position;
      velocity[axis] = next.velocity;
    }
    return null;
  }

  position.set(release.x, release.y, release.z);
  launchBall(ball, wanted, { x: -sideSign(player.half) * SET.spin, y: 0, z: 0 });
  ball.lastTouch = { kind: 'set', half: player.half, by: player };
  player.setChoice = null;
  player.touchLockout = TOUCH_LOCKOUT_SECONDS;
  player.action = { kind: 'recover', remaining: SET.recoverySeconds };
  const event: ContactEvent = {
    kind: 'set',
    position: position.clone(),
    quality,
    positioning: quality,
    timing: 1,
    lead: 0,
    verdict: judge(player, action, quality),
  };
  player.lastContact = event;
  return event;
}

/** Where the spiker should meet the ball. Reaching for the pass pulls the set off toward that side. */
function aimPoint(player: PlayerState, choice: SetChoice, offset: THREE.Vector3, quality: number): Point3 {
  const sign = sideSign(player.half);
  const drift = SET.drift * (1 - quality);
  const netDistance = SET.target.netDistance + offset.z * sign * drift;
  return {
    x: sign * SET.target.x[choice.position] + offset.x * drift,
    y: SET.target.height,
    z: sign * Math.max(netDistance, SET.minNetDistance),
  };
}

/** For a poor set, says which way the player stood wrong. */
function judge(player: PlayerState, action: SetAction, quality: number): ContactVerdict {
  if (quality >= 0.85) return 'perfect';
  if (quality >= 0.6) return 'good';
  const sign = sideSign(player.half);
  const toTheRight = action.meet.x * sign; // of the player, facing the net
  const behind = action.meet.z * sign + SET.hands.forward;
  if (Math.abs(toTheRight) > Math.abs(behind)) return toTheRight > 0 ? 'tooLeft' : 'tooRight';
  return behind > 0 ? 'tooClose' : 'tooDeep';
}

function ratePositioning(distance: number): number {
  const missed = clamp((distance - SET.perfectRadius) / (SET.maxReach - SET.perfectRadius), 0, 1);
  return lerp(1, SET.qualityAtMaxReach, missed);
}

/**
 * One axis of the smoothest path (a cubic Hermite curve) that starts at `from` moving at `fromSpeed`
 * and arrives at `to` moving at `toSpeed` after `seconds`. Returns where it is after `time`.
 */
function followCurve(
  from: number,
  fromSpeed: number,
  to: number,
  toSpeed: number,
  seconds: number,
  time: number,
): { position: number; velocity: number } {
  const s = time / seconds;
  const s2 = s * s;
  const s3 = s2 * s;
  return {
    position:
      (2 * s3 - 3 * s2 + 1) * from +
      (s3 - 2 * s2 + s) * seconds * fromSpeed +
      (3 * s2 - 2 * s3) * to +
      (s3 - s2) * seconds * toSpeed,
    velocity:
      ((6 * s2 - 6 * s) * (from - to)) / seconds + (3 * s2 - 4 * s + 1) * fromSpeed + (3 * s2 - 2 * s) * toSpeed,
  };
}
