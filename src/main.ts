import { createScene } from './core/scene';
import { applyFrustum, createCamera } from './core/camera';
import { startGameLoop } from './core/gameLoop';
import { createCourt } from './world/court';
import { createPlayer } from './entities/player';
import { KeyboardInput } from './input/keyboard';
import { PlayerMovement } from './systems/playerMovement';
import { createBallMesh, syncBallVisual } from './entities/ball';
import { createBallState } from './physics/ballState';
import { stepBall } from './physics/ballPhysics';
import { installBallDebug } from './debug/ballDebug';
import { installActionDebug } from './debug/actionDebug';
import { ActionSystem } from './gameplay/actionSystem';
import { createPlayerState } from './gameplay/playerState';
import { TimingMeterView } from './ui/timingMeterView';
import * as THREE from 'three';
import { AI_START_Z, BALL_RADIUS, COLORS, HUMAN_START_Z, PLAYER_HEIGHT } from './world/constants';

const container = document.getElementById('app');
if (!container) throw new Error('Missing #app element in index.html');

// Setup
const { scene, renderer } = createScene(container);
const camera = createCamera(container.clientWidth / container.clientHeight);

scene.add(createCourt());

const human = createPlayer(COLORS.human, 0, HUMAN_START_Z);
const aiOpponent = createPlayer(COLORS.ai, 0, AI_START_Z); // stays still in Milestone 1
aiOpponent.rotation.y = Math.PI; // the AI placeholder faces the human (+Z), so its visor points at the net side
scene.add(human, aiOpponent);

// Ball: physics state (the "passport") and a separate mesh (the "photo") that only reads it.
// It starts above the human's half and simply drops, so you can see gravity and settling on load.
const ballState = createBallState({ x: 0, y: 1.5, z: 6 }, BALL_RADIUS);
const ballMesh = createBallMesh(BALL_RADIUS);
scene.add(ballMesh);
// Human player action state is created first so the debug receive presets can aim at the player.
const humanState = createPlayerState(human, 'human');
const ballDebug = installBallDebug(ballState, humanState); // temporary test controls

const input = new KeyboardInput();

// Human player: the system that runs the actions (humanState holds facing, jump, current action).
const actionSystem = new ActionSystem(humanState, ballState, input);
const humanMovement = new PlayerMovement(human, input, humanState.movement);
const meterView = new TimingMeterView();
installActionDebug(scene, actionSystem); // temporary test tools

// Where the meter floats: the screen position just above the human's head.
const headPoint = new THREE.Vector3();
function updateMeter(): void {
  const display = actionSystem.getMeterDisplay();
  const lift = display ? display.lift : 0;
  headPoint.set(human.position.x, humanState.jumpHeight + PLAYER_HEIGHT + lift, human.position.z).project(camera);
  const rect = renderer.domElement.getBoundingClientRect();
  const anchor = {
    x: rect.left + ((headPoint.x + 1) / 2) * rect.width,
    y: rect.top + ((1 - headPoint.y) / 2) * rect.height,
  };
  // An orthographic camera shows (top - bottom) world units across the full canvas height.
  const pixelsPerUnit = rect.height / (camera.top - camera.bottom);
  meterView.render(display, anchor, pixelsPerUnit);
}

// Resize: update the renderer and the camera's visible box so nothing stretches.
window.addEventListener('resize', () => {
  const width = container.clientWidth;
  const height = container.clientHeight;
  renderer.setSize(width, height);
  applyFrustum(camera, width / height);
});

// Loop
startGameLoop(
  (deltaSeconds) => {
    // Order matters: actions read input and may change the ball's velocity; movement then moves
    // the player; the ball is stepped last so it uses any velocity an action just gave it.
    actionSystem.update(deltaSeconds);
    humanMovement.update(deltaSeconds);

    const ballDeltaSeconds = ballDebug.scaleDelta(deltaSeconds);
    stepBall(ballState, ballDeltaSeconds);
    syncBallVisual(ballMesh, ballState, ballDeltaSeconds);

    input.endFrame(); // clear "just pressed / just released" for the next frame
  },
  () => {
    updateMeter();
    renderer.render(scene, camera);
  },
);
