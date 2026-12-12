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
  SPIKE_LINE_DISTANCE,
} from './constants';

const SHORE_Z = -13;        // where the sand meets the water, behind the far baseline
const BEACH_EXTENT = 60;    // far enough that the camera never sees an edge
const NET_MESH_SIZE = 0.12; // meters between the net's cords

/** Builds the beach, boundary lines, center line, spike lines, net, and posts as one group. */
export function createCourt(): THREE.Group {
  const court = new THREE.Group();
  court.name = 'court';

  for (const ground of createBeach()) court.add(ground);
  for (const line of createLines()) court.add(line);
  court.add(createNet());
  for (const post of createPosts()) court.add(post);

  return court;
}

/** Sand all around the court, with the sea behind the far side as a plain backdrop for high balls. */
function createBeach(): THREE.Mesh[] {
  const makeStrip = (color: number, fromZ: number, toZ: number): THREE.Mesh => {
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(BEACH_EXTENT * 2, toZ - fromZ),
      new THREE.MeshStandardMaterial({ color }),
    );
    // PlaneGeometry faces +Z by default; rotate -90 degrees around X so it lies flat (faces +Y).
    strip.rotation.x = -Math.PI / 2;
    strip.position.z = (fromZ + toZ) / 2;
    strip.receiveShadow = true;
    return strip;
  };

  return [
    makeStrip(COLORS.sand, SHORE_Z, BEACH_EXTENT),
    makeStrip(COLORS.wetSand, SHORE_Z - 0.8, SHORE_Z),
    makeStrip(COLORS.sea, -BEACH_EXTENT, SHORE_Z - 0.8),
  ];
}

/** See-through net cords: one square of the mesh, repeated across the net. */
function createNetTexture(width: number, height: number): THREE.Texture {
  const size = 64;
  const cord = 7;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const draw = canvas.getContext('2d');
  if (!draw) throw new Error('Could not draw the net texture');
  draw.fillStyle = '#ffffff';
  draw.fillRect(0, 0, size, cord);
  draw.fillRect(0, 0, cord, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(Math.round(width / NET_MESH_SIZE), Math.round(height / NET_MESH_SIZE));
  texture.anisotropy = 8; // keeps the cords sharp when seen at an angle
  return texture;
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
    makeLine(COURT_WIDTH, t, 0, SPIKE_LINE_DISTANCE), // where a spiker starts (+Z)
    makeLine(COURT_WIDTH, t, 0, -SPIKE_LINE_DISTANCE), // where a spiker starts (-Z)
  ];
}

function createNet(): THREE.Group {
  const net = new THREE.Group();
  const netWidth = COURT_WIDTH + NET_POST_OFFSET * 2;

  // The net body: a flat sheet of cords, so the far side stays visible through it.
  const bodyHeight = NET_HEIGHT - NET_TAPE_HEIGHT;
  const body = new THREE.Mesh(
    new THREE.PlaneGeometry(netWidth, bodyHeight),
    new THREE.MeshStandardMaterial({
      color: COLORS.net,
      map: createNetTexture(netWidth, bodyHeight),
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  body.position.set(0, bodyHeight / 2, 0);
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
