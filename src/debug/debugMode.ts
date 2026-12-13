// TEMPORARY: the switch for all debug tools. They only work in practice mode.
// Each tool listens for keys through onDebugKey and undoes its own changes in onDebugOff.

let isActive = false;
let arePanelsHidden = false;
const panels: HTMLElement[] = [];
const offHandlers: (() => void)[] = [];

/** Turns every debug key and panel on or off. Off also puts back whatever the tools had changed. */
export function setDebugActive(active: boolean): void {
  isActive = active;
  arePanelsHidden = false;
  showPanels();
  if (!active) for (const handler of offHandlers) handler();
}

export function togglePanels(): void {
  arePanelsHidden = !arePanelsHidden;
  showPanels();
}

/** Calls `handler` with the key's code for every press in practice mode. */
export function onDebugKey(handler: (code: string) => void): void {
  window.addEventListener('keydown', (event) => {
    if (!isActive || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    handler(event.code);
  });
}

export function onDebugOff(handler: () => void): void {
  offHandlers.push(handler);
}

/** A text panel in a corner of the screen. `place` is CSS, for example "top:8px;left:8px;". */
export function createDebugPanel(place: string): HTMLElement {
  const panel = document.createElement('pre');
  panel.style.cssText =
    `position:fixed;${place}margin:0;padding:8px 10px;background:rgba(0,0,0,0.6);color:#fff;` +
    'font:12px/1.4 monospace;pointer-events:none;border-radius:4px;white-space:pre;';
  panels.push(panel);
  document.body.appendChild(panel);
  showPanels();
  return panel;
}

function showPanels(): void {
  for (const panel of panels) panel.style.display = isActive && !arePanelsHidden ? 'block' : 'none';
}
