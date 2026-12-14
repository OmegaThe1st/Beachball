import { GameSounds } from '../audio/gameSounds';

/** The sound switch and the volume slider in the menu. */
export function createSoundControl(sounds: GameSounds): HTMLElement {
  const element = document.createElement('div');
  element.className = 'menu-sound';

  const toggle = document.createElement('button');
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.max = '100';
  slider.value = String(Math.round(sounds.volume * 100));
  slider.setAttribute('aria-label', 'Volume');

  const show = (): void => {
    toggle.textContent = sounds.isMuted ? 'Sound off' : 'Sound on';
    slider.style.opacity = sounds.isMuted ? '0.4' : '1';
  };
  toggle.addEventListener('click', () => {
    sounds.change({ isMuted: !sounds.isMuted });
    show();
  });
  slider.addEventListener('input', () => {
    sounds.change({ volume: Number(slider.value) / 100, isMuted: false });
    show();
  });
  slider.addEventListener('change', () => sounds.preview());

  show();
  element.append(toggle, slider);
  return element;
}
