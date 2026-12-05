import { createScene } from './core/scene';
import { applyFrustum, createCamera } from './core/camera';
import { startGameLoop } from './core/gameLoop';
import { createCourt } from './world/court';
import { createPlayer } from './entities/player';
import { KeyboardInput } from './input/keyboard';
import { PlayerMovement } from './systems/playerMovement';
import { AI_START_Z, COLORS, HUMAN_START_Z } from './world/constants';

const container = document.getElementById('app');
if (!container) throw new Error('Missing #app element in index.html');

// Setup
const { scene, renderer } = createScene(container);
const camera = createCamera(container.clientWidth / container.clientHeight);

scene.add(createCourt());

const human = createPlayer(COLORS.human, 0, HUMAN_START_Z);
const aiOpponent = createPlayer(COLORS.ai, 0, AI_START_Z); // stays still in Milestone 1
scene.add(human, aiOpponent);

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
  (deltaSeconds) => humanMovement.update(deltaSeconds),
  () => renderer.render(scene, camera),
);
