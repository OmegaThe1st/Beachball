# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Beach volleyball game prototype: Three.js + TypeScript + Vite, no UI framework. It is built in milestones.

Milestone 3 (the gameplay mechanics, restarted from the Milestone 2 baseline) is done. Milestone 4 is the main gameplay loop. The game has the court, ball physics, player foundations (movement with weight, facing, a command queue), and a jointed player with idle, run, turn and stop animation. The serve, the receive, the dive, the set, the spike and the block exist. Simple CPU players fill the other three places, so rallies go back and forth. A match is one set with scoring. The earlier Milestone 3 mechanics were replaced and are only in the git history, at commit `903057e`: copy individual pieces from there when a step needs them.

## Commands

- `npm run dev`: Vite dev server
- `npm run build`: type-check (`tsc`, no emit), then bundle to `dist/`
- `npx tsc`: type-check only. `noUnusedLocals` and `noUnusedParameters` are on, so unused code fails the build
- `npm run preview`: serve the built bundle

There is no test runner or linter. Behavior is checked by playing with the debug tools below.

`package.json` overrides `rollup` with `@rollup/wasm-node` because Windows Application Control blocks Rollup's native binary on the dev machine. Don't remove it as cleanup.

## Conventions that span files

- **Axes:** X = court width, Y = up, Z = court length, net at Z = 0. Human half is +Z, AI half is -Z. 1 unit = 1 meter; times are seconds.
- **Scale:** the court is the official 8 x 16 m, players are 1.8 m, and the ball is slightly larger than real for readability. If something looks the wrong size, check the camera first.
- **Tunables:** world, movement and physics numbers go in `world/constants.ts`; action numbers (timing, reach, pass targets) go in `gameplay/actionConfig.ts`.
- **Facing:** yaw 0 faces -Z; positive yaw turns toward -X (screen left). Use `forwardOf` and `yawToward` from `playerState.ts`.
- **Side-agnostic players:** player code uses `sideSign(player.half)` instead of assuming the human's side. Keep this up in new code.

## Architecture

`main.ts` wires everything and owns the frame order, which matters: `clock.tick` → `Match.update` (match only) → `HumanController.update` and `CpuController.update` (write commands) → `updatePlayerActions` (may launch the ball) → `updatePlayerMovement` → `updatePlayerFacing` → `stepBall` → visuals → `gameCamera.update` → `commands.endFrame` → `input.endFrame`. `justPressed`/`justReleased` are only valid until `input.endFrame()`.

**One clock.** Every system uses the game seconds from `GameClock.tick`, so slow motion affects players, ball and timing alike. Don't use real time in gameplay.

**Modes.** `ui/menu.ts` is the start screen (role, then Play or Practice), the pause screen (Esc) and the result screen. `mode` in `main.ts` is `match`, `practice`, or null on the start screen, where no controller runs. The menu catches key presses in the capture phase, so nothing behind it reacts while it is open. Match has the key hints (`ui/keyHints.ts`, read from the controller's real bindings) and the score. Practice has the debug tools instead, and no score or automatic next serve.

**Match** (`gameplay/match.ts`, numbers in `MATCH`). `judgeRally` decides the point from `BallState.landing` and `lastTouch` alone, so every action that hits the ball must call `recordTouch`. After a pause everyone is placed for the next serve. `MatchStats` counts each rally from its list of touches once it is over, and `ui/matchSummary.ts` shows the totals on the result screen.

**Celebrations** (`gameplay/celebration.ts`, numbers in `CELEBRATION`, poses in `CHEER` in `playerAnimator.ts`). `PlayerState.celebration` exists from the point until `placePlayer`, only in a match. The match picks the reactions; both controllers call `steerCelebration`, so the human joins in unless a movement key is held. Hops only lift the drawing. The last point has a longer pause (`MATCH.finalPauseSeconds`).

**Indicators.** `effects/attackGuide.ts` shows the human where to start the approach and closes a ring on the moment of each press (on the sand for the approach, around the ball for the hit, green = now). During the other team's set it marks every place the spike may go, never which one; these marks are a crutch that a ranked mode would turn off (`showShots`). `ui/choiceLabel.ts` shows the chosen set beside the player. They read the same functions as the gameplay and the CPU (`approachStart`, `secondsUntilHit`, `usefulAims`, `shotTarget` in `spike.ts`), so they cannot drift apart.

**Commands, not keys.** `PlayerCommands` holds a move direction and a short queue of presses. A controller (keyboard or CPU) writes it; movement and actions only read it. Key bindings per role are in `input/humanController.ts`. A press waits up to `COMMAND_QUEUE_SECONDS` for `take()`, which returns its age, so timing checks can account for when the key was really pressed. Change roles with `setRole`, which drops waiting presses.

**Role vs. duty.** `role` is fixed for the match; `dutyOf` says what a player must do right now. They differ only when the setter took the first ball: the spiker then makes the basic set (`SET.basic`, `SetChoice.isFixed`) and the setter attacks. It is derived from `BallState.lastTouch`, so there is nothing to reset. Gameplay and key bindings ask `dutyOf`, not `role`.

**CPU players** (`input/cpuController.ts`, numbers in `CPU`), the same for both teams. They only write commands and decide anew each frame; only random picks (the set, the serving spot, how it reads a set) are remembered. A CPU without a teammate never receives. The spiker takes the first ball unless the setter is already there; a CPU setter only takes one the spiker cannot reach. Its presses have a small random error. While the other team's set is in the air, `defend` waits where a spike may land: the two defenders split the shots, and when the teammate is at the net to block, it covers what the block leaves open. `CPU.defense.readError` is the main dial for how many spikes are dug (about half in CPU-only play), and it is visible on purpose, so a spiker can aim away from a badly placed defender. `play` receives standing or, when it cannot get there in time, dives. `block` is the setter's job unless the teammate is already at the net: it waits in the middle, guesses one shot when the set leaves the hands, lines up with where that shot crosses the net and jumps only if a spiker is coming. The guess is visible in where it stands, so a spiker can hit around it. `CPU.block.jumpError` is the main dial for how many spikes are stuffed (about 1 in 8 in CPU-only play).

**Actions.** `PlayerState.action` is a union with one action at a time. `updatePlayerActions` starts an action when the player is free and a press is waiting, advances it, sets `movementScale`, and returns a `ContactEvent` when the ball is hit. `showContact` in `main.ts` turns that event into effects (hit pause, squash, flash, sand, popup), so action code never touches visuals. Aim with `launchSolver.ts`: pick a target and a flight time and `velocityToArrive` gives the velocity. `ballPrediction.ts` finds the moment of contact between frames, which keeps results the same at any frame rate.

**Serve** (`gameplay/serve.ts`) is a standing float. `startServe` puts a player behind the baseline with the ball (`guided`) and makes it the last touch, which is how a server notices that the ball was taken away; the first press lifts and tosses it, the second hits it on the way down. Quality is timing only and the spot along the baseline is the aim. A hit called early grazes the tape (`SERVE.graze`), late goes down into the net. Times count from the release of the toss. It is animated by the spike's layer in `playerAnimator.ts`, with `SERVE_KEYS` in place of `SPIKE_KEYS` and the same swing on top.

**Three touches.** `BallTouch.number` counts them; serves and blocks are 0. `canTouch` refuses a fourth. When `isThirdTouchNext`, a receive or a dive becomes a free ball over the net (`FREE_BALL`) instead of a pass. Only a first touch can be set, so a second ball played with the platform leaves a free ball for the third. CPU players do the same when they cannot set or spike.

**Receive** quality is positioning x timing. Each mistake has its own outcome: early drops short, late flies flat, off-center glances sideways.

**Dive** (`gameplay/dive.ts`) is a receive at full stretch, for either role. The run carries into it and the legs add `DIVE.push` toward the held direction, so momentum decides how far it can go. `aimAtBall` then turns it slightly toward the ball and shortens it, never lengthens it, so a close ball is not flown past. It moves the player itself, shares the rating and pass of the receive (`playOffPlatform`, `lastTouch.kind` stays `receive`) and may end outside the lines; from there a player can only come back in. The platform's path (`divePlatformAt`) is used by both the contact and the animation.

**Set** (`gameplay/set.ts`) needs no key: a teammate's pass that comes down within reach is set automatically, and quality is positioning only. While a pass can be set, the ring on the sand turns yellow and marks where to stand (`perfectSetSpot`) instead of where the ball would land. `PlayerState.setChoice` exists from the pass going up until the ball leaves the hands, then locks. During the soft contact the ball's phase is `guided`: physics skips it and the set moves it along a curve that is re-solved every frame, so a late choice bends it without a jump. `BallState.lastTouch` says who played the ball last; it is how a pass is told apart from a serve, so every new action that hits the ball must call `recordTouch`, which also counts the team's touches.

**Spike** (`gameplay/spike.ts`). The first press copies the teammate's current choice (`setChoice`, or `lastSet` once the ball is on its way), and the rest is a fixed timeline: ground time by tempo, then the jump. The approach must feel slow, slow, fast: a slow first step, a long gathering stride, a quick close, then an explosive jump. `planApproach` gives the body that rhythm as points on a path and `planStrides` in `footwork.ts` places the three steps to match. The action moves the player itself, so `updatePlayerMovement` only applies the court limits. `velocity` stays horizontal even in the air; height is `position.y`. A spiker who starts too far away takes off on time but short. The animation runs on the same clock (`secondsSinceTakeoff`): body keyframes in `playerAnimator.ts`, feet in `footwork.ts`. The lines across the court (`SPIKE_LINE_DISTANCE`) mark the best place to start, so they depend on the approach numbers. If the jump height changes, the keyframe times after takeoff must be adjusted to match.

**The hit.** The first press in the air swings, once per jump; `planSwing` settles contact or miss right then, because ball and jumper fall equally and their relative path is a straight line. Synchronization (alignment x contact height) and timing (a window per tempo, narrowed by poor synchronization) multiply into quality. Early floats deep, late goes down into the net, off-center glances sideways, low contact is hit slower to clear the tape. The animator layers `SWING_KEYS` (seconds from contact) over the jump poses and sends the hand to `Swing.point`. The direction held at the moment of contact is the aim (`aimOf`, `SPIKE.angled`). `main.ts` skips `stepBall` on the frame of a hit so the hit pause shows the ball on the hand.

**Block** (`gameplay/block.ts`), for either role while `isBlockTime` says the other team is attacking. Holding the key loads the legs, letting go jumps (`PlayerCommands.isHoldingBlock`). `loadPower` turns the hold into jump height, best in the middle; the crouch shows it, so its depth is the cue for when to let go. `meetSpike` checks the hands at the exact moment the spike passes them: sideways offset is `centering`, height over the ball is `coverage`. Off-center wipes off the hands sideways, low coverage is a soft block on the own side, otherwise it is stuffed. A block does not count as a touch, so `canTouch` and the CPU make an exception for `lastTouch.kind === 'block'`.

**Player state vs. visual.** `PlayerState` is pure data, with `position` at the feet. `PlayerVisual` only reads it. Lean, animation and effects belong in the visual and must never change reach or timing.

**Player animation is code-driven** (no animation assets), in `entities/`. Each frame `PlayerAnimator` builds one `RigPose` in smoothly fading layers, using `Footwork` for the feet, and `PlayerRig.apply` places the body parts. Poses are authored as foot and hand *positions*; `limbSolver.ts` works out the knees and elbows, so a hand can be sent to an exact contact point. Foot positions are tracked in world space so planted feet don't skate: anything that teleports a player must account for that. Keep every input to the pose continuous, because a value that jumps shows up as a snap. Animation numbers live at the top of each file; lean numbers are in `world/constants.ts`.

**Camera.** `core/gameCamera.ts` keeps a fixed angle and only slides and backs off, just enough to fit its list of must-see points (player, far baseline, the top of the ball's flight). To keep something new in view, add a point rather than moving the camera by hand. `core/camera.ts` is the old flat camera, kept only for the debug comparison.

**Scenery** (`world/scenery.ts`, with `sea.ts`, `crowd.ts` and the `shapes.ts` helpers) is only to look at: nothing collides with it. `court.ts` stays plain. Still objects are merged into one mesh and the crowd is instanced, to keep draw calls low. The camera never sees the horizon, and near the far baseline only the lowest 2 m or so are on screen, so keep things there low. Use soft colors, so the players and the ball stand out. The crowd cheers while `match.lastPoint` is set.

**Ball state vs. mesh.** `BallState` is pure data owned by physics; the mesh only copies it. Gameplay changes the ball through `launchBall` (new velocity and spin, keeps the landing and net records) or `resetBall` (fresh start, clears them). `stepBall` substeps each frame so fast balls can't tunnel through the net, and skips settled balls.

**Physics is drag-free.** Gravity is the only force in `computeAcceleration`; spin is visual only. Keep it that way: tune individual actions, not global physics. `GRAVITY` is 14 by design decision. The debug presets in `ballDebug.ts` are tuned for it and for `BALL_RADIUS` (the net graze is the most sensitive).

## Agreed gameplay design (being built in small, separately approved steps)

- **Roles:** Setter and Spiker, chosen before a match. 1v1 is one human plus a CPU teammate per team; 2v2 is all human. Mechanics must work identically for human and CPU, so actions take commands rather than reading the keyboard. Advanced CPU behavior and multiplayer are out of scope for now.
- **Serve:** standing float, J tosses and J hits, A and D move along the baseline to aim. No other serve types yet. The red CPU serves the same way, from a random spot along the baseline.
- **Scoring:** one set to 11, win by 2, a point on every rally. The same player keeps serving while their team wins; a team that wins the serve back alternates its two servers.
- **Receive:** reactive. Positioning and timing decide pass quality.
- **Dive:** L, in the direction of the run. Little momentum means a short dive. On sand it slides only briefly and the player gets up quickly.
- **Setter takes the first ball:** roles swap for that rally. The spiker makes a basic middle, slow set and the setter attacks it.
- **Free ball:** Space (or a dive) on the third touch sends a high, easy ball over the net, for when the team is out of system.
- **Set:** J cycles the position (left, middle, right) and K cycles the tempo (slow, medium, fast), independently. Every pass starts at left and slow. Choosing is open from the moment the pass goes up until the ball leaves the hands. The set itself is automatic if the setter is in position. The ball is never literally caught and held. No timing indicator for the set itself. Trajectory and arrival time follow the tempo.
- **Spike:** the first J commits to the set selection at that moment and starts an automatic approach and jump with movement locked. The second J hits. Synchronization (alignment, contact height, quality of the execution window) and execution timing (contact quality) are separate. A badly timed but reachable ball gives poor contact; out of reach is a miss.
- **Block:** hold J near the net to load, let go to jump. Too short or too long a hold gives a lower jump, the middle is best. The jump must also meet the spike in time. Three outcomes: stuffed, soft block on the own side, off the hands sideways. It does not count as one of the three touches.
- **Handedness:** players are right-handed. Define poses by hitting arm and other arm, so it stays one setting.
- **Spike direction:** straight ahead, or toward the left or right sideline by holding A or D at contact. It exists so that a blocker has to guess. No tips or intentional weak hits yet.

## Debug tools

`src/debug/` is temporary and meant to be deletable: remove the files and their lines in `main.ts`. Don't make gameplay code depend on it. The tools only work in practice mode. `debugMode.ts` is their switch: listen for keys with `onDebugKey`, make panels with `createDebugPanel`, and undo lasting changes in `onDebugOff`. Debug keys are separate from `KeyboardInput`, so check both places for key conflicts.

`V` is a good teammate pass to the setter and `B` an off-target one. `G` is a good pass to the red setter, so the red team attacks (block practice). Keys 1-6 fire ball presets, 7-9 make the red player serve to the left, middle or right, `0` makes it serve from a random spot, `R` resets the ball, and `T` toggles slow motion for the whole game. `F` gives the human the ball to serve. `P` switches the human's role (the teammate takes the other one). `N` and `M` fix the position and tempo the CPU setters of both teams use ("any" = its own choice), and a panel compares the top of the jump with the ball's arrival and describes the last swing. `C` switches between the match camera and the old one, and `H` hides the panels. The right-hand panel shows waiting presses and describes the last block. From the browser console: `ballDebug.launch({ velocity: [x,y,z], spin: [x,y,z], from: [x,y,z] })`.
