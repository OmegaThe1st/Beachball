# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Beach volleyball game prototype: Three.js + TypeScript + Vite, no UI framework. It is built in milestones.

This branch (`milestone-3-revamped`) restarts the gameplay mechanics from the Milestone 2 baseline. It has the court, ball physics, player foundations (movement with weight, facing, a command queue), and a jointed player with idle, run, turn and stop animation. There are no player actions yet, and the red player only turns to watch the ball. The earlier Milestone 3 mechanics live on `main`: copy individual pieces over when a step needs them, do not merge them.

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
- **Tunables:** world, movement and physics numbers go in `world/constants.ts`.
- **Facing:** yaw 0 faces -Z; positive yaw turns toward -X (screen left). Use `forwardOf` and `yawToward` from `playerState.ts`.
- **Side-agnostic players:** player code uses `sideSign(player.half)` instead of assuming the human's side. Keep this up in new code.

## Architecture

`main.ts` wires everything and owns the frame order, which matters: `clock.tick` → `HumanController.update` (keys to commands) → `updatePlayerMovement` → `updatePlayerFacing` → `stepBall` → visuals → `gameCamera.update` → `commands.endFrame` → `input.endFrame`. `justPressed`/`justReleased` are only valid until `input.endFrame()`.

**One clock.** Every system uses the game seconds from `GameClock.tick`, so slow motion affects players, ball and timing alike. Don't use real time in gameplay.

**Commands, not keys.** `PlayerCommands` holds a move direction and a short queue of presses. A controller (keyboard now, CPU later) writes it; movement and actions only read it. Key bindings per role are in `input/humanController.ts`. A press waits up to `COMMAND_QUEUE_SECONDS` for `take()`, which returns its age, so timing checks can account for when the key was really pressed. Change roles with `setRole`, which drops waiting presses.

**Player state vs. visual.** `PlayerState` is pure data, with `position` at the feet. `PlayerVisual` only reads it. Lean, animation and effects belong in the visual and must never change reach or timing.

**Player animation is code-driven** (no animation assets), in `entities/`. Each frame `PlayerAnimator` builds one `RigPose` in smoothly fading layers, using `Footwork` for the feet, and `PlayerRig.apply` places the body parts. Poses are authored as foot and hand *positions*; `limbSolver.ts` works out the knees and elbows, so a hand can be sent to an exact contact point. Foot positions are tracked in world space so planted feet don't skate: anything that teleports a player must account for that. Keep every input to the pose continuous, because a value that jumps shows up as a snap. Animation numbers live at the top of each file; lean numbers are in `world/constants.ts`.

**Camera.** `core/gameCamera.ts` keeps a fixed angle and only slides and backs off, just enough to fit its list of must-see points (player, far baseline, the top of the ball's flight). To keep something new in view, add a point rather than moving the camera by hand. `core/camera.ts` is the old flat camera, kept only for the debug comparison.

**Ball state vs. mesh.** `BallState` is pure data owned by physics; the mesh only copies it. Gameplay changes the ball through `launchBall` (new velocity and spin, keeps the landing and net records) or `resetBall` (fresh start, clears them). `stepBall` substeps each frame so fast balls can't tunnel through the net, and skips settled balls.

**Physics is drag-free.** Gravity is the only force in `computeAcceleration`; spin is visual only. Keep it that way: tune individual actions, not global physics. `GRAVITY` is 14 by design decision. The debug presets in `ballDebug.ts` are tuned for it and for `BALL_RADIUS` (the net graze is the most sensitive).

## Agreed gameplay design (being built in small, separately approved steps)

- **Roles:** Setter and Spiker, chosen before a match. 1v1 is one human plus a CPU teammate per team; 2v2 is all human. Mechanics must work identically for human and CPU, so actions take commands rather than reading the keyboard. Advanced CPU behavior and multiplayer are out of scope for now.
- **Receive:** reactive. Positioning and timing decide pass quality.
- **Set:** J/L pick the position (left, middle, right) and K cycles the tempo (fast, medium, slow; default medium), during a brief controlled window. The ball is never literally caught and held. No timing indicator. Trajectory and arrival time follow the tempo.
- **Spike:** the first J commits to the set selection at that moment and starts an automatic approach and jump with movement locked. The second J hits. Synchronization (alignment, contact height, quality of the execution window) and execution timing (contact quality) are separate. A badly timed but reachable ball gives poor contact; out of reach is a miss.
- **Handedness:** players are right-handed. Define poses by hitting arm and other arm, so it stays one setting.
- **Spike direction:** straight ahead to a fixed depth. No aiming, tips or intentional weak hits yet.

## Debug tools

`src/debug/` is temporary and meant to be deletable: remove the files and their lines in `main.ts`. Don't make gameplay code depend on it. Each tool registers its own `keydown` listener outside `KeyboardInput`, so check both places for key conflicts.

Keys 1-6 fire ball presets, `R` resets the ball, and `T` toggles slow motion for the whole game. `P` switches the human's role, `C` switches between the match camera and the old one, and `H` hides the panels. The right-hand panel shows waiting presses. From the browser console: `ballDebug.launch({ velocity: [x,y,z], spin: [x,y,z], from: [x,y,z] })`.
