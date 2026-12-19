/**
 * How many people have the game open, as counted by the server in `server/presence`. One connection stays open and the
 * server sends the number when it changes, so nothing is asked again and again.
 */

/** Set when building (see `server/presence/wrangler.toml`). Without it there is no count, and nothing is shown. */
const URL_SETTING: string | undefined = import.meta.env.VITE_PRESENCE_URL;
const ID_KEY = 'beachball.presenceId';
const PING_MS = 25000;
/** Without an answer for this long the connection is dead, even if the browser did not notice. */
const SILENT_MS = 60000;
const RETRY_MS = { first: 2000, max: 120000 };

/** The number, or null while it is not known. */
export function watchPlayerCount(onChange: (online: number | null) => void): void {
  if (!URL_SETTING) return;
  const url = `${URL_SETTING}?id=${browserId()}`;
  let retryMs = RETRY_MS.first;
  onChange(null);

  const connect = (): void => {
    const socket = new WebSocket(url);
    let lastHeard = performance.now();
    let isDone = false;
    const timer = window.setInterval(() => {
      if (performance.now() - lastHeard > SILENT_MS) finish();
      else if (socket.readyState === WebSocket.OPEN) socket.send('ping');
    }, PING_MS);
    /** Once per connection, however it ended: try again later, waiting longer each time. */
    const finish = (): void => {
      if (isDone) return;
      isDone = true;
      window.clearInterval(timer);
      socket.close();
      onChange(null); // an old number would be a wrong one
      window.setTimeout(connect, retryMs * (0.75 + Math.random() / 2));
      retryMs = Math.min(retryMs * 2, RETRY_MS.max);
    };
    socket.onmessage = ({ data }) => {
      if (isDone) return;
      lastHeard = performance.now();
      if (data === 'pong') return;
      const online = readCount(data);
      if (online === null) return;
      retryMs = RETRY_MS.first;
      onChange(online);
    };
    socket.onclose = finish;
    socket.onerror = finish;
  };
  connect();
}

function readCount(data: unknown): number | null {
  try {
    const { online } = JSON.parse(String(data)) as { online?: unknown };
    return typeof online === 'number' && Number.isInteger(online) && online >= 0 ? online : null;
  } catch {
    return null;
  }
}

/** A random name for this browser, so that a second tab is not a second player. */
function browserId(): string {
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  try {
    const known = localStorage.getItem(ID_KEY);
    if (known) return known;
    localStorage.setItem(ID_KEY, fresh);
  } catch {
    // Storage may be blocked; then every tab counts.
  }
  return fresh;
}
