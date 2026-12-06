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
import { AI_START_Z, BALL_RADIUS, COLORS, HUMAN_START_Z } from './world/constants';

const container = document.getElementById('app');
if (!container) throw new Error('Missing #app element in index.html');

// Setup
const { scene, renderer } = createScene(container);
const camera = createCamera(container.clientWidth / container.clientHeight);

scene.add(createCourt());

const human = createPlayer(COLORS.human, 0, HUMAN_START_Z);
const aiOpponent = createPlayer(COLORS.ai, 0, AI_START_Z); // stays still in Milestone 1
scene.add(human, aiOpponent);

// Ball: physics state (the "passport") and a separate mesh (the "photo") that only reads it.
// It starts above the human's half and simply drops, so you can see gravity and settling on load.
const ballState = createBallState({ x: 0, y: 1.5, z: 6 }, BALL_RADIUS);
const ballMesh = createBallMesh(BALL_RADIUS);
scene.add(ballMesh);
const ballDebug = installBallDebug(ballState); // temporary test controls

const input = new KeyboardInput();
const humanMovement = new PlayerMovement(human, input);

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
    humanMovement.update(deltaSeconds);

    const ballDeltaSeconds = ballDebug.scaleDelta(deltaSeconds);
    stepBall(ballState, ballDeltaSeconds);
    syncBallVisual(ballMesh, ballState, ballDeltaSeconds);
  },
  () => renderer.render(scene, camera),
);
