import Peer, { DataConnection } from 'peerjs';
import { relayServers } from './relay';

/**
 * Direct browser-to-browser links (WebRTC through PeerJS). PeerJS's free public server only introduces the two
 * browsers; the game itself then goes straight between them, or through our relay (`relay.ts`) when a network
 * does not allow that. A party code is the host's address on that server.
 */

/** Keeps our codes apart from other apps on the same public server, and old versions of the game from new ones. */
const PREFIX = 'beachball-v5-';
// No 0/O or 1/I, which are easy to mix up when a code is read out.
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const PING_MS = 500;
/** Without any message for this long, the other side is gone. */
const SILENT_MS = 8000;
/** Getting a code or joining a party takes a few seconds at most, a bit more through the relay. Some networks never
 * answer at all. */
export const CONNECT_TIMEOUT_MS = 20000;
const RECONNECT_MS = 2000;
/** With this many bytes still waiting to go out, sending more would only make the other side fall further behind. */
const CONGESTED_BYTES = 16000;
/** The same for the quick channel, which only carries news: anything still waiting there is already getting old. */
const FAST_CONGESTED_BYTES = 2000;
/** Both browsers open the quick channel themselves under this agreed number, far from the ones PeerJS uses. */
const FAST_CHANNEL_ID = 100;

export function makePartyCode(): string {
  let code = '';
  for (let index = 0; index < CODE_LENGTH; index += 1) code += CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)];
  return code;
}

/** Tidies what a person typed: upper case, only the letters a code can have. */
export function cleanPartyCode(text: string): string {
  return text.toUpperCase().split('').filter((letter) => CODE_LETTERS.includes(letter)).join('').slice(0, CODE_LENGTH);
}

export const isPartyCode = (code: string): boolean => code.length === CODE_LENGTH;

export const NO_SERVER = 'Could not reach the connection server. This network may be blocking it.';
export const NO_ANSWER = 'The host did not answer. Check that their party is still open.';
const BLOCKED = 'Found the party, but could not connect to the host. One of your networks is blocking it, even through the relay. Try another network.';

/** Errors in words a player understands. */
function describe(error: unknown): string {
  const type = (error as { type?: string } | null)?.type;
  if (type === 'peer-unavailable') return 'No party with that code. Check the code and try again.';
  if (type === 'unavailable-id') return 'That code is taken. Try hosting again.';
  if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
    return NO_SERVER;
  }
  if (type === 'negotiation-failed') return BLOCKED;
  if (type === 'browser-incompatible') return 'This browser cannot play online.';
  return 'The connection failed. Try again.';
}

/**
 * One link to another browser. Messages are JSON. `send` always arrives and in order, but one lost packet holds up
 * everything behind it until it was sent again. `sendFast` never waits: a message may be lost or arrive out of order,
 * so it is for what is soon replaced by something newer. The link measures the round trip with pings and closes
 * itself when the other side goes quiet.
 */
export class Link {
  /** Seconds for a message to go there and back, measured by the pings. */
  roundTrip = 0.1;
  onMessage: (message: unknown) => void = () => {};
  onClose: () => void = () => {};
  private lastHeard = performance.now();
  private readonly timer: number;
  private isClosed = false;
  private readonly fast: RTCDataChannel | null;

  constructor(private readonly connection: DataConnection) {
    this.fast = this.openFast();
    const receive = (data: unknown): void => {
      if (this.isClosed) return;
      this.lastHeard = performance.now();
      const message = data as { t?: string; at?: number };
      if (message.t === '_ping') this.sendFast({ t: '_pong', at: message.at });
      else if (message.t === '_pong' && message.at !== undefined) {
        const measured = (performance.now() - message.at) / 1000;
        this.roundTrip += (measured - this.roundTrip) * 0.3; // smoothed, so one slow ping does not jerk it
      } else this.onMessage(data);
    };
    connection.on('data', receive);
    if (this.fast) this.fast.onmessage = ({ data }) => receive(JSON.parse(data as string));
    connection.on('close', () => this.close());
    connection.on('error', () => this.close());
    this.timer = window.setInterval(() => {
      if (performance.now() - this.lastHeard > SILENT_MS) this.close();
      else this.sendFast({ t: '_ping', at: performance.now() });
    }, PING_MS);
  }

  /** The connection cannot keep up with what is being sent. */
  get isCongested(): boolean {
    if (this.fast?.readyState === 'open') return this.fast.bufferedAmount > FAST_CONGESTED_BYTES;
    return (this.connection.dataChannel?.bufferedAmount ?? 0) > CONGESTED_BYTES;
  }

  send(message: object): void {
    this.sendRaw(message);
  }

  /** Without the quick channel it goes the normal way. */
  sendFast(message: object): void {
    if (this.isClosed) return;
    if (this.fast?.readyState !== 'open') return this.sendRaw(message);
    try {
      this.fast.send(JSON.stringify(message));
    } catch {
      // It is closing or full. Something newer follows anyway.
    }
  }

  close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    window.clearInterval(this.timer);
    this.connection.close();
    this.onClose();
  }

  private openFast(): RTCDataChannel | null {
    try {
      const options = { negotiated: true, id: FAST_CHANNEL_ID, ordered: false, maxRetransmits: 0 };
      return this.connection.peerConnection.createDataChannel('fast', options);
    } catch {
      return null;
    }
  }

  private sendRaw(message: object): void {
    if (!this.isClosed && this.connection.open) void this.connection.send(message);
  }
}

/** A PeerJS end with the relay, if there is one. Made only once the relay passwords are there (or too late). */
async function makePeer(id: string): Promise<Peer> {
  const iceServers = await relayServers();
  return new Peer(id, iceServers === null ? { debug: 0 } : { debug: 0, config: { iceServers } });
}

/** The host's end: has a party code and takes up to `maxGuests` links. */
export class HostPeer {
  onGuest: (link: Link) => void = () => {};
  onError: (message: string) => void = () => {};
  private peer: Peer | null = null;
  private isClosed = false;

  /** Resolves with the party code once the public server has it. */
  readonly ready: Promise<string>;

  constructor(private readonly maxGuests: () => number) {
    const code = makePartyCode();
    this.ready = makePeer(PREFIX + code).then((peer) => {
      this.peer = peer;
      if (this.isClosed) peer.destroy();
      return this.listen(peer, code);
    });
  }

  close(): void {
    this.isClosed = true;
    this.peer?.destroy();
  }

  private listen(peer: Peer, code: string): Promise<string> {
    let isOpen = false;
    const ready = new Promise<string>((resolve, reject) => {
      peer.on('open', () => {
        isOpen = true;
        resolve(code);
      });
      // Once open, the server is only needed for new guests: losing it does not end a game whose links still work.
      peer.on('error', (error) => {
        if (isOpen) return;
        const message = describe(error);
        reject(new Error(message));
        this.onError(message);
      });
    });
    // Without the server nobody new can find the party, so a lost connection to it is made again.
    peer.on('disconnected', () => {
      window.setTimeout(() => {
        if (isOpen && !peer.destroyed && peer.disconnected) peer.reconnect();
      }, RECONNECT_MS);
    });
    peer.on('connection', (connection) => {
      connection.on('open', () => {
        const link = new Link(connection);
        if (this.maxGuests() <= 0) {
          link.send({ t: 'full' });
          window.setTimeout(() => link.close(), 300);
          return;
        }
        this.onGuest(link);
      });
    });
    return ready;
  }
}

/** A guest's end: one link to the host of a party code. */
export class GuestPeer {
  private peer: Peer | null = null;
  private connection: DataConnection | null = null;
  private isClosed = false;

  /** What it is still waiting for, in words, for when that takes too long. */
  get stuckAt(): string {
    if (this.connection === null) return NO_SERVER;
    const hasAnswer = Boolean(this.connection.peerConnection?.remoteDescription);
    return hasAnswer && !this.connection.open ? BLOCKED : NO_ANSWER;
  }

  /** Resolves with the link once it is open. */
  readonly link: Promise<Link>;

  constructor(code: string) {
    // With a name of its own: without one PeerJS asks the server for it first, and cannot be stopped while it waits.
    this.link = makePeer(`${PREFIX}guest-${Math.random().toString(36).slice(2, 12)}`).then((peer) => {
      this.peer = peer;
      if (this.isClosed) peer.destroy();
      return new Promise<Link>((resolve, reject) => {
        peer.on('error', (error) => reject(new Error(describe(error))));
        peer.on('open', () => {
          const connection = this.connection = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
          connection.on('open', () => resolve(new Link(connection)));
          connection.on('error', (error) => reject(new Error(describe(error))));
        });
      });
    });
  }

  close(): void {
    this.isClosed = true;
    this.peer?.destroy();
  }
}
