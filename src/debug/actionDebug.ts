// TEMPORARY debug tools for testing player actions.
//  G: show/hide the reach spheres (where the player can touch the ball)
//  B: put the ball in the player's hands to start a serve (rally logic will do this later)
// To remove: delete this file and the installActionDebug lines in main.ts.

import * as THREE from 'three';
import { ActionSystem } from '../gameplay/actionSystem';
import { REACH } from '../gameplay/actionConfig';
import { getContactPoint } from '../gameplay/contact';
import { ZONE_NAMES, getZoneTarget } from '../gameplay/setZones';

const GIZMOS = [
  { name: 'dig', color: 0x00e5ff, reach: REACH.dig },
  { name: 'set', color: 0xff3df0, reach: REACH.set },
  { name: 'spike', color: 0xff9d00, reach: REACH.spike },
] as const;

export function installActionDebug(scene: THREE.Scene, actions: ActionSystem): void {
  const player = actions.player;

  // Reach spheres: the solid inner one is the "perfect" radius, the faint outer one is max reach.
  const gizmoGroup = new THREE.Group();
  gizmoGroup.visible = false;
  const gizmoMeshes = GIZMOS.map(({ color, reach }) => {
    const material = new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: 0.55 });
    const outer = new THREE.Mesh(new THREE.SphereGeometry(reach.maxReach, 14, 10), material);
    const inner = new THREE.Mesh(
      new THREE.SphereGeometry(reach.perfectRadius, 10, 8),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25 }),
    );
    gizmoGroup.add(outer, inner);
    return { outer, inner };
  });
  scene.add(gizmoGroup);

  // A flat ring on the sand showing the center of the selected set zone.
  const zoneMarker = new THREE.Mesh(
    new THREE.RingGeometry(0.45, 0.6, 28),
    new THREE.MeshBasicMaterial({ color: 0xffe14d, side: THREE.DoubleSide }),
  );
  zoneMarker.rotation.x = -Math.PI / 2;
  zoneMarker.position.y = 0.04;
  zoneMarker.visible = false;
  scene.add(zoneMarker);

  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'KeyG') gizmoGroup.visible = !gizmoGroup.visible;
    if (event.code === 'KeyB') actions.beginServe();
  });

  const panel = document.createElement('pre');
  panel.style.cssText =
    'position:fixed;top:8px;right:8px;margin:0;padding:8px 10px;background:rgba(0,0,0,0.6);color:#fff;' +
    'font:12px/1.4 monospace;pointer-events:none;border-radius:4px;white-space:pre;';
  document.body.appendChild(panel);

  const helpText = [
    'ACTION DEBUG (temporary)',
    'K  hold, release: set (toward the chosen zone)',
    '1-6  set zone on the opponent court: 4 3 2 / 5 6 1',
    '0  clear zone (face the ball again)',
    'J  hold, release: jump (spike meter starts)',
    '   then J again: spike (A/D aim)',
    'Space  dig (hold A/D at contact to nudge)',
    'B  start serve: A/D rotate, I start, I serve',
    'G  show reach spheres',
    '',
  ].join('\n');

  const point = new THREE.Vector3();
  const refresh = (): void => {
    GIZMOS.forEach(({ reach }, index) => {
      getContactPoint(player, reach, point);
      gizmoMeshes[index].outer.position.copy(point);
      gizmoMeshes[index].inner.position.copy(point);
    });

    const zone = player.setZone;
    if (zone !== null) {
      const target = getZoneTarget(zone, player.half);
      zoneMarker.position.set(target.x, 0.04, target.z);
    }
    zoneMarker.visible = zone !== null;
    const zoneText = zone !== null ? `${zone} (${ZONE_NAMES[zone]})` : 'none (facing the ball)';

    const contact = player.lastContact;
    const contactText = contact
      ? `${contact.action}, quality ${contact.quality.toFixed(2)}, dist ${contact.distance.toFixed(2)} m, ball ${contact.ballSpeed.toFixed(1)} m/s`
      : 'none yet';
    panel.textContent =
      helpText +
      `action: ${player.action.kind}\n` +
      `facing: ${((player.yaw * 180) / Math.PI).toFixed(0)} deg   jump: ${player.jumpHeight.toFixed(2)} m${player.isAirborne ? ' (air)' : ''}\n` +
      `set zone: ${zoneText}\n` +
      `spike aim: ${player.spikeAim.toFixed(2)} m\n` +
      `touch lockout: ${player.contactLockout.toFixed(2)} s\n` +
      `last contact: ${contactText}`;
    requestAnimationFrame(refresh);
  };
  requestAnimationFrame(refresh);
}
