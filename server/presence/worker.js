import { DurableObject } from 'cloudflare:workers';

/**
 * Counts the people who have the game open, and hands out passwords for the relay (`/turn`). Every open game keeps
 * one WebSocket here, and gets the number each time it changes. Tabs of the same browser send the same id and count once. Matches go straight between the players, or
 * through Cloudflare's relay (TURN) when their networks do not allow that; this server only gives out its passwords,
 * using the key in the secrets TURN_KEY_ID and TURN_KEY_API_TOKEN.
 */

const PATH = '/online';
const TURN_PATH = '/turn';
/** Relay passwords last a day: long enough for any party, short enough that a copied one soon stops working. */
const TURN_TTL_SECONDS = 86_400;
/** Port 53 is DNS's; browsers wait a long time on it before giving up, so those addresses are left out. */
const SKIP_PORT_53 = /:53(\?|$)/;
/** The game says "ping" every 25 s. Without one for this long it is gone, even if its connection never closed. */
const STALE_MS = 70_000;
const SWEEP_MS = 60_000;
/** Changes within this time go out together. */
const BROADCAST_MS = 1_000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === TURN_PATH) return relayPasswords(request, env);
    if (url.pathname !== PATH) return new Response('Not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    if (!env.ALLOWED_ORIGINS.split(' ').includes(request.headers.get('Origin'))) return new Response('Forbidden', { status: 403 });
    if (!/^[\w-]{8,64}$/.test(url.searchParams.get('id') ?? '')) return new Response('Bad id', { status: 400 });
    return env.PRESENCE.get(env.PRESENCE.idFromName('all')).fetch(request);
  },
};

/** Short-lived passwords for Cloudflare's relay, as RTCIceServer entries: { iceServers: [...] }. */
async function relayPasswords(request, env) {
  const origin = request.headers.get('Origin');
  if (!env.ALLOWED_ORIGINS.split(' ').includes(origin)) return new Response('Forbidden', { status: 403 });
  const headers = { 'Access-Control-Allow-Origin': origin, 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (request.method !== 'GET') return new Response('Expected GET', { status: 405, headers });
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return new Response('No relay', { status: 503, headers });
  const answer = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TURN_TTL_SECONDS }),
    },
  );
  if (!answer.ok) return new Response('Relay unavailable', { status: 502, headers });
  const { iceServers } = await answer.json();
  const servers = (Array.isArray(iceServers) ? iceServers : [iceServers]).map((server) => ({
    ...server,
    urls: [server.urls].flat().filter((url) => !SKIP_PORT_53.test(url)),
  }));
  return Response.json({ iceServers: servers }, { headers });
}

export class Presence extends DurableObject {
  lastSent = -1;

  constructor(ctx, env) {
    super(ctx, env);
    // Answered without waking this object up, which keeps it free while nobody comes or goes.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const id = new URL(request.url).searchParams.get('id');
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [id]);
    server.serializeAttachment({ since: Date.now() });
    server.send(JSON.stringify({ online: this.count() }));
    await this.wakeIn(BROADCAST_MS);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketClose() {
    await this.wakeIn(BROADCAST_MS);
  }

  async webSocketError() {
    await this.wakeIn(BROADCAST_MS);
  }

  async alarm() {
    for (const socket of this.ctx.getWebSockets()) if (this.isStale(socket)) socket.close(1001, 'Silent');
    const online = this.count();
    if (online !== this.lastSent) {
      this.lastSent = online;
      for (const socket of this.live()) socket.send(JSON.stringify({ online }));
    }
    if (online > 0) await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS);
  }

  count() {
    return new Set(this.live().map((socket) => this.ctx.getTags(socket)[0])).size;
  }

  live() {
    return this.ctx.getWebSockets().filter((socket) => socket.readyState === WebSocket.OPEN && !this.isStale(socket));
  }

  isStale(socket) {
    const heard = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? socket.deserializeAttachment().since;
    return Date.now() - heard > STALE_MS;
  }

  /** There is one alarm: only ever move it forward. */
  async wakeIn(ms) {
    const at = Date.now() + ms;
    const next = await this.ctx.storage.getAlarm();
    if (next === null || next > at) await this.ctx.storage.setAlarm(at);
  }
}
