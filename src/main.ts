import { createScene } from './core/scene';
import { GameCamera } from './core/gameCamera';
import { GameClock } from './core/gameClock';
import { startGameLoop } from './core/gameLoop';
import { createCourt } from './world/court';
import { PlayerVisual } from './entities/player';
import { KeyboardInput } from './input/keyboard';
import { HumanController } from './input/humanController';
import { RECEIVE, SET } from './gameplay/actionConfig';
import { updatePlayerActions } from './gameplay/playerActions';
import { ContactEvent, PlayerState, createPlayerState } from './gameplay/playerState';
import { updatePlayerMovement } from './systems/playerMovement';
import { updatePlayerFacing } from './systems/playerFacing';
import { BallVisual } from './entities/ball';
import { ContactEffects } from './effects/contactEffects';
import { LandingMarker } from './effects/landingMarker';
import { ContactPopup } from './ui/contactPopup';
import { SetChoicePanel } from './ui/setChoicePanel';
import { createBallState } from './physics/ballState';
import { stepBall } from './physics/ballPhysics';
import { installBallDebug } from './debug/ballDebug';
import { installPlayerDebug } from './debug/playerDebug';
import { installSpikeDebug } from './debug/spikeDebug';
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
const human = createPlayerState('human', 'setter', 0, HUMAN_START_Z);
// The teammate stands where passes to the setter come down. It has no controller yet: it sets when the
// human is the spiker (a set needs no key) and is hidden otherwise (see debug/spikeDebug.ts).
const teammate = createPlayerState('human', 'spiker', 0, RECEIVE.target.netDistance + SET.hands.forward);
human.teammate = teammate;
teammate.teammate = human;
const teammateVisual = new PlayerVisual(COLORS.human);
const opponent = createPlayerState('ai', 'spiker', 0, AI_START_Z);
const players = [
  { state: human, visual: new PlayerVisual(COLORS.human) },
  { state: teammate, visual: teammateVisual },
  { state: opponent, visual: new PlayerVisual(COLORS.ai) },
];
for (const { visual } of players) scene.add(visual.object);

// Ball: physics state and a separate visual that only reads it.
// It starts above the human's half and simply drops, so you can see gravity and settling on load.
const ballState = createBallState({ x: 0, y: 1.5, z: 6 }, BALL_RADIUS);
const ballVisual = new BallVisual(BALL_RADIUS);
const landingMarker = new LandingMarker();
const contactEffects = new ContactEffects();
const contactPopup = new ContactPopup(container);
const setChoicePanel = new SetChoicePanel();
scene.add(ballVisual.object, landingMarker.object, contactEffects.object);

/** Everything the player sees and feels when the ball is hit. Cleaner contacts hit harder; a set is soft. */
function showContact(player: PlayerState, contact: ContactEvent): void {
  contactPopup.show(contact);
  if (contact.kind === 'set') {
    ballVisual.squash(ballState.velocity, 0.12);
    return;
  }
  if (contact.kind === 'spike') {
    clock.hold(0.03 + 0.06 * contact.quality);
    ballVisual.squash(ballState.velocity, 0.2 + 0.28 * contact.quality);
    contactEffects.flash(contact.position, contact.quality);
    return;
  }
  clock.hold(0.02 + 0.035 * contact.quality);
  ballVisual.squash(ballState.velocity, 0.2 + 0.2 * contact.quality);
  contactEffects.flash(contact.position, contact.quality);
  contactEffects.kickSand(player.position, contact.quality);
}

const input = new KeyboardInput();
const humanController = new HumanController(human, input);

installBallDebug(ballState, clock); // temporary test controls
installPlayerDebug(human, clock); // temporary readout
installSpikeDebug(human, teammate, teammateVisual.object, ballState); // temporary practice setter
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
    let isSpiked = false;
    for (const { state } of players) {
      const contact = updatePlayerActions(state, ballState, deltaSeconds);
      if (contact) showContact(state, contact);
      if (contact?.kind === 'spike') isSpiked = true;
      updatePlayerMovement(state, deltaSeconds);
      updatePlayerFacing(state, ballState, deltaSeconds);
    }
    // A spiked ball leaves on the next frame, so the hit pause shows it on the hand and not already far away.
    if (!isSpiked) stepBall(ballState, deltaSeconds);

    for (const { state, visual } of players) visual.update(state, ballState.position, deltaSeconds);
    ballVisual.update(ballState, deltaSeconds);
    landingMarker.update(ballState, human, deltaSeconds);
    gameCamera.update(human, ballState, deltaSeconds);
    contactEffects.update(gameCamera.camera, deltaSeconds);
    contactPopup.update(gameCamera.camera, deltaSeconds);
    setChoicePanel.update(human, deltaSeconds);

    for (const { state } of players) state.commands.endFrame(deltaSeconds);
    input.endFrame(); // clear "just pressed / just released" for the next frame
  },
  () => renderer.render(scene, viewDebug.activeCamera()),
);
