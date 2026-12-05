import * as THREE from 'three';
import {
  COLORS,
  COURT_LENGTH,
  COURT_WIDTH,
  HALF_LENGTH,
  HALF_WIDTH,
  LINE_THICKNESS,
  NET_HEIGHT,
  NET_POST_OFFSET,
  NET_POST_RADIUS,
  NET_TAPE_HEIGHT,
  NET_THICKNESS,
} from './constants';

/** Builds the sand, boundary lines, center line, net, and posts as one group. */
export function createCourt(): THREE.Group {
  const court = new THREE.Group();
  court.name = 'court';

  court.add(createSand());
  for (const line of createLines()) court.add(line);
  court.add(createNet());
  for (const post of createPosts()) court.add(post);

  return court;
}

function createSand(): THREE.Mesh {
  // Slightly larger than the court so the sand frames the lines.
  const margin = 3;
  const geometry = new THREE.PlaneGeometry(COURT_WIDTH + margin * 2, COURT_LENGTH + margin * 2);
  const material = new THREE.MeshStandardMaterial({ color: COLORS.sand });
  const sand = new THREE.Mesh(geometry, material);
  // PlaneGeometry faces +Z by default; rotate -90 degrees around X so it lies flat (faces +Y).
  sand.rotation.x = -Math.PI / 2;
  sand.receiveShadow = true;
  return sand;
}

function createLines(): THREE.Mesh[] {
  const material = new THREE.MeshStandardMaterial({ color: COLORS.line });
  const y = 0.01; // just above the sand to avoid "z-fighting" (flickering of overlapping surfaces)

  const makeLine = (sizeX: number, sizeZ: number, x: number, z: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sizeX, 0.02, sizeZ), material);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    return mesh;
  };

  const t = LINE_THICKNESS;
  return [
    makeLine(COURT_WIDTH + t, t, 0, HALF_LENGTH), // far end line (+Z)
    makeLine(COURT_WIDTH + t, t, 0, -HALF_LENGTH), // far end line (-Z)
    makeLine(t, COURT_LENGTH + t, HALF_WIDTH, 0), // sideline (+X)
    makeLine(t, COURT_LENGTH + t, -HALF_WIDTH, 0), // sideline (-X)
    makeLine(COURT_WIDTH, t, 0, 0), // center line under the net (Z = 0)
  ];
}

function createNet(): THREE.Group {
  const net = new THREE.Group();
  const netWidth = COURT_WIDTH + NET_POST_OFFSET * 2;

  // The net body: a thin, semi-transparent box so you can see through it.
  const bodyHeight = NET_HEIGHT - NET_TAPE_HEIGHT;
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(netWidth, bodyHeight, NET_THICKNESS),
    new THREE.MeshStandardMaterial({
      color: COLORS.net,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
    }),
  );
  body.position.set(0, bodyHeight / 2, 0);
  body.castShadow = true;
  net.add(body);

  // The white tape along the top edge of the net.
  const tape = new THREE.Mesh(
    new THREE.BoxGeometry(netWidth, NET_TAPE_HEIGHT, NET_THICKNESS * 2),
    new THREE.MeshStandardMaterial({ color: COLORS.netTape }),
  );
  tape.position.set(0, NET_HEIGHT - NET_TAPE_HEIGHT / 2, 0);
  tape.castShadow = true;
  net.add(tape);

  return net;
}

function createPosts(): THREE.Mesh[] {
  const material = new THREE.MeshStandardMaterial({ color: COLORS.post });
  const geometry = new THREE.CylinderGeometry(NET_POST_RADIUS, NET_POST_RADIUS, NET_HEIGHT, 12);

  return [-1, 1].map((side) => {
    const post = new THREE.Mesh(geometry, material);
    // Cylinders are centered on their middle, so lift by half the height to rest on the sand.
    post.position.set(side * (HALF_WIDTH + NET_POST_OFFSET), NET_HEIGHT / 2, 0);
    post.castShadow = true;
    return post;
  });
}
