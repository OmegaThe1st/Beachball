/**
 * The relay (a TURN server) for players who cannot connect straight to each other, such as on a school network or a
 * Wi-Fi that keeps its devices apart. Browsers still try the direct way first; only what fails goes through it.
 * The server in `server/presence` hands out passwords that last a day, so no secret is in the game.
 */

/** The player count's address, `wss://<worker>/online`; the relay passwords come from `/turn` on the same worker. */
const PRESENCE_URL: string | undefined = import.meta.env.VITE_PRESENCE_URL;
/** Passwords last a day (see the worker); getting new ones after an hour leaves a long party plenty of time. */
const REFRESH_MS = 60 * 60 * 1000;
/** Hosting or joining waits this long at most for the passwords, then goes on without the relay. */
const WAIT_MS = 4000;

let cached: { at: number; servers: Promise<RTCIceServer[] | null> } | null = null;

function relayUrl(): string | null {
  if (!PRESENCE_URL) return null;
  const url = new URL(PRESENCE_URL);
  url.protocol = url.protocol === 'ws:' ? 'http:' : 'https:';
  url.pathname = '/turn';
  url.search = '';
  return url.toString();
}

async function fetchServers(url: string): Promise<RTCIceServer[] | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const { iceServers } = (await response.json()) as { iceServers?: RTCIceServer[] };
    return Array.isArray(iceServers) && iceServers.length > 0 ? iceServers : null;
  } catch {
    return null;
  }
}

/** Starts getting the passwords, unless fresh ones are already there or on their way. */
function prefetchRelay(): void {
  const url = relayUrl();
  if (url === null || (cached !== null && performance.now() - cached.at < REFRESH_MS)) return;
  const servers = fetchServers(url);
  cached = { at: performance.now(), servers };
  // A failed fetch is not kept, so the next host or join tries again.
  void servers.then((result) => {
    if (result === null && cached?.servers === servers) cached = null;
  });
}

/** The servers for a new connection, or null to use PeerJS's own. */
export async function relayServers(): Promise<RTCIceServer[] | null> {
  prefetchRelay();
  if (cached === null) return null;
  const late = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), WAIT_MS));
  return Promise.race([cached.servers, late]);
}
