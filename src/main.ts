import type { Camera } from 'three';
import { createScene } from './core/scene';
import { Graphics } from './core/graphics';
import { GameCamera } from './core/gameCamera';
import { ShowcaseCamera } from './core/showcaseCamera';
import { MenuShowcase } from './gameplay/menuShowcase';
import { ShowcaseDrag } from './ui/showcaseDrag';
import { LoadingScreen } from './ui/loadingScreen';
import { OnlineGuest, OnlineHost, OnlineSession } from './net/online';
import { GuestGame, HostGame } from './net/onlineGame';
import { watchPlayerCount } from './net/presence';
import type { LobbyView } from './ui/onlinePanel';
import { GameClock } from './core/gameClock';
import { startGameLoop } from './core/gameLoop';
import { createCourt } from './world/court';
import { Scenery } from './world/scenery';
import { PlayerVisual } from './entities/player';
import { KeyboardInput } from './input/keyboard';
import { HumanController } from './input/humanController';
import { CpuController } from './input/cpuController';
import { CPU, CPU_SKILL, SERVE_TYPES, ServeType, TUTORIAL, TUTORIAL_BLOCKER_SKILL, TUTORIAL_CPU_SKILL } from './gameplay/actionConfig';
import { isLandingDive } from './gameplay/dive';
import { BlockHabits, Habits } from './gameplay/habits';
import { Match } from './gameplay/match';
import { Tutorial } from './gameplay/tutorial';
import { updatePlayerActions } from './gameplay/playerActions';
import { ContactEvent, PlayerRole, PlayerState, createPlayerState, setRole } from './gameplay/playerState';
import { aimOf } from './gameplay/spike';
import { updatePlayerMovement } from './systems/playerMovement';
import { updatePlayerFacing } from './systems/playerFacing';
import { separateTeammates } from './systems/playerSeparation';
import { BallVisual } from './entities/ball';
import { GameSounds } from './audio/gameSounds';
import { AttackGuide } from './effects/attackGuide';
import { ContactEffects } from './effects/contactEffects';
import { LandingMarker } from './effects/landingMarker';
import { TutorialMarker } from './effects/tutorialMarker';
import { ChoiceLabel } from './ui/choiceLabel';
import { ContactPopup } from './ui/contactPopup';
import { KeyHints } from './ui/keyHints';
import { GameMode, Menu } from './ui/menu';
import { createMatchSummary } from './ui/matchSummary';
import { Scoreboard, TEAMS } from './ui/scoreboard';
import { SetChoicePanel } from './ui/setChoicePanel';
import { TutorialPanel } from './ui/tutorialPanel';
import { ScreenFade } from './ui/screenFade';
import { TimingLabel } from './ui/timingLabel';
import { createSoundControl } from './ui/soundControl';
import { createGraphicsControl } from './ui/graphicsControl';
import { PerformanceDisplay } from './ui/performanceDisplay';
import { createBallState } from './physics/ballState';
import { stepBall } from './physics/ballPhysics';
import type { DebugTools } from './debug/installDebug';
import { createFullscreenButton } from './ui/fullscreenButton';
import { BALL_RADIUS, COLORS } from './world/constants';

const container = document.getElementById('app');
if (!container) throw new Error('Missing #app element in index.html');

// Setup
const { scene, renderer, sun } = createScene(container);
const gameCamera = new GameCamera(container.clientWidth / container.clientHeight);
const showcaseCamera = new ShowcaseCamera(container.clientWidth / container.clientHeight);
const clock = new GameClock();

const scenery = new Scenery();
scene.add(createCourt(), scenery.object);
const graphics = new Graphics(renderer, sun, scenery.crowd.object);

// Players: the state (the "passport") is what the game uses, the visual (the "photo") only draws it.
const { setter: setterHome, spiker: spikerHome } = CPU.home;
const human = createPlayerState('human', 'setter', setterHome.x, setterHome.netDistance);
const teammate = createPlayerState('human', 'spiker', spikerHome.x, spikerHome.netDistance);
human.teammate = teammate;
teammate.teammate = human;
const opponent = createPlayerState('ai', 'spiker', -spikerHome.x, -spikerHome.netDistance);
const opponentSetter = createPlayerState('ai', 'setter', -setterHome.x, -setterHome.netDistance);
opponent.teammate = opponentSetter;
opponentSetter.teammate = opponent;
const players = [
  { state: human, visual: new PlayerVisual(COLORS.human) },
  { state: teammate, visual: new PlayerVisual(COLORS.teammate) },
  { state: opponent, visual: new PlayerVisual(COLORS.ai) },
  { state: opponentSetter, visual: new PlayerVisual(COLORS.aiTeammate) },
];
for (const { visual } of players) scene.add(visual.object);

// Ball: physics state and a separate visual that only reads it.
const ballState = createBallState({ x: 0, y: 1.5, z: 6 }, BALL_RADIUS);
const match = new Match({ human: [human, teammate], ai: [opponent, opponentSetter] }, ballState);
match.restart();
const ballVisual = new BallVisual(BALL_RADIUS);
const landingMarker = new LandingMarker();
const attackGuide = new AttackGuide();
const contactEffects = new ContactEffects();
const contactPopup = new ContactPopup(container);
const choiceLabel = new ChoiceLabel(container);
const setChoicePanel = new SetChoicePanel();
const scoreboard = new Scoreboard();
const sounds = new GameSounds();
const tutorialMarker = new TutorialMarker();
const tutorialPanel = new TutorialPanel();
const screenFade = new ScreenFade(TUTORIAL.transition.fadeSeconds);
const timingLabel = new TimingLabel(container);
scene.add(ballVisual.object, landingMarker.object, attackGuide.object, contactEffects.object, tutorialMarker.object);

/** Everything the player sees, hears and feels when the ball is hit. Cleaner contacts hit harder; a set is soft. */
function showContact(player: PlayerState, contact: ContactEvent): void {
  if (!(mode === 'tutorial' && tutorial.isDemo)) contactPopup.show(contact); // the demo rally has captions instead
  sounds.contact(contact);
  if (contact.kind === 'set') {
    ballVisual.squash(ballState.velocity, 0.12);
    return;
  }
  if (contact.kind === 'tip') {
    clock.hold(0.015);
    ballVisual.squash(ballState.velocity, 0.14);
    contactEffects.flash(contact.position, 0.3 * contact.quality);
    return;
  }
  if (contact.kind === 'serve') {
    clock.hold(0.02 + 0.03 * contact.quality);
    ballVisual.squash(ballState.velocity, 0.15 + 0.2 * contact.quality);
    contactEffects.flash(contact.position, contact.quality);
    return;
  }
  if (contact.kind === 'spike' || contact.kind === 'block') {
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

function showDiveLanding(player: PlayerState): void {
  contactEffects.kickSand(player.position, 1);
  sounds.diveLanding(player);
}

const input = new KeyboardInput();
const humanController = new HumanController(human, input, ballState);
const cpuController = new CpuController(teammate, ballState, [opponent, opponentSetter]);
const humanCpu = new CpuController(human, ballState, [opponent, opponentSetter]); // plays for the human in the tutorial's demo
const opponentController = new CpuController(opponent, ballState, [human, teammate]);
const opponentSetterController = new CpuController(opponentSetter, ballState, [human, teammate]);
// The opponents learn where the human likes to attack. The CPUs do not study each other.
const habits = new Habits(human);
opponentController.habits = habits;
opponentSetterController.habits = habits;
// And how the human blocks, to hit around it.
const blockHabits = new BlockHabits(human);
opponentController.blockHabits = blockHabits;
opponentSetterController.blockHabits = blockHabits;

// The debug tools are only loaded on the dev server, so they are not in the public build.
let debug: DebugTools | null = null;
if (import.meta.env.DEV) {
  void import('./debug/installDebug').then(({ installDebug }) => {
    debug = installDebug({
      ball: ballState, clock, human, opponent, opponentController,
      setters: [cpuController, opponentSetterController], habits, camera: gameCamera.camera,
    });
    debug.view.resize(container.clientWidth / container.clientHeight);
  });
}
// The start screen always has its own camera; the debug tools may only swap the one of the game.
const activeCamera = (): Camera => (mode === null ? showcaseCamera.camera : (debug?.view.activeCamera() ?? gameCamera.camera));

// The start, pause and result screens. The mode is null on the start screen, where everyone just stands ready.
let mode: GameMode | null = null;
// On the start screen the human's player stands in front of the camera with the ball.
const showcase = new MenuShowcase(human, ballState);
showcase.enter();
const tutorialControllers = new Map([
  [human, humanCpu],
  [teammate, cpuController],
  [opponent, opponentController],
  [opponentSetter, opponentSetterController],
]);
const tutorial = new Tutorial({ human, teammate, opponents: [opponent, opponentSetter], ball: ballState }, clock);
const keyHints = new KeyHints(human, humanController);

// Online: the party, and the part of the game this machine plays in it (the host's or a guest's), once it began.
let session: OnlineSession | null = null;
let hostGame: HostGame | null = null;
let guestGame: GuestGame | null = null;
/** What the host said when it started: which of its players this guest plays, and everyone's role. */
let guestStart: { you: number; roles: PlayerRole[] } | null = null;
let pickedRole: PlayerRole = 'setter';

/** FPS and ping. A guest has a connection as soon as it is in the lobby, the host one per guest. */
const performanceDisplay = new PerformanceDisplay(() => {
  if (session === null) return [];
  if (session.isHost) return session.roundTrips;
  return session.isConnected ? [session.roundTrip] : [];
});

function lobbyView(): LobbyView | null {
  if (session === null) return null;
  if (session.isHost) {
    const { mode: onlineMode, code, isFull } = session;
    return { mode: onlineMode, code, seats: session.seats(0), isHost: true, canStart: isFull && code !== null };
  }
  if (!session.isConnected || session.mode === null) return null;
  return { mode: session.mode, code: session.code, seats: session.seats, isHost: false, canStart: false };
}

/** Leaves the party for good, or gives up on one that is still connecting. The end of a match never does this. */
function closeSession(why?: string): void {
  if (session?.isHost) session.close(why);
  else session?.close();
  session = null;
  hostGame = guestGame = null;
  guestStart = null;
  menu.isOnlineGuest = false;
  menu.showLobby(null); // its code is no longer good
}

/** The party ended: back to the start screen, with the reason. */
function leaveOnline(message: string): void {
  const wasPlaying = mode === 'online';
  closeSession(message); // a host tells the other guests why
  if (wasPlaying) {
    switchMode(null);
    menu.showTitle();
  }
  menu.showOnlineStatus(message, true);
}

/** Leaves the match for the start screen, where the party still is. */
function backToLobby(message: string): void {
  switchMode(null);
  menu.showTitle();
  menu.showLobby(lobbyView());
  menu.showOnlineStatus(message);
}

/** Someone ended the match for everyone. The party stays together. */
function endOnlineMatch(message: string): void {
  if (session?.isHost) session.endMatch(message);
  if (mode === 'online' && !match.isOver) backToLobby(message);
  else if (mode === null) menu.showOnlineStatus(message);
  // Otherwise the result is on screen: it stays until this player has read it.
}

const menu = new Menu({
  start(newMode, role, difficulty, lesson) {
    if (newMode === 'online' && !session?.isStarted) return false;
    setRole(human, role);
    setRole(teammate, role === 'setter' ? 'spiker' : 'setter');
    for (const controller of [opponentController, opponentSetterController]) controller.skill = CPU_SKILL[difficulty];
    if (newMode === 'online' && session?.isHost) {
      // Everyone's role as picked in the lobby. The CPU teammates play like the usual teammate.
      session.roles.forEach((each, index) => setRole([human, teammate, opponent, opponentSetter][index], each));
      for (const controller of [opponentController, opponentSetterController]) controller.skill = CPU_SKILL.medium;
    }
    switchMode(newMode);
    if (newMode === 'tutorial') tutorial.start(lesson.index, lesson.run);
    return true;
  },
  quit() {
    if (mode === 'online' && session) {
      if (session.isHost) session.endMatch('The host went back to the lobby.');
      else if (!match.isOver) session.quitMatch(); // after the match nobody has to wait for this player
      backToLobby('');
    } else switchMode(null);
  },
  previewRole: (role) => {
    showcase.idle.role = role;
    pickedRole = role;
    session?.setRole(role);
  },
  hostParty(onlineMode) {
    closeSession();
    const host = new OnlineHost(onlineMode, pickedRole);
    session = host;
    host.onChange = () => menu.showLobby(lobbyView());
    host.onError = (message) => leaveOnline(message);
    host.onGuestGone = endOnlineMatch;
  },
  joinParty(_onlineMode, code) {
    closeSession();
    const guest = new OnlineGuest(code, pickedRole);
    session = guest;
    guest.onChange = () => menu.showLobby(lobbyView());
    guest.onLeft = (message) => leaveOnline(message);
    guest.onEnd = endOnlineMatch;
    guest.onStart = (you, roles) => {
      guestStart = { you, roles };
      menu.isOnlineGuest = true;
      menu.startOnline();
    };
  },
  leaveParty: () => closeSession(),
  startParty() {
    if (!session?.isHost) return;
    if (session.start()) menu.startOnline();
    else if (mode === 'online') {
      session.endMatch('The host went back to the lobby.');
      backToLobby('Someone left the party. Send the code to a friend to play on.');
    }
  },
  // The loading screen stays up a moment even though the game is ready at once, because it is part of the look. The
  // game starts at the end of it, so nothing happens unseen, and it fades out once the game has drawn a frame or two.
  leaveTitle: (info, go) => {
    const shownAt = performance.now();
    void loadingScreen.show(info).then(() => {
      const wait = Math.max(LOADING_MIN_MS - (performance.now() - shownAt), 0);
      window.setTimeout(() => {
        go();
        requestAnimationFrame(() => requestAnimationFrame(() => loadingScreen.hide()));
      }, wait);
    });
  },
  skipLesson: () => tutorial.skip(),
}, settingsRow());
watchPlayerCount((online) => menu.showPlayerCount(online));
// Dragging beside the start screen turns its character.
const showcaseDrag = new ShowcaseDrag(menu.surface, () => mode === null && menu.isTitleOpen);
const loadingScreen = new LoadingScreen();
const LOADING_MIN_MS = 2000; // the loading screen is shown at least this long, from when it starts to fade in

/** Sound, full screen where the browser allows it, graphics, and the FPS and ping displays. Shown at the bottom of every menu screen. */
function settingsRow(): HTMLElement {
  const row = createSoundControl(sounds);
  const fullscreen = createFullscreenButton();
  if (fullscreen) row.append(fullscreen);
  const settings = document.createElement('div');
  settings.className = 'menu-options';
  settings.append(row, createGraphicsControl(graphics), performanceDisplay.controls);
  return settings;
}

// Leaving the tab or the window pauses a game in progress, so nothing happens while nobody is looking.
const pauseIfPlaying = (): void => {
  if (mode !== null && mode !== 'online') menu.pauseGame(); // online the game goes on for the others
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseIfPlaying();
});
window.addEventListener('blur', pauseIfPlaying);

/** The serve the human last chose, also after closing the game. */
const SERVE_KEY = 'beachball.serveType';
let savedServe: ServeType = SERVE_TYPES.find((type) => type === localStorage.getItem(SERVE_KEY)) ?? 'standing';

function rememberServe(): void {
  if (mode === null || mode === 'tutorial' || guestGame || human.serveType === savedServe) return;
  savedServe = human.serveType;
  localStorage.setItem(SERVE_KEY, savedServe);
}

function switchMode(newMode: GameMode | null): void {
  for (const { state } of players) state.serveType = 'standing'; // someone online may have changed theirs
  humanController.canChooseServe = newMode !== 'tutorial';
  if (newMode !== null && newMode !== 'tutorial') human.serveType = savedServe;
  // First, so that switching the practice tools off cannot undo the tutorial's settings below.
  debug?.setActive(newMode === 'practice');
  if (mode === 'tutorial') {
    tutorial.stop();
    opponentController.serveX = null;
    opponentController.serveLead = null;
    opponentController.fixedShot = null;
    opponentSetterController.blockAim = null;
    for (const controller of [cpuController, humanCpu, opponentSetterController]) controller.setPosition = controller.setTempo = null;
    cpuController.skill = CPU_SKILL.medium;
  }
  if (newMode === 'tutorial') {
    // Without errors and with a fixed set, so the lessons feed the same balls and the demo rally is the same each time.
    for (const controller of tutorialControllers.values()) controller.skill = TUTORIAL_CPU_SKILL;
    opponentController.serveLead = TUTORIAL.cpuServeLead;
    for (const controller of [cpuController, humanCpu, opponentSetterController]) {
      controller.setPosition = 'middle';
      controller.setTempo = 'slow';
    }
  }
  // The party stays when a match ends. Each match gets its own sender or receiver, because the players may be others.
  hostGame = guestGame = null;
  if (mode === 'online' && newMode !== 'online') {
    for (const { state } of players) state.commands.allowance = 0; // only for presses that came over the internet
  }
  if (newMode === 'online' && session) {
    if (session.isHost) hostGame = new HostGame(session, [human, teammate, opponent, opponentSetter], ballState, match);
    else if (guestStart) guestGame = new GuestGame(session, [human, teammate, opponent, opponentSetter], guestStart.you, ballState, match);
  }
  mode = newMode;
  attackGuide.showTutorialTiming = mode === 'tutorial';
  keyHints.setVisible(mode === 'match' || mode === 'tutorial' || mode === 'online');
  scoreboard.setVisible(mode === 'match' || mode === 'online');
  match.restart();
  habits.reset();
  blockHabits.reset();
  if (mode === null) showcase.enter();
}

// Resize: update the renderer and the camera's shape so nothing stretches.
window.addEventListener('resize', () => {
  const width = container.clientWidth;
  const height = container.clientHeight;
  renderer.setSize(width, height);
  gameCamera.resize(width / height);
  showcaseCamera.resize(width / height);
  debug?.view.resize(width / height);
});

// Loop
startGameLoop(
  (realDeltaSeconds) => {
    // Online the game never stops: the pause screen is only a menu over it.
    const isStopped = menu.isPaused && mode !== 'online';
    sounds.setPaused(isStopped);
    if (isStopped) return;
    const deltaSeconds = clock.tick(realDeltaSeconds); // game time: everything below uses this
    // A guest does not play the game itself: it shows the host's, and sends its own player's commands.
    guestGame?.update(realDeltaSeconds, showContact, showDiveLanding);

    // Order matters: controllers write commands, then players act on them, then the ball moves,
    // and the visuals copy the result.
    if (mode === 'match' || hostGame) match.update(deltaSeconds); // in practice the debug keys bring the next ball
    let isSpaceForCoach = false; // a Space the coach used must not also make the player receive
    if (mode === 'tutorial') {
      // Space first lets the coach finish the sentence, then turns the page, starts the try or the next lesson.
      if (input.justPressed('Space')) {
        isSpaceForCoach = tutorialPanel.isTyping || tutorial.isReading || tutorial.pages !== null || tutorial.isHolding;
        if (tutorialPanel.isTyping) tutorialPanel.finishTyping();
        else tutorial.pressSpace();
      }
      tutorial.update(deltaSeconds);
      if (tutorial.isFinished) {
        if (tutorial.isRun) menu.markTutorialDone();
        switchMode(null);
        menu.showTitle();
      }
    }
    const isMatch = mode === 'match' || mode === 'online';
    // A guest waits for the counts from the host.
    const stats = guestGame ? guestGame.stats() : match.stats;
    if (isMatch && match.isOver && match.winner && stats && !menu.isOpen) {
      menu.showResult(
        `${TEAMS[match.winner].name} wins ${match.score.human} - ${match.score.ai}`,
        createMatchSummary(stats, human, [human, teammate], [opponent, opponentSetter]),
      );
    }
    if (mode === 'tutorial') {
      // The lesson says which players the CPU runs right now, to feed balls or to show something. The others wait.
      const acting = tutorial.cpuPlayers;
      opponentController.serveX = tutorial.redServeX; // before the controllers, which pick the serving spot
      opponentController.fixedShot = tutorial.redShot;
      cpuController.setTempo = tutorial.blueTempo;
      cpuController.setPosition = tutorial.bluePosition;
      // Red plays faultlessly to feed the lessons, but with the easy skill in the real rally at the end.
      const { playsForReal, redBlocks } = tutorial.lesson;
      opponentController.skill = playsForReal ? CPU_SKILL.easy : TUTORIAL_CPU_SKILL;
      opponentSetterController.skill = playsForReal ? CPU_SKILL.easy : redBlocks ? TUTORIAL_BLOCKER_SKILL : TUTORIAL_CPU_SKILL;
      opponentSetterController.blockAim = redBlocks ? 0 : null; // in line with a straight spike
      // While the coach talks, Space turns the page and must not also make the player receive. A lesson may also
      // keep the player still until it is time to move.
      if (tutorial.pages !== null || tutorial.isReading || isSpaceForCoach || tutorial.holdsPlayer) {
        human.commands.moveX = human.commands.moveZ = 0;
        human.commands.clearQueue();
      } else if (!acting.includes(human)) {
        humanController.update();
      }
      for (const [player, controller] of tutorialControllers) {
        if (acting.includes(player)) controller.update(deltaSeconds);
        else if (player !== human) player.commands.moveX = player.commands.moveZ = 0;
      }
    } else if (guestGame) {
      humanController.update();
      guestGame.steerOwn(human, humanController.isSteering, realDeltaSeconds);
    } else if (hostGame) {
      humanController.update();
      const others = [[teammate, cpuController], [opponent, opponentController], [opponentSetter, opponentSetterController]] as const;
      for (const [player, controller] of others) {
        if (hostGame.isRemote(player)) hostGame.steer(player);
        else controller.update(deltaSeconds);
      }
    } else if (mode !== null) {
      humanController.update();
      cpuController.update(deltaSeconds);
      opponentController.update(deltaSeconds);
      opponentSetterController.update(deltaSeconds);
    }
    rememberServe();
    let isHit = false;
    for (const { state } of guestGame ? [] : players) {
      const contact = updatePlayerActions(state, ballState, deltaSeconds);
      if (contact) showContact(state, contact);
      if (contact) hostGame?.recordContact(state, contact);
      if (contact && mode === 'tutorial') tutorial.onContact(state, contact);
      if (contact && state === habits.of && (contact.kind === 'spike' || contact.kind === 'tip')) {
        habits.record(contact.position.x, aimOf(state), contact.kind === 'tip');
      }
      if (contact && ['spike', 'tip', 'serve', 'block'].includes(contact.kind)) isHit = true;
      updatePlayerMovement(state, deltaSeconds);
      if (isLandingDive(state, deltaSeconds)) showDiveLanding(state);
      updatePlayerFacing(state, ballState, deltaSeconds);
    }
    if (!guestGame) {
      separateTeammates(human, teammate, deltaSeconds);
      separateTeammates(opponent, opponentSetter, deltaSeconds);
    }
    if (mode === null) {
      showcaseDrag.update(realDeltaSeconds);
      showcase.update(deltaSeconds, showcaseDrag.turn);
    }
    // A spiked, blocked or served ball leaves on the next frame, so the hit pause shows it on the hand and not already far away.
    if (!isHit && !guestGame) stepBall(ballState, deltaSeconds);

    for (const { state, visual } of players) {
      const isShowcase = mode === null && state === human;
      visual.showcase = isShowcase ? showcase.idle.frame : null;
      visual.update(state, isShowcase ? showcase.idle.gaze : ballState.position, deltaSeconds);
      sounds.updatePlayer(state, visual.feetLanded);
    }
    sounds.updateBall(ballState);
    ballVisual.update(ballState, deltaSeconds);
    landingMarker.update(ballState, human, deltaSeconds);
    if (mode === null || (mode === 'tutorial' && tutorial.lesson.hidesLanding)) landingMarker.object.visible = false;
    gameCamera.focus = mode === 'tutorial' ? tutorial.focus : null;
    gameCamera.alsoShow = mode === 'tutorial' ? (tutorial.target ?? tutorial.pointer) : null;
    gameCamera.update(human, ballState, deltaSeconds);
    if (mode === null) showcaseCamera.update(human.position);
    const showsAttack = mode !== 'tutorial' || tutorial.showsAttack;
    attackGuide.showAttack = showsAttack;
    attackGuide.showPerfectServe = mode === 'tutorial' && tutorial.lesson.wantsPerfectServe === true;
    attackGuide.update(human, ballState, activeCamera(), deltaSeconds);
    const cue = mode === 'tutorial' ? tutorial.cue : null;
    timingLabel.update(cue, human, gameCamera.camera);
    contactEffects.update(gameCamera.camera, deltaSeconds);
    contactPopup.update(gameCamera.camera, deltaSeconds);
    choiceLabel.update(human, ballState, gameCamera.camera, showsAttack);
    setChoicePanel.update(human, deltaSeconds, showsAttack);
    tutorialMarker.update(mode === 'tutorial' ? tutorial : null, realDeltaSeconds);
    tutorialPanel.update(mode === 'tutorial' ? tutorial : null, realDeltaSeconds);
    screenFade.update(mode === 'tutorial' ? tutorial.fade : null, realDeltaSeconds);
    scoreboard.update(match);
    // The crowd cheers after a point, and again while a set point is about to be served.
    const isExpectant = match.setPoint !== null && match.isWaiting;
    const crowdMood = !isMatch ? 'quiet' : match.isCelebrating ? 'cheering' : isExpectant ? 'expectant' : 'quiet';
    scenery.update(deltaSeconds, crowdMood !== 'quiet', ballState.position);
    sounds.updateMatch(isMatch ? match : null, crowdMood);
    keyHints.update(ballState);

    hostGame?.update(realDeltaSeconds);
    for (const { state } of players) state.commands.endFrame(deltaSeconds);
    input.endFrame(); // clear "just pressed / just released" for the next frame
  },
  () => {
    renderer.render(scene, activeCamera());
    performanceDisplay.countFrame();
  },
  () => mode === 'online', // the others play on, and for them the host's tab is the game
);
