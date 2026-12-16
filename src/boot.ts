// The entry point. It checks that this browser can run the game, then loads it; until then index.html shows a
// loading screen. The game itself is in main.ts, which starts as soon as it is loaded.

const loadingScreen = document.getElementById('loading') as HTMLElement;

function hasWebGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) !== null;
  } catch {
    return false;
  }
}

/** False on a phone or tablet: a touch screen and no mouse, so most likely no keyboard either. */
function hasKeyboard(): boolean {
  return matchMedia('(any-pointer: fine)').matches || !matchMedia('(any-pointer: coarse)').matches;
}

function show(title: string, text: string, action?: { label: string; run: () => void }): void {
  const heading = document.createElement('h1');
  heading.textContent = title;
  const paragraph = document.createElement('p');
  paragraph.textContent = text;
  loadingScreen.replaceChildren(heading, paragraph);
  if (action) {
    const button = document.createElement('button');
    button.textContent = action.label;
    button.addEventListener('click', action.run);
    loadingScreen.append(button);
  }
}

function load(): void {
  show('Beachball', 'Loading…');
  import('./main').then(
    () => loadingScreen.remove(),
    () => show('Something went wrong', 'The game could not load. Check the connection and reload the page.'),
  );
}

if (!hasWebGl()) {
  show(
    'This browser cannot show the game',
    'Beachball needs 3D graphics (WebGL). Try an up-to-date Chrome, Firefox, Edge or Safari with hardware acceleration on.',
  );
} else if (!hasKeyboard()) {
  show('Beachball needs a keyboard', 'It is played with the keys, so play it on a computer.', {
    label: 'Try anyway',
    run: load,
  });
} else {
  load();
}
