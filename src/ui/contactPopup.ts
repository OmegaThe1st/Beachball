import * as THREE from 'three';
import { ContactEvent, ContactVerdict } from '../gameplay/playerState';

// A set happens while the player is already looking for the next ball, so its word is small and quick.
const STYLE = {
  receive: { seconds: 0.8, fontSize: 20, rise: 0.4, punch: 0.5 }, // rise = meters it drifts up
  serve: { seconds: 0.9, fontSize: 24, rise: 0.5, punch: 0.5 },
  spike: { seconds: 0.9, fontSize: 24, rise: 0.5, punch: 0.7 },
  block: { seconds: 0.9, fontSize: 24, rise: 0.5, punch: 0.7 },
  set: { seconds: 0.45, fontSize: 12, rise: 0.15, punch: 0 },
};
const BESIDE = { x: 1.1, y: 0.6 }; // meters from the ball, so the word never covers it

const TEXT: Record<ContactVerdict, { label: string; color: string }> = {
  perfect: { label: 'PERFECT', color: '#ffe066' },
  good: { label: 'GOOD', color: '#ffffff' },
  early: { label: 'EARLY', color: '#ffb38a' },
  late: { label: 'LATE', color: '#ffb38a' },
  stretched: { label: 'STRETCHED', color: '#ffb38a' },
  low: { label: 'LOW', color: '#ffb38a' },
  stuff: { label: 'BLOCKED!', color: '#ffe066' },
  soft: { label: 'SOFT BLOCK', color: '#ffffff' },
  wipe: { label: 'OFF THE HANDS', color: '#ffb38a' },
  tooLeft: { label: 'TOO FAR LEFT', color: '#ffb38a' },
  tooRight: { label: 'TOO FAR RIGHT', color: '#ffb38a' },
  tooClose: { label: 'TOO CLOSE', color: '#ffb38a' },
  tooDeep: { label: 'TOO DEEP', color: '#ffb38a' },
};

/** One word that pops up where the ball was played. */
export class ContactPopup {
  private readonly element = document.createElement('div');
  private readonly anchor = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private style: (typeof STYLE)[keyof typeof STYLE] = STYLE.receive;
  private age = Infinity;

  constructor(private readonly container: HTMLElement) {
    this.element.style.cssText =
      'position:fixed;pointer-events:none;display:none;font:800 20px/1 system-ui,sans-serif;letter-spacing:0.04em;' +
      'text-shadow:0 2px 0 rgba(0,0,0,0.45),0 0 8px rgba(0,0,0,0.35);';
    document.body.appendChild(this.element);
  }

  show(contact: ContactEvent): void {
    const { label, color } = TEXT[contact.verdict];
    this.style = STYLE[contact.kind];
    this.element.style.fontSize = `${this.style.fontSize}px`;
    this.element.textContent = label;
    this.element.style.color = color;
    this.element.style.display = 'block';
    this.anchor.copy(contact.position);
    this.anchor.x += BESIDE.x;
    this.anchor.y += BESIDE.y;
    this.age = 0;
  }

  update(camera: THREE.Camera, deltaSeconds: number): void {
    const { seconds, rise, punch } = this.style;
    if (this.age >= seconds) return;
    this.age += deltaSeconds;
    const progress = Math.min(this.age / seconds, 1);
    if (progress === 1) {
      this.element.style.display = 'none';
      return;
    }

    this.point.copy(this.anchor);
    this.point.y += rise * progress;
    this.point.project(camera);
    const rect = this.container.getBoundingClientRect();
    const pop = 1 + punch * Math.max(1 - this.age / 0.12, 0); // lands with a small punch
    this.element.style.left = `${rect.left + ((this.point.x + 1) / 2) * rect.width}px`;
    this.element.style.top = `${rect.top + ((1 - this.point.y) / 2) * rect.height}px`;
    this.element.style.transform = `translate(-50%, -50%) scale(${pop})`;
    this.element.style.opacity = `${Math.min((1 - progress) * 3, 1)}`;
  }
}
