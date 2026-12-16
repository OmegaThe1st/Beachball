// TEMPORARY: installs every debug tool. main.ts loads this file only on the dev server, so none of it is in the
// public build. Delete it together with the other debug files.
import * as THREE from 'three';
import { GameClock } from '../core/gameClock';
import { Habits } from '../gameplay/habits';
import { PlayerState } from '../gameplay/playerState';
import { CpuController } from '../input/cpuController';
import { BallState } from '../physics/ballState';
import { installBallDebug } from './ballDebug';
import { setDebugActive } from './debugMode';
import { installHabitsDebug } from './habitsDebug';
import { installPlayerDebug } from './playerDebug';
import { installSpikeDebug } from './spikeDebug';
import { ViewDebug, installViewDebug } from './viewDebug';

export interface DebugTools {
  /** The tools only work in practice mode. */
  setActive(active: boolean): void;
  view: ViewDebug;
}

export interface DebugWorld {
  ball: BallState;
  clock: GameClock;
  human: PlayerState;
  opponent: PlayerState;
  opponentController: CpuController;
  setters: CpuController[];
  habits: Habits;
  camera: THREE.PerspectiveCamera;
}

export function installDebug(world: DebugWorld): DebugTools {
  installBallDebug(world.ball, world.clock, world.opponent, world.opponentController); // test controls
  installPlayerDebug(world.human, world.clock, world.ball); // readout
  installSpikeDebug(world.human, world.setters, world.ball); // choice of practice sets
  installHabitsDebug(world.habits); // readout
  return { setActive: setDebugActive, view: installViewDebug(world.camera) }; // camera comparison
}
