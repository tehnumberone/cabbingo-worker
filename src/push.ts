import { DurableObject } from 'cloudflare:workers';

// One TeamPush object per team, only in the plugin copy (wrangler.plugin.toml; the Loot Logger copy's from before):
// every Cabbingo plugin of the team that is logged in holds a WebSocket to it (GET /plugin/<key>/push). When a sync
// brings the team a finished side it did not have, the object says "finished" on every socket ("board" for another
// board change) and each plugin asks for its team at once, so a teammate's popup comes with the finishing player's,
// not at its next poll (user, 2026-11-02). The poll stays, every minute while the socket is down.
//
// Free plan: the plugins send nothing and there are no timers, so the object hibernates between finishes and an idle
// socket costs nothing; WebSocket pings are answered without waking it.

const MAX_SOCKETS = 100; // per team; a team has at most 50 players, some with two clients

export class TeamPush extends DurableObject {
  async fetch(req: Request): Promise<Response> {
    // finished: a side was finished (popups); board: the in-game board changed otherwise. Either way the plugin refetches.
    const say = new URL(req.url).pathname.slice(1);
    if (say === 'finished' || say === 'board') {
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.send(say);
        } catch {
          // closing already
        }
      }
      return new Response(null, { status: 204 });
    }
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response('Too many connections', { status: 429 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  // the plugins have nothing to say here
  async webSocketMessage() {}

  // answer a plugin's close (logout, hop) with a close frame, else the socket just ends and OkHttp logs an EOFException
  async webSocketClose(ws: WebSocket) {
    try {
      ws.close(1000);
    } catch {
      // closed already (the runtime answered it)
    }
  }
}
