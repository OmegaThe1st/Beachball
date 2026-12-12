import { createScene } from './core/scene';
import { GameCamera } from './core/gameCamera';
import { GameClock } from './core/gameClock';
import { startGameLoop } from './core/gameLoop';
import { createCourt } from './world/court';
import { PlayerVisual } from './entities/player';
import { KeyboardInput } from './input/keyboard';
import { HumanController } from './input/humanController';
import { createPlayerState } from './gameplay/playerState';
import { updatePlayerMovement } from './systems/playerMovement';
import { updatePlayerFacing } from './systems/playerFacing';
import { createBallMesh, syncBallVisual } from './entities/ball';
import { createBallState } from './physics/ballState';
import { stepBall } from './physics/ballPhysics';
import { installBallDebug } from './debug/ballDebug';
import { installPlayerDebug } from './debug/playerDebug';
import { installViewDebug } from './debug/viewDebug';
import { AI_START_Z, BALL_RADIUS, COLORS, HUMAN_START_Z } from './world/constants';

const container = document.getElementById('app');
if (!container) throw new Error('Missing #app element in index.html');

// Setup
const { scene, renderer } = createScene(container);
const gameCamera = new GameCamera(container.clientWidth / container.clientHeight);
const clock = new GameClock();

scene.add(createCourt());

// Players: the state (the "passport") is what the game uses, the visual (the "photo") only draws it.
// Nobody gives the opponent commands yet, so it stands still and watches the ball.
const human = createPlayerState('human', 'spiker', 0, HUMAN_START_Z);
const opponent = createPlayerState('ai', 'spiker', 0, AI_START_Z);
const players = [
  { state: human, visual: new PlayerVisual(COLORS.human) },
  { state: opponent, visual: new PlayerVisual(COLORS.ai) },
];
for (const { visual } of players) scene.add(visual.object);

// Ball: physics state and a separate mesh that only reads it.
// It starts above the human's half and simply drops, so you can see gravity and settling on load.
const ballState = createBallState({ x: 0, y: 1.5, z: 6 }, BALL_RADIUS);
const ballMesh = createBallMesh(BALL_RADIUS);
scene.add(ballMesh);

const input = new KeyboardInput();
const humanController = new HumanController(human, input);

installBallDebug(ballState, clock); // temporary test controls
installPlayerDebug(human, clock); // temporary readout
const viewDebug = installViewDebug(gameCamera.camera); // temporary camera comparison

// Resize: update the renderer and the camera's shape so nothing stretches.
window.addEventListener('resize', () => {
  const width = container.clientWidth;
  const height = container.clientHeight;
  renderer.setSize(width, height);
  gameCamera.resize(width / height);
  viewDebug.resize(width / height);
});

// Loop
startGameLoop(
  (realDeltaSeconds) => {
    const deltaSeconds = clock.tick(realDeltaSeconds); // game time: everything below uses this

    // Order matters: controllers write commands, then players act on them, then the ball moves,
    // and the visuals copy the result.
    humanController.update();
    for (const { state } of players) {
      updatePlayerMovement(state, deltaSeconds);
      updatePlayerFacing(state, ballState, deltaSeconds);
    }
    stepBall(ballState, deltaSeconds);

    for (const { state, visual } of players) visual.update(state, ballState.position, deltaSeconds);
    syncBallVisual(ballMesh, ballState, deltaSeconds);
    gameCamera.update(human, ballState, deltaSeconds);

    for (const { state } of players) state.commands.endFrame(deltaSeconds);
    input.endFrame(); // clear "just pressed / just released" for the next frame
  },
  () => renderer.render(scene, viewDebug.activeCamera()),
);
