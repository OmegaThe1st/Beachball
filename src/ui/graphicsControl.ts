import { Graphics } from '../core/graphics';

/** The switch between high and low graphics in the menu. */
export function createGraphicsControl(graphics: Graphics): HTMLElement {
  const toggle = document.createElement('button');
  toggle.className = 'menu-graphics';
  const show = (): void => {
    toggle.textContent = graphics.level === 'high' ? 'Graphics: High' : 'Graphics: Low (faster)';
  };
  toggle.addEventListener('click', () => {
    graphics.level = graphics.level === 'high' ? 'low' : 'high';
    show();
  });
  show();
  return toggle;
}
