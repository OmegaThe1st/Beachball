// Corner marks pointing out (to enter) or in (to leave full screen).
const ENTER = 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5';
const LEAVE = 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5';

/** A small square button that turns full screen on and off. Null where the browser does not allow it. */
export function createFullscreenButton(): HTMLButtonElement | null {
  if (!document.fullscreenEnabled) return null;
  const button = document.createElement('button');
  button.className = 'menu-icon';
  const show = (): void => {
    const isOn = document.fullscreenElement !== null;
    const label = isOn ? 'Exit full screen' : 'Full screen';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
      stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${isOn ? LEAVE : ENTER}"/></svg>`;
  };
  button.addEventListener('click', () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
  });
  document.addEventListener('fullscreenchange', show);
  show();
  return button;
}
