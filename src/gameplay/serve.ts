import * as THREE from 'three';
import { floatDrift, stepBall } from '../physics/ballPhysics';
import { BallFloat, BallState, Point3, launchBall, resetBall } from '../physics/ballState';
import { GRAVITY, HALF_LENGTH, HALF_WIDTH, NET_HEIGHT } from '../world/constants';
import { secondsToFallTo } from './ballPrediction';
import { followCurve } from './curve';
import { flightSeconds, secondsToClear, velocityToArrive } from './launchSolver';
import { ContactEvent, ContactVerdict, PlayerState, ServeAction, ServeJump, ServeLeap, Swing, placePlayer, recordTouch, sideSign } from './playerState';
import { nextOf } from './set';
import { SERVE, SERVE_TYPES, ServeType, TOUCH_LOCKOUT_SECONDS } from './actionConfig';
import { aimOf, followPath, planApproach } from './spike';

const { lerp, clamp, smoothstep } = THREE.MathUtils;

/** Seconds a jump serve is in the air. */
export function serveAirSeconds({ jumpSpeed }: ServeJump): number {
  return (2 * jumpSpeed) / GRAVITY;
}

const speedForHeight = (height: number): number => Math.sqrt(2 * GRAVITY * height);

/** Where a player stands for the serve they chose, before aiming. */
export function serveSpot({ half, serveType }: PlayerState): THREE.Vector3 {
  const sign = sideSign(half);
  return new THREE.Vector3(sign * SERVE.start.x, 0, sign * serveDistance(serveType));
}

/** How far from the net a serve starts. */
export function serveDistance(type: ServeType): number {
  return HALF_LENGTH + SERVE.start.behindLine[type];
}

/** Seconds since the first press of a serve. */
function clockOf({ phase, elapsed }: ServeAction): number {
  return (phase === 'toss' ? SERVE.liftSeconds : 0) + elapsed;
}

/** Seconds since the takeoff of a jump serve; negative while running. Null for a standing serve or before the toss. */
export function secondsSinceServeJump(action: ServeAction): number | null {
  const { jump } = action;
  return jump === null ? null : bodyClock(action, jump).time - jump.groundSeconds;
}

/**
 * Where in the approach and jump the body is, and how fast that clock runs (1 = as planned). While the press for the
 * jump is missing it slows down softly toward the crouch. The press takes it through the rest to the takeoff at once.
 */
function bodyClock(action: ServeAction, { groundSeconds, leap }: ServeJump): { time: number; rate: number } {
  const clock = clockOf(action);
  if (leap) {
    if (clock >= leap.takeoffAt) return { time: groundSeconds + clock - leap.takeoffAt, rate: 1 };
    const { at, takeoffAt, bodyTime, bodyRate } = leap;
    const now = followCurve(bodyTime, bodyRate, groundSeconds, 1, takeoffAt - at, clock - at);
    return { time: now.position, rate: now.velocity };
  }
  const press = pressOf(action);
  const slowAt = groundSeconds - (press?.slowFrom ?? 0);
  if (press === null || clock <= slowAt) return { time: clock, rate: 1 };
  const rate = Math.exp((slowAt - clock) / press.slowSeconds);
  return { time: slowAt + press.slowSeconds * (1 - rate), rate };
}

/** Seconds until the best moment to press for the jump, negative once it has passed. Null when no press is needed. */
export function secondsUntilServeJump(action: ServeAction): number | null {
  const { jump } = action;
  const press = pressOf(action);
  if (jump === null || press === null || !jump.needsPress || action.phase !== 'toss') return null;
  return jump.groundSeconds - press.best - clockOf(action);
}

/** Seconds until the tossed ball reaches the hitting hand, or null if it no longer will. */
export function secondsUntilServeHit(action: ServeAction, ball: BallState): number | null {
  if (action.phase !== 'toss') return null;
  const { jump } = action;
  if (jump === null) return secondsToFallTo(ball, SERVE.contact.height);
  if (jump.leap === null) return jump.hitAt - action.elapsed;
  const airTime = clockOf(action) - jump.leap.takeoffAt; // negative before takeoff
  // The jump may have come early or late. Hand and ball fall equally, so the gap between them closes at a steady rate.
  const handSpeed = jump.jumpSpeed - GRAVITY * airTime;
  const hand = SERVE.contact.height + jump.jumpSpeed * airTime - 0.5 * GRAVITY * airTime * airTime;
  const closing = handSpeed - ball.velocity.y;
  return closing <= 0 ? null : (ball.position.y - hand) / closing;
}

/** The numbers of the press for the jump, or null when the jump comes by itself. */
function pressOf({ type }: ServeAction): typeof SERVE.jumps.topspin.press | null {
  return type === 'standing' ? null : SERVE.jumps[type].press;
}

/**
 * Puts the ball in a player's hands behind the baseline, whatever either was doing. Starts a rally.
 * With `limitSeconds` the ball is tossed by itself after that long, so nobody can hold up a match.
 */
export function startServe(player: PlayerState, ball: BallState, limitSeconds: number | null = null): void {
  const spot = serveSpot(player);
  placePlayer(player, spot.x, spot.z);
  resetBall(ball, fromFeet(player, SERVE.hold));
  ball.phase = 'guided';
  const touch = recordTouch(ball, player, 'serve');
  player.action = {
    kind: 'serve',
    phase: 'hold',
    elapsed: 0,
    startZ: player.position.z,
    type: player.serveType,
    jump: null,
    tossIn: limitSeconds,
    touch,
    swing: null,
  };
}

/**
 * Runs one frame of a serve. The first press tosses the ball, the second hits it as it comes down.
 * For a jump serve the first press also starts the approach. The jump of a float follows by itself, the one of a
 * topspin serve takes a press of its own in between.
 * Returns the hit at the moment it happens.
 */
export function updateServe(player: PlayerState, ball: BallState, deltaSeconds: number): ContactEvent | null {
  const { action } = player;
  if (action.kind !== 'serve') return null;

  // Something else took the ball away (a debug launch or another server, for example).
  if (ball.lastTouch !== action.touch) {
    player.action = { kind: 'free' };
    return null;
  }
  if (action.phase === 'hold') {
    while (player.commands.take('cycleServe') !== null) player.serveType = nextOf(SERVE_TYPES, player.serveType);
    action.type = player.serveType;
    if (action.tossIn !== null) action.tossIn -= deltaSeconds;
    const isOutOfTime = action.tossIn !== null && action.tossIn <= 0;
    if (player.commands.take('serve') === null && !isOutOfTime) {
      // The player moves after this, so the ball goes where the hands will be.
      const { hold, rate } = action.type === 'topspin' ? SERVE.topspinHands : { hold: SERVE.hold, rate: SERVE.topspinHands.rate };
      const hands = fromFeet(player, hold);
      ball.position.lerp(new THREE.Vector3(hands.x, hands.y, hands.z), 1 - Math.exp(-rate * deltaSeconds));
      ball.position.addScaledVector(player.velocity, deltaSeconds);
      ball.velocity.copy(player.velocity);
      return null;
    }
    action.phase = 'lift';
    if (action.type !== 'standing') action.jump = planJump(player, action.type);
  }
  if (action.phase === 'lift') {
    liftBall(player, action, ball, deltaSeconds);
    return null;
  }
  return followToss(player, action, ball, deltaSeconds);
}

/** The hand carries the ball up along a smooth curve that ends with the speed of the toss. */
function liftBall(player: PlayerState, action: ServeAction, ball: BallState, deltaSeconds: number): void {
  // Presses this early are a nervous double tap, so they do nothing.
  while (player.commands.take('serve') !== null);

  const { release, toss } = planToss(player, action);

  const remaining = SERVE.liftSeconds - action.elapsed;
  action.elapsed += deltaSeconds;
  if (deltaSeconds < remaining) {
    const { position, velocity } = ball;
    for (const axis of ['x', 'y', 'z'] as const) {
      const next = followCurve(position[axis], velocity[axis], release[axis], toss[axis], remaining, deltaSeconds);
      position[axis] = next.position;
      velocity[axis] = next.velocity;
    }
    if (action.jump) runAndJump(player, action, action.jump);
    return;
  }
  // The hand lets go during this frame, but the physics moves the ball for all of it: start it that much earlier on
  // the same curve, so that ball and body stay on one clock.
  ball.position.set(release.x, release.y, release.z).addScaledVector(new THREE.Vector3(toss.x, toss.y, toss.z), -remaining);
  ball.position.y -= 0.5 * GRAVITY * remaining * remaining;
  launchBall(ball, { ...toss, y: toss.y + GRAVITY * remaining });
  action.phase = 'toss';
  action.elapsed = deltaSeconds - remaining;
  action.startZ = player.position.z;
  if (action.jump) runAndJump(player, action, action.jump);
}

/** Where the ball leaves the hand, and how fast. The toss meets the hitting hand where it will be by then. */
function planToss(player: PlayerState, { jump, type }: ServeAction): { release: Point3; toss: Point3 } {
  const { half, handedness } = player;
  const hand = type === 'topspin' ? SERVE.topspinHands.release : SERVE.release;
  if (jump) {
    const released = { position: new THREE.Vector3(), velocity: new THREE.Vector3() };
    followPath(released, jump.path, SERVE.liftSeconds);
    const release = fromFeet({ position: released.position, half, handedness }, hand);
    const contact = fromFeet({ position: inTheAir(player, jump, serveAirSeconds(jump) / 2), half, handedness }, SERVE.contact);
    return { release, toss: velocityToArrive(release, contact, jump.hitAt) };
  }
  const release = fromFeet(player, SERVE.release);
  const contact = fromFeet(player, SERVE.contact);
  contact.z -= sideSign(half) * SERVE.step.distance;
  return { release, toss: velocityToArrive(release, contact, flightSeconds(release.y, SERVE.tossHeight, contact.y)) };
}

/** Straight toward the net from wherever the server stands, to a takeoff just behind the line. */
function planJump(player: PlayerState, type: Exclude<ServeType, 'standing'>): ServeJump {
  const { groundSeconds, firstStep, takeoffBehindLine, forwardSpeed, height, press } = SERVE.jumps[type];
  const takeoff = player.position.clone().setZ(sideSign(player.half) * (HALF_LENGTH + takeoffBehindLine));
  const jumpSpeed = speedForHeight(height);
  return {
    groundSeconds,
    path: planApproach(player, takeoff, groundSeconds, firstStep, forwardSpeed),
    takeoff,
    forwardSpeed,
    jumpSpeed,
    hitAt: groundSeconds + (press?.spare ?? 0) - SERVE.liftSeconds + jumpSpeed / GRAVITY, // at the top
    needsPress: press !== null,
    leap: null,
    isHop: false,
  };
}

/** Where the feet are, `seconds` after takeoff. */
function inTheAir({ half }: PlayerState, jump: ServeJump, seconds: number): THREE.Vector3 {
  const { takeoff, forwardSpeed, jumpSpeed } = jump;
  const time = Math.min(seconds, serveAirSeconds(jump));
  const position = takeoff.clone();
  position.z -= sideSign(half) * forwardSpeed * time;
  position.y = Math.max(jumpSpeed * time - 0.5 * GRAVITY * time * time, 0);
  return position;
}

/** Moves the player to where the clock of the jump serve has them. */
function runAndJump(player: PlayerState, action: ServeAction, jump: ServeJump): void {
  const airTime = secondsSinceServeJump(action) ?? 0;
  if (airTime < 0) {
    if (jump.leap) pushOff(player, jump, jump.leap, clockOf(action));
    else {
      followPath(player, jump.path, airTime + jump.groundSeconds);
      player.velocity.multiplyScalar(bodyClock(action, jump).rate);
    }
    return;
  }
  player.position.copy(inTheAir(player, jump, airTime));
  player.velocity.set(0, 0, -sideSign(player.half) * jump.forwardSpeed); // ground speed only, as in a spike
}

/** The last bit of ground between the press for the jump and the takeoff. */
function pushOff({ position, velocity, half }: PlayerState, { takeoff, forwardSpeed }: ServeJump, leap: ServeLeap, clock: number): void {
  const end = -sideSign(half) * forwardSpeed;
  const seconds = leap.takeoffAt - leap.at;
  const x = followCurve(leap.position.x, leap.velocity.x, takeoff.x, 0, seconds, clock - leap.at);
  const z = followCurve(leap.position.z, leap.velocity.z, takeoff.z, end, seconds, clock - leap.at);
  position.set(x.position, 0, z.position);
  velocity.set(x.velocity, 0, z.velocity);
}

/**
 * Jumps now, from wherever the run-up is. A press before the best moment takes off further back and too soon, a late
 * one too late: either way the ball is met lower.
 */
function startLeap(player: PlayerState, action: ServeAction, jump: ServeJump, ball: BallState): void {
  const press = pressOf(action);
  if (press === null) return;
  const { position, velocity, half } = player;
  const at = clockOf(action);
  const { time: bodyTime, rate: bodyRate } = bodyClock(action, jump);
  const untilLow = secondsToFallTo(ball, SERVE.contact.height) ?? 0;
  const untilTakeoff = Math.max(press.push, untilLow - serveAirSeconds(jump) + press.landingMargin);
  jump.needsPress = false;
  jump.leap = { at, takeoffAt: at + untilTakeoff, bodyTime, bodyRate, position: position.clone(), velocity: velocity.clone() };

  const sign = sideSign(half);
  const run = (Math.abs(velocity.z) + jump.forwardSpeed) / 2;
  const line = jump.takeoff.z * sign; // never past the planned place, which is just behind the line
  jump.takeoff = position.clone().setZ(sign * Math.max(position.z * sign - run * untilTakeoff, line));
  const untilHit = secondsUntilServeHit(action, ball);
  if (untilHit === null || untilHit <= untilTakeoff) return;
  const under = (ball.position.z + ball.velocity.z * untilHit) * sign + SERVE.contact.forward;
  jump.forwardSpeed = clamp((jump.takeoff.z * sign - under) / (untilHit - untilTakeoff), press.airSpeed.from, press.airSpeed.to);
}

/** Takes the press for the jump. Without one in time, the player only hops. */
function pressForJump(player: PlayerState, action: ServeAction, jump: ServeJump, ball: BallState): void {
  const press = pressOf(action);
  const untilBest = secondsUntilServeJump(action);
  if (press === null || untilBest === null) return;
  const age = player.commands.take('serve');
  if (age !== null && untilBest + age <= press.early) startLeap(player, action, jump, ball); // even earlier: a nervous double tap
  else if (untilBest < -press.late) {
    jump.isHop = true;
    jump.jumpSpeed = speedForHeight(press.hopHeight);
    startLeap(player, action, jump, ball);
  }
}

function followToss(player: PlayerState, action: ServeAction, ball: BallState, deltaSeconds: number): ContactEvent | null {
  if (action.jump?.needsPress) pressForJump(player, action, action.jump, ball);
  else for (let age = player.commands.take('serve'); age !== null; age = player.commands.take('serve')) {
    if (action.swing === null) action.swing = planSwing(player, action, ball, age);
  }

  const { swing } = action;
  let contact: ContactEvent | null = null;
  if (swing) {
    const untilContact = swing.contactAt - swing.elapsed;
    swing.elapsed += deltaSeconds;
    if (swing.miss === null && !swing.hasHit && untilContact <= deltaSeconds) {
      stepBall(ball, Math.max(untilContact, 0)); // bring the ball to the exact moment of contact
      swing.hasHit = true;
      contact = hit(player, action, swing, ball);
    }
  }

  action.elapsed += deltaSeconds;
  if (action.jump) {
    const { jump } = action;
    runAndJump(player, action, jump);
    if ((secondsSinceServeJump(action) ?? 0) >= serveAirSeconds(jump)) {
      player.velocity.multiplyScalar(SERVE.landingSpeedKept); // a step on into the court
      player.action = { kind: 'recover', remaining: action.type === 'standing' ? 0 : SERVE.jumps[action.type].recoverySeconds };
    }
    return contact;
  }

  // One step into the court on the way to the ball.
  const { from, seconds, distance } = SERVE.step;
  const stepped = smoothstep(action.elapsed, from, from + seconds) * distance;
  player.position.z = action.startZ - sideSign(player.half) * stepped;

  const isOver = swing ? swing.elapsed > swing.contactAt + SERVE.followThroughSeconds : ball.landing !== null;
  if (isOver) player.action = { kind: 'recover', remaining: SERVE.recoverySeconds };
  return contact;
}

/** Where and when the hand meets the falling ball. Null = far too early, which does not count as a swing. */
function planSwing(player: PlayerState, action: ServeAction, ball: BallState, pressAge: number): Swing | null {
  const { timing } = SERVE.shots[action.type];
  const fall = secondsUntilServeHit(action, ball);
  const lead = pressAge + (fall ?? -Infinity);
  if (lead > timing.tooEarly) return null;

  const usual = fromFeet(player, SERVE.contact);
  const swing: Swing = {
    elapsed: pressAge,
    contactAt: pressAge + SERVE.minSwingSeconds,
    point: new THREE.Vector3(usual.x, usual.y, usual.z).sub(player.position),
    offset: new THREE.Vector3(),
    lead,
    touch: action.touch,
    miss: 'late',
    hasHit: false,
    isTip: false,
  };
  if (lead < timing.tooLate || ball.landing !== null) return swing;

  swing.miss = null;
  swing.contactAt = Math.max(lead, SERVE.minSwingSeconds, pressAge);
  const untilContact = swing.contactAt - pressAge;
  if (action.jump) {
    const feet = inTheAir(player, action.jump, (secondsSinceServeJump(action) ?? 0) + untilContact);
    swing.point.copy(ball.position).addScaledVector(ball.velocity, untilContact).sub(feet);
    swing.point.y -= 0.5 * GRAVITY * untilContact * untilContact;
  } else if (fall !== null) swing.point.y -= fallPast(ball, fall, untilContact);
  return swing;
}

/** How far below the usual contact height a late swing meets the ball. */
function fallPast(ball: BallState, fall: number, untilContact: number): number {
  const heightAt = (t: number): number => ball.velocity.y * t - 0.5 * GRAVITY * t * t;
  return Math.max(heightAt(fall) - heightAt(untilContact), 0);
}

/**
 * Straight ahead or toward the direction held right now. A float is flat and spinless, and swerves when perfect; a
 * topspin serve is fast and dips. An early float grazes the top of the net, an early topspin flies long. Late goes
 * into the net.
 */
function hit(player: PlayerState, { type, jump }: ServeAction, swing: Swing, ball: BallState): ContactEvent {
  const { timing, perfect, floats, flightSeconds: seconds, angle, long, spin } = SERVE.shots[type];
  const { tooLate, perfectFrom, perfectTo, tooEarly } = timing;
  const early = clamp((swing.lead - perfectTo) / (tooEarly - perfectTo), 0, 1);
  const late = clamp((perfectFrom - swing.lead) / (perfectFrom - tooLate), 0, 1);
  const isHop = jump?.isHop === true;
  // A ball met low cannot be hit down as hard, so it dips less and flies slower.
  const { height, press } = SERVE.jumps.topspin;
  const highShare = clamp((ball.position.y - SERVE.contact.height) / height, 0, 1);
  const dip = SERVE.shots[type].dip * lerp(press.lowDip, 1, highShare);
  const isPerfect = !isHop && swing.lead >= perfect.from && swing.lead <= perfect.to;
  const clean = lerp(1, SERVE.qualityAtTimingEdge, Math.max(early, late));
  const quality = isPerfect ? 1 : clean * SERVE.bestWithoutPerfect;

  const verdict = isPerfect ? 'perfect' : judge(clean, early > 0);
  const isGraze = verdict === 'early' && long === 0;

  const sign = sideSign(player.half);
  const from = ball.position;
  const to: Point3 = { x: landingX(from.x, aimOf(player) * angle, Math.max(early, late)), y: ball.radius, z: -sign * (isGraze ? SERVE.graze.depth : SERVE.depth + long * early) };
  const clearance = isGraze ? -SERVE.graze.overlap : SERVE.netClearance;
  const flattest = secondsToClear(from, to, NET_HEIGHT + ball.radius + clearance, 0, GRAVITY + dip);
  // A graze is not slowed down for its poor quality, because a slower ball would arc over the net.
  const inFlight = isGraze ? flattest : Math.max(lerp(seconds.worst, seconds.best, quality), flattest);
  const velocity = velocityToArrive(from, to, inFlight, GRAVITY + dip);
  velocity.y -= SERVE.lateDrop * late * late; // squared, so a slightly late hit still clears the tape
  launchBall(ball, velocity, { x: -sign * spin, y: 0, z: 0 });
  ball.dip = dip;
  const strength = isPerfect ? floats.perfect : early === 0 && late === 0 ? floats.clean : 0;
  if (strength > 0) ball.float = pickFloat(to.x, inFlight, strength);

  player.touchLockout = TOUCH_LOCKOUT_SECONDS;
  const event: ContactEvent = {
    kind: 'serve',
    position: from.clone(),
    quality,
    positioning: 1,
    timing: quality,
    lead: swing.lead,
    verdict,
  };
  player.lastContact = event;
  return event;
}

/** Where across the court the serve comes down. `aimed` is how far to the side it should go, `mistimed` from 0 (clean) to 1. */
function landingX(x: number, aimed: number, mistimed: number): number {
  if (aimed === 0) return x;
  const { angled } = SERVE;
  const farthest = HALF_WIDTH - angled.sidelineMargin;
  return clamp(x + aimed, -farthest, farthest) + Math.sign(aimed) * angled.wide * mistimed;
}

/** A random swerve, so nobody can know which way it goes. One that would carry the ball out goes the other way. */
function pickFloat(aimedX: number, seconds: number, strength: number): BallFloat {
  const { start, period, sidelineMargin } = SERVE.float;
  const rate = (2 * Math.PI) / period;
  const float: BallFloat = { elapsed: 0, start, strength, rate, phase: Math.random() * 2 * Math.PI };
  const drift = floatDrift(float, seconds);
  const isLeavingCourt = Math.abs(aimedX + drift) > HALF_WIDTH - sidelineMargin && drift * aimedX > 0;
  if (isLeavingCourt) float.phase += Math.PI; // the exact mirror image
  return float;
}

function judge(quality: number, isEarly: boolean): ContactVerdict {
  if (quality >= 0.6) return 'good';
  return isEarly ? 'early' : 'late';
}

/** A place in the world, given from the feet: `side` is toward the hitting arm, `forward` toward the net. */
export function fromFeet(
  player: Pick<PlayerState, 'position' | 'half' | 'handedness'>,
  place: { side: number; forward: number; height: number },
): Point3 {
  const sign = sideSign(player.half);
  const armSide = player.handedness === 'right' ? 1 : -1;
  return {
    x: player.position.x + sign * armSide * place.side,
    y: player.position.y + place.height,
    z: player.position.z - sign * place.forward,
  };
}
