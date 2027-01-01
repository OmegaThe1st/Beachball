import * as THREE from 'three';
import { BLOCK, CPU, CPU_SKILL, CpuSkill, DIVE, RECEIVE, SERVE, SERVE_TYPES, SET, SET_POSITIONS, SET_TEMPOS, SPIKE, ServeType, SetPosition, SetTempo } from '../gameplay/actionConfig';
import { predictLanding, secondsToFallTo } from '../gameplay/ballPrediction';
import { isBlockTime } from '../gameplay/block';
import { steerCelebration } from '../gameplay/celebration';
import { steerWalkBack } from '../gameplay/walkBack';
import { divePlatformAt } from '../gameplay/dive';
import { BlockHabits, Habits, weightedIndex } from '../gameplay/habits';
import { homeOf } from '../gameplay/match';
import { PlayerState, ServeAction, SetChoice, SpikeAction, canTouch, isThirdTouchNext, sideSign } from '../gameplay/playerState';
import { secondsUntilServeHit, secondsUntilServeJump } from '../gameplay/serve';
import { perfectSetSpot } from '../gameplay/set';
import {
  Aim,
  SECONDS_TO_PEAK,
  approachStart,
  availableSet,
  canStillAttack,
  predictBallPassing,
  secondsSinceTakeoff,
  secondsUntilHit,
  setArrivalX,
  shotTarget,
  tipTarget,
  crossingX,
  usefulAims,
} from '../gameplay/spike';
import { BallState, BallTouch, isFootprintOverCourt } from '../physics/ballState';
import { GRAVITY, HALF_LENGTH, HALF_WIDTH, PLAYER_ACCELERATION, PLAYER_MAX_SPEED, PLAYER_RADIUS } from '../world/constants';

/**
 * A simple CPU player, for either team. Like the keyboard, it only writes commands: where to go and what to press.
 * It decides anew every frame from what is happening on the court, so there is no plan to go stale.
 * The only things it remembers are its random picks: the set for this pass, the spot for this serve, the aim of this spike
 * and how it reads the other team's set.
 */
export class CpuController {
  skill: CpuSkill = CPU_SKILL.medium;
  /** What to set, or null to pick something new for every pass. */
  setPosition: SetPosition | null = null;
  setTempo: SetTempo | null = null;
  /** Where along the baseline to serve from, in world x, or null to pick a spot for every serve. */
  serveX: number | null = null;
  /** Serves without its usual error, so every serve is a perfect one. */
  servesPerfectly = false;
  /** Always this shot when it attacks, or null to pick one. */
  fixedShot: { isTip: boolean; aim: -1 | 0 | 1 } | null = null;
  /** The shot it always blocks, if that shot is possible, or null for its own guess. */
  blockAim: -1 | 0 | 1 | null = null;
  /** Presses for the serve's hit at exactly this lead, or null for its usual timing and error. */
  serveLead: number | null = null;
  /** What it has learned about one person's attacks, or null to read every attack fresh. */
  habits: Habits | null = null;
  /** What it has learned about one person's block, or null to forget it at once. */
  blockHabits: BlockHabits | null = null;

  private planned: { pass: BallTouch; position: SetPosition; tempo: SetTempo } | null = null;
  private serving: { action: ServeAction; x: number; wait: number; type: ServeType; aim: Aim } | null = null;
  private shot: { action: SpikeAction; isTip: boolean; aim: Aim; hasLookedAgain: boolean } | null = null; // of the jump under way
  private lastTouch: BallTouch | null = null; // the touch being reacted to...
  private sinceTouch = 0;                     // ...and for how long
  /** How it reads the set it defends against. `guess` goes from the leftmost shot (0) to the rightmost (1). */
  private defense: { set: BallTouch; guess: number; errorX: number; errorZ: number; spot: THREE.Vector3 } | null = null;
  /** What it makes of the attack that began with this pass. `guess` picks the shot to block. */
  private blocking: { pass: BallTouch; isOn: boolean; guess: number; errorX: number; hold: number; jumpError: number } | null =
    null;
  /** How it misjudges this serve: to the side and in depth, from -1 to 1. */
  private serveRead: { serve: BallTouch; x: number; z: number } | null = null;
  // How far off the next presses will be, from -1 to 1. Drawn again after each press.
  private receiveError = randomError();
  private diveError = randomError();
  private swingError = randomError();
  private serveError = randomError();

  constructor(
    private readonly player: PlayerState,
    private readonly ball: BallState,
    private readonly opponents: readonly PlayerState[],
  ) {}

  update(deltaSeconds: number): void {
    const { player, ball } = this;
    this.sinceTouch = ball.lastTouch === this.lastTouch ? this.sinceTouch + deltaSeconds : 0;
    this.lastTouch = ball.lastTouch;
    if (player.action.kind === 'serve') {
      this.serve(player.action, deltaSeconds);
      return;
    }
    if (player.action.kind === 'spike') {
      this.goTo(player.position); // the jump moves the player, so this only stops the steering
      this.swing(player.action);
      return;
    }

    player.commands.isHoldingBlock = false; // unless block() says otherwise below
    if (player.celebration) {
      steerCelebration(player);
      return;
    }
    if (player.walkBack) {
      steerWalkBack(player, false);
      return;
    }
    let spot: THREE.Vector3 | null = null;
    if (ball.landing === null) {
      // A ball off the own block is received like any other: the block did not count as a touch.
      if (ball.lastTouch?.half !== player.half || ball.lastTouch.kind === 'block') spot = this.receive() ?? this.block() ?? this.defend();
      else if (player.setChoice !== null) spot = this.set(player.setChoice);
      else spot = this.attack() ?? this.freeBall();
    }
    this.goTo(spot ?? this.home());
  }

  /** Walks to a spot along the baseline, which is the aim, then tosses the ball and hits it. */
  private serve(action: ServeAction, deltaSeconds: number): void {
    const { player, ball } = this;
    if (this.serving?.action !== action) {
      const { serves, serveAngle } = this.skill;
      const type = this.servesPerfectly ? 'standing' : SERVE_TYPES[weightedIndex(SERVE_TYPES.map((each) => serves[each]), Math.random())];
      const aim = this.serveX === null && Math.random() < serveAngle ? pick([-1, 1] as const) : 0;
      this.serving = { action, x: this.serveX ?? CPU.serve.maxX * randomError(), wait: CPU.serve.holdSeconds, type, aim };
    }
    const { serving } = this;
    const spot = player.position.clone().setX(serving.x);
    this.goTo(spot);

    if (action.phase === 'hold') {
      serving.wait -= deltaSeconds;
      if (player.serveType !== serving.type) {
        player.commands.press('cycleServe'); // one press per frame, until it is the planned one
        return;
      }
      const isThere = player.position.distanceTo(spot) < CPU.closeEnough;
      if (isThere && serving.wait <= 0) player.commands.press('serve');
      return;
    }
    player.commands.moveX = serving.aim; // held until the hit, which it angles
    if (action.phase !== 'toss' || action.swing !== null) return;
    const untilJump = secondsUntilServeJump(action);
    if (untilJump !== null) {
      if (untilJump <= CPU.serve.jumpError * this.skill.serveError * this.serveError) player.commands.press('serve');
      return;
    }
    const { perfectFrom, perfectTo } = SERVE.shots[action.type].timing;
    const error = this.servesPerfectly ? 0 : this.skill.serveError * this.serveError;
    const lead = this.serveLead ?? (perfectFrom + perfectTo) / 2 + error;
    const time = secondsUntilServeHit(action, ball);
    if (time === null || time > lead) return;
    player.commands.press('serve');
    this.serveError = randomError();
  }

  /** Takes the other team's ball if it is this player's to take. */
  private receive(): THREE.Vector3 | null {
    const { ball } = this;
    if (this.isStillReacting()) return null;
    const time = secondsToFallTo(ball, RECEIVE.platform.height);
    if (time === null || time < RECEIVE.timing.tooLate || !this.isComing()) return null;

    const spot = this.underBall(time);
    this.misreadServe(spot);
    if (!this.isMine(spot, time)) return null;
    return this.play(spot, time);
  }

  /**
   * The swerve of a floating serve and the dip of a topspin one are hard to judge, so the player stands a little off:
   * to one side for a float, all around for a dip. A weaker swerve or dip fools it less. Other balls are read exactly.
   */
  private misreadServe(spot: THREE.Vector3): void {
    const { lastTouch, float, dip } = this.ball;
    if (lastTouch === null || (float === null && dip === 0)) return;
    if (this.serveRead?.serve !== lastTouch) this.serveRead = { serve: lastTouch, x: randomError(), z: randomError() };
    const { floatError, dipError } = this.skill;
    if (float) spot.x += this.serveRead.x * floatError * (float.strength / SERVE.shots.standing.floats.perfect);
    const dipShare = dip / SERVE.shots.topspin.dip;
    spot.x += this.serveRead.x * dipError * dipShare;
    spot.z += this.serveRead.z * dipError * dipShare;
  }

  private isStillReacting(): boolean {
    const touch = this.ball.lastTouch;
    if (touch?.kind !== 'spike' && touch?.kind !== 'block') return false;
    const { reactionSeconds, adapt } = this.skill;
    let seconds = reactionSeconds[touch.isTip ? 'tip' : touch.kind];
    // Against someone who tips a lot, a tip is less of a surprise.
    if (touch.isTip && this.habits !== null && touch.by === this.habits.of) {
      seconds = THREE.MathUtils.lerp(seconds, reactionSeconds.spike, adapt * this.habits.tipShare());
    }
    return this.sinceTouch < seconds;
  }

  /** How likely each aim is for the attack off this set: even, unless it is the attack of someone it has learned about. */
  private aimWeights(set: BallTouch, x: number, aims: readonly Aim[]): number[] {
    const { habits } = this;
    // The person attacks the set unless they made it.
    if (habits === null || set.half !== habits.of.half || set.by === habits.of) return aims.map(() => 1 / aims.length);
    return habits.aimWeights(x, aims, this.skill.adapt);
  }

  /** Waits at the net during the other team's pass, then lines up with one of the shots and jumps with the spiker. */
  private block(): THREE.Vector3 | null {
    const { player, ball } = this;
    const touch = ball.lastTouch;
    if (player.role !== 'setter' || touch === null || !isBlockTime(player, ball)) return null;
    if (touch.kind === 'receive' ? touch.number !== 1 : touch.kind !== 'set') return null;

    if (this.blocking === null || (touch.kind === 'receive' && this.blocking.pass !== touch)) {
      const { hold } = CPU.block;
      const { chance, lineUpError, jumpError } = this.skill.block;
      this.blocking = {
        pass: touch,
        isOn: Math.random() < chance,
        guess: Math.random(),
        errorX: lineUpError * randomError(),
        hold: hold.aim + hold.error * randomError(),
        jumpError: jumpError * randomError(),
      };
    }
    const { isOn, guess, errorX, hold, jumpError } = this.blocking;
    const isLoading = player.action.kind === 'block' && player.action.phase === 'load';
    if (!isLoading && (!isOn || this.isTeammateAtNet())) return null;

    const spot = new THREE.Vector3(0, 0, sideSign(player.half) * CPU.block.netDistance);
    const x = setArrivalX(ball);
    const untilHit = secondsToFallTo(ball, SET.target.height);
    if (x === null || untilHit === null) return spot; // not set yet, or too late: a loaded jump goes off now

    const aims = usefulAims(x);
    const aim =
      this.blockAim !== null && aims.includes(this.blockAim) ? this.blockAim : aims[weightedIndex(this.aimWeights(touch, x, aims), guess)];
    const side = HALF_WIDTH - PLAYER_RADIUS;
    spot.x = THREE.MathUtils.clamp(crossingX(x, shotTarget(touch.half, x, aim)) + errorX, -side, side);

    const riseSeconds = Math.sqrt((2 * BLOCK.jumpHeight) / GRAVITY);
    const untilJump = untilHit + CPU.block.spikeSeconds - riseSeconds + jumpError;
    if (isLoading) {
      player.commands.isHoldingBlock = untilJump > 0;
      return spot;
    }
    const isLinedUp = Math.abs(player.position.x - spot.x) <= CPU.block.lineUpRange;
    const isSpikeComing = this.opponents.some(({ action }) => action.kind === 'spike');
    if (player.action.kind === 'free' && isSpikeComing && isLinedUp && untilJump > 0 && untilJump <= hold) {
      player.commands.press('block');
      player.commands.isHoldingBlock = true;
    }
    return spot;
  }

  private isTeammateAtNet(): boolean {
    const { teammate } = this.player;
    if (teammate === null) return false;
    return teammate.action.kind === 'block' || teammate.position.z * sideSign(teammate.half) <= BLOCK.maxStartDistance;
  }

  /** Waits where the other team's set may be spiked to, and holds that spot until the spike has been read. */
  private defend(): THREE.Vector3 | null {
    const { ball } = this;
    const touch = ball.lastTouch;
    if (touch?.kind === 'spike' || (touch?.kind === 'block' && this.isStillReacting())) return this.defense?.spot ?? null;
    const x = setArrivalX(ball);
    if (touch === null || x === null) return null;

    if (this.defense?.set !== touch) {
      const { readError } = this.skill;
      this.defense = {
        set: touch,
        guess: Math.random(),
        errorX: readError * randomError(),
        errorZ: readError * randomError(),
        spot: this.home(),
      };
    }
    const { guess, errorX, errorZ, spot } = this.defense;
    const shots = this.shotsToCover(touch, x);
    const weights = this.aimWeights(touch, x, shots.map(({ aim }) => aim));
    spot.set(0, 0, 0);
    shots.forEach((shot, i) => spot.addScaledVector(shot.spot, weights[i]));
    spot.lerp(shots[weightedIndex(weights, guess)].spot, CPU.defense.commit);
    // Off by the error, but never further than a player may go.
    const sign = sideSign(this.player.half);
    const { clamp } = THREE.MathUtils;
    const depth = clamp((spot.z + errorZ) * sign, PLAYER_RADIUS, HALF_LENGTH - PLAYER_RADIUS);
    const side = HALF_WIDTH - PLAYER_RADIUS;
    return spot.set(clamp(spot.x + errorX, -side, side), 0, depth * sign);
  }

  /** The shots that are this player's, from left to right. A blocker takes some away, otherwise the two share the court. */
  private shotsToCover(set: BallTouch, x: number): { aim: Aim; spot: THREE.Vector3 }[] {
    const { player } = this;
    const { teammate } = player;
    const shots = usefulAims(x)
      .map((aim) => ({ aim, target: shotTarget(set.half, x, aim) }))
      .map(({ aim, target }) => ({ aim, spot: new THREE.Vector3(target.x, 0, target.z) }))
      .sort((a, b) => a.spot.x - b.spot.x);
    if (teammate === null) return shots;

    if (this.isTeammateAtNet()) {
      const open = shots.filter(({ spot }) => Math.abs(crossingX(x, spot) - teammate.position.x) > BLOCK.maxReach);
      return open.length > 0 ? open : shots;
    }
    const half = Math.ceil(shots.length / 2); // three shots: both lean toward the middle one
    return player.position.x < teammate.position.x ? shots.slice(0, half) : shots.slice(-half);
  }

  /** The third touch when there is nothing to spike: gets it over the net. */
  private freeBall(): THREE.Vector3 | null {
    const { player, ball } = this;
    return isThirdTouchNext(player, ball) && canTouch(player, ball) ? this.bump() : null;
  }

  /** Plays the teammate's ball off the platform, wherever it comes down. */
  private bump(): THREE.Vector3 | null {
    const time = secondsToFallTo(this.ball, RECEIVE.platform.height);
    if (time === null || time < RECEIVE.timing.tooLate) return null;
    return this.play(this.underBall(time), time);
  }

  /** Goes to the ball and plays it: standing if there is time to get there, otherwise with a dive. */
  private play(spot: THREE.Vector3, time: number): THREE.Vector3 {
    const short = this.player.position.distanceTo(spot) - this.runIn(spot, time);
    if (short > CPU.dive.standingReach) return this.diveOnTime() ?? spot;
    this.bumpOnTime(spot, time);
    return spot;
  }

  /** How far this player gets toward a spot in that time, from the speed it has now. */
  private runIn(spot: THREE.Vector3, seconds: number): number {
    const { position, velocity } = this.player;
    const speed = spot.clone().sub(position).setY(0).normalize().dot(velocity);
    const speedingUp = THREE.MathUtils.clamp((PLAYER_MAX_SPEED - speed) / PLAYER_ACCELERATION, 0, Math.max(seconds, 0));
    const run = speed * speedingUp + 0.5 * PLAYER_ACCELERATION * speedingUp * speedingUp;
    return run + PLAYER_MAX_SPEED * Math.max(seconds - speedingUp, 0);
  }

  /** Dives when the ball is about to come down, if there is hope. Returns the way to go on the frame it does. */
  private diveOnTime(): THREE.Vector3 | null {
    const { player, ball } = this;
    const time = secondsToFallTo(ball, DIVE.platform.full.height);
    if (player.action.kind !== 'free' && player.action.kind !== 'set') return null;
    if (time === null || time <= 0 || time > CPU.dive.lead + this.skill.diveError * this.diveError) return null;

    const target = ball.position.clone().addScaledVector(ball.velocity, time).setY(0);
    const way = target.clone().sub(player.position).setY(0);
    const speed = way.clone().normalize().dot(player.velocity) + DIVE.push;
    const reach = speed * time + divePlatformAt(time).forward + DIVE.maxReach;
    const distance = way.length();
    const isTheirs = player.teammate !== null && player.teammate.position.distanceTo(target) < distance;
    if (isTheirs || distance > reach * this.skill.diveReach + CPU.dive.hope) return null;
    player.commands.press('dive');
    this.diveError = randomError();
    return target;
  }

  /** Where to stand so that the ball comes down onto the platform, looking back along its flight. */
  private underBall(time: number): THREE.Vector3 {
    const { ball } = this;
    const along = new THREE.Vector3(ball.velocity.x, 0, ball.velocity.z).normalize();
    return ball.position
      .clone()
      .addScaledVector(ball.velocity, time)
      .addScaledVector(along, RECEIVE.platform.forward)
      .setY(0);
  }

  private bumpOnTime(spot: THREE.Vector3, time: number): void {
    const { player } = this;
    const lead = CPU.receiveLead + this.skill.receiveError * this.receiveError;
    const isClose = player.position.distanceTo(spot) <= RECEIVE.maxReach;
    if (player.action.kind !== 'free' || !isClose || time > lead) return;
    player.commands.press('receive');
    this.receiveError = randomError();
  }

  /** Flying toward this player's baseline and about to land in. A ball going out is left alone. */
  private isComing(): boolean {
    const { player, ball } = this;
    const sign = sideSign(player.half);
    if (ball.velocity.z * sign < CPU.minIncomingSpeed) return false;
    const landing = predictLanding(ball);
    return landing !== null && landing.z * sign > 0 && isFootprintOverCourt(landing.x, landing.z, ball.radius);
  }

  /** The spiker's, unless the setter got there first. A setter only helps when the spiker cannot make it. */
  private isMine(spot: THREE.Vector3, time: number): boolean {
    const { player } = this;
    if (player.teammate === null) return false; // nobody to pass to
    const theirDistance = player.teammate.position.distanceTo(spot);
    if (player.role === 'setter') return !canArrive(theirDistance, time);
    return theirDistance >= CPU.claimRadius || theirDistance >= player.position.distanceTo(spot);
  }

  /** Gets under the pass and chooses the set. The set itself happens by being there. */
  private set(setChoice: SetChoice): THREE.Vector3 | null {
    const { player, ball } = this;
    const { commands } = player;

    if (!setChoice.isFixed) {
      if (this.planned?.pass !== setChoice.pass) {
        this.planned = { pass: setChoice.pass, ...this.planSet() };
      }
      // One press per frame each, until the choice is the planned one.
      if (setChoice.position !== this.planned.position) commands.press('cyclePosition');
      if (setChoice.tempo !== this.planned.tempo) commands.press('cycleTempo');
    }
    if (ball.phase === 'guided') return player.position; // in the hands
    // A pass too far off to set can still be kept up with the platform, which meets it later and lower.
    const spot = perfectSetSpot(player, ball);
    const time = secondsToFallTo(ball, SET.hands.height) ?? 0;
    if (spot !== null && canArrive(player.position.distanceTo(spot), time)) return spot;
    return this.bump() ?? player.position;
  }

  /**
   * A set the spiker can still get to: one whose approach can start on time from where the spiker is now.
   * If none can, the slow one to the nearest position, which gives the most time.
   */
  private planSet(): { position: SetPosition; tempo: SetTempo } {
    const { player, ball } = this;
    const spiker = player.teammate;
    const untilHands = secondsToFallTo(ball, SET.hands.height);
    const options = SET_POSITIONS.filter((position) => this.setPosition === null || position === this.setPosition).flatMap(
      (position) => SET_TEMPOS.filter((tempo) => this.setTempo === null || tempo === this.setTempo).map((tempo) => ({ position, tempo })),
    );
    if (spiker === null || untilHands === null) return pick(options);

    const distanceTo = (option: { position: SetPosition; tempo: SetTempo }) =>
      spiker.position.distanceTo(approachStart(spiker, option));
    const reachable = options.filter((option) => {
      const { tempo } = option;
      const untilApproach =
        untilHands + SET.contactSeconds + SET.flightSeconds[tempo] - SPIKE.groundSeconds[tempo] - SECONDS_TO_PEAK;
      return canArrive(distanceTo(option), untilApproach - CPU.setMargin);
    });
    if (reachable.length > 0) {
      // From where the other team's block has come least, if it has learned that.
      const { blockHabits } = this;
      if (blockHabits === null || Math.random() >= this.skill.blockAdapt) return pick(reachable);
      const chances = reachable.map((option) => 1 - blockHabits.chanceAt(approachStart(spiker, option).x));
      const total = chances.reduce((sum, chance) => sum + chance, 0);
      return reachable[weightedIndex(chances.map((chance) => chance / total), Math.random())];
    }
    const slow = options.filter(({ tempo }) => tempo === 'slow');
    const slowest = slow.length > 0 ? slow : options;
    return slowest.reduce((best, option) => (distanceTo(option) < distanceTo(best) ? option : best));
  }

  /** Waits on the spiking line in front of the chosen position, and starts the approach on time. */
  private attack(): THREE.Vector3 | null {
    const { player, ball } = this;
    const choice = availableSet(player, ball);
    if (choice === null || !canStillAttack(player, ball)) return null;

    const isSetComing = ball.lastTouch?.kind === 'set' || player.teammate?.action.kind === 'set';
    const untilHit = isSetComing ? secondsUntilHit(player, ball, choice) : null;
    const approachSeconds = SPIKE.groundSeconds[choice.tempo] + SECONDS_TO_PEAK;
    const isTime = untilHit !== null && untilHit <= approachSeconds && untilHit > SECONDS_TO_PEAK;
    if (isTime && player.action.kind === 'free') player.commands.press('spike');

    return approachStart(player, choice);
  }

  /** The second press, in the air: hits when the ball is about to reach the hand. */
  private swing(action: SpikeAction): void {
    const { player, ball } = this;
    if (secondsSinceTakeoff(action) < 0 || ball.lastTouch?.kind !== 'set') return;
    // The shot is picked at takeoff and the aim held from then on, so the shoulders show it during the jump.
    if (this.shot?.action !== action) {
      const shot =
        this.fixedShot ??
        (Math.random() < this.skill.shotSense ? this.openShot(false) : { isTip: false, aim: pick(usefulAims(this.hitX())) });
      this.shot = { action, ...shot, hasLookedAgain: this.fixedShot !== null };
    }
    player.commands.moveX = this.shot.aim; // held until the hand meets the ball
    if (action.swing !== null) return;
    const { perfectFrom, perfectTo } = SPIKE.timing[action.tempo];
    const lead = (perfectFrom + perfectTo) / 2 + this.skill.swingError * this.swingError;
    const { arrival } = predictBallPassing(player, action, ball);
    if (!this.shot.hasLookedAgain && arrival <= lead + CPU.shot.lookAgainSeconds) {
      this.shot.hasLookedAgain = true;
      const isIntoHands = !this.shot.isTip && this.blockersOf(this.shot.aim, true).length > 0;
      if (isIntoHands && Math.random() < this.skill.blockRead) Object.assign(this.shot, this.openShot(true));
    }
    if (arrival > lead) return;
    this.watchBlock();
    player.commands.press(this.shot.isTip ? 'tip' : 'spike');
    this.swingError = randomError();
  }

  /** Where along the net it will meet the set, which is still moving sideways while it jumps. */
  private hitX(): number {
    return setArrivalX(this.ball) ?? this.ball.position.x;
  }

  /** Who has their hands, or could soon have them, where a spike with this aim crosses the net. */
  private blockersOf(aim: Aim, isLate: boolean): PlayerState[] {
    const { player, opponents } = this;
    const x = this.hitX();
    const crossing = crossingX(x, shotTarget(player.half, x, aim));
    return opponents.filter((o) => {
      const isAtNet = o.action.kind === 'block' || (!isLate && o.position.z * sideSign(o.half) <= BLOCK.maxStartDistance);
      return isAtNet && Math.abs(crossing - o.position.x) <= BLOCK.maxReach;
    });
  }

  /** Remembers which shot the person at the net took away from this attack. */
  private watchBlock(): void {
    const { blockHabits, player } = this;
    if (blockHabits === null) return;
    const { of } = blockHabits;
    const x = this.hitX();
    const distanceTo = (aim: Aim): number => Math.abs(crossingX(x, shotTarget(player.half, x, aim)) - of.position.x);
    const nearest = usefulAims(x).reduce((best, aim) => (distanceTo(aim) < distanceTo(best) ? aim : best));
    blockHabits.record(x, of.action.kind === 'block' && distanceTo(nearest) <= BLOCK.maxReach ? nearest : null);
  }

  /**
   * The spike or tip that lands furthest from the other team, and not in a blocker's hands. At takeoff the blocker can
   * still move, so where they usually go counts too. The last look, with `isLate`, only sees who is really up.
   */
  private openShot(isLate: boolean): { isTip: boolean; aim: Aim } {
    const { player, opponents } = this;
    const x = this.hitX();
    let best = { isTip: false, aim: pick(usefulAims(x)) };
    let bestScore = -Infinity;
    for (const isTip of [false, true]) {
      for (const aim of usefulAims(x)) {
        const target = isTip ? tipTarget(player.half, x, aim) : shotTarget(player.half, x, aim);
        if (!isTip && this.blockersOf(aim, isLate).length > 0) continue;
        const open = Math.min(...opponents.map((o) => Math.hypot(o.position.x - target.x, o.position.z - target.z)));
        const expected = isTip || isLate ? 0 : this.skill.blockAdapt * (this.blockHabits?.chanceOf(x, aim) ?? 0);
        const score = (isTip ? open * CPU.shot.tipWeight : open) * (1 - expected);
        if (score > bestScore) [best, bestScore] = [{ isTip, aim }, score];
      }
    }
    return best;
  }

  private home(): THREE.Vector3 {
    const { x, z } = homeOf(this.player);
    return new THREE.Vector3(x, 0, z);
  }

  /** Steers toward a spot and slows down in time to stop there. */
  private goTo(spot: THREE.Vector3): void {
    const { commands, position } = this.player;
    const way = new THREE.Vector3(spot.x - position.x, 0, spot.z - position.z);
    const distance = way.length();
    if (distance < CPU.closeEnough) way.set(0, 0, 0);
    else way.setLength(Math.min((distance * CPU.arriveRate) / PLAYER_MAX_SPEED, 1));
    commands.moveX = way.x;
    commands.moveZ = way.z;
  }
}

function canArrive(distance: number, seconds: number): boolean {
  return distance - CPU.lungeReach <= PLAYER_MAX_SPEED * seconds;
}

function pick<T>(options: readonly T[]): T {
  return options[Math.floor(Math.random() * options.length)];
}

function randomError(): number {
  return Math.random() * 2 - 1;
}
