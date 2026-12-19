import { DurableObject } from 'cloudflare:workers';

/**
 * Counts the people who have the game open. Every open game keeps one WebSocket here, and gets the number each time
 * it changes. Tabs of the same browser send the same id and count once. This is the only thing the server does:
 * matches still go straight between the players.
 */

const PATH = '/online';
/** The game says "ping" every 25 s. Without one for this long it is gone, even if its connection never closed. */
const STALE_MS = 70_000;
const SWEEP_MS = 60_000;
/** Changes within this time go out together. */
const BROADCAST_MS = 1_000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== PATH) return new Response('Not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    if (!env.ALLOWED_ORIGINS.split(' ').includes(request.headers.get('Origin'))) return new Response('Forbidden', { status: 403 });
    if (!/^[\w-]{8,64}$/.test(url.searchParams.get('id') ?? '')) return new Response('Bad id', { status: 400 });
    return env.PRESENCE.get(env.PRESENCE.idFromName('all')).fetch(request);
  },
};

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
