import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import type { CharacterLoadout, ServerToClientMessage } from '../shared/types.ts';

const tsxCli = 'node_modules/tsx/dist/cli.mjs';
const srv = spawn(process.execPath, [tsxCli, 'server/index.ts'], {
  env: { ...process.env, PORT: '3099' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

function killServerTree(): void {
  if (srv.pid) {
    try {
      if (process.platform === 'win32') {
        execSync(`taskkill /PID ${srv.pid} /T /F`, { stdio: 'ignore' });
      } else {
        srv.kill('SIGKILL');
      }
    } catch {
      // ignore if already exited
    }
  }
}

function waitMsg<T extends ServerToClientMessage['type']>(
  ws: WebSocket,
  type: T,
  pred: (msg: Extract<ServerToClientMessage, { type: T }>) => boolean = () => true
): Promise<Extract<ServerToClientMessage, { type: T }>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${type}`)), 5000);
    const handler = (raw: WebSocket.RawData) => {
      const parsed = JSON.parse(String(raw)) as ServerToClientMessage;
      if (parsed.type === type) {
        const typed = parsed as Extract<ServerToClientMessage, { type: T }>;
        if (pred(typed)) {
          clearTimeout(timer);
          ws.off('message', handler);
          resolve(typed);
        }
      }
    };
    ws.on('message', handler);
  });
}

try {
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Server start timeout')), 5000);
    srv.stdout.on('data', (d) => {
      if (String(d).includes('listening')) {
        clearTimeout(t);
        resolve();
      }
    });
    srv.stderr.on('data', (d) => {
      const txt = String(d);
      if (txt.trim()) console.error(txt);
    });
  });

  const c1 = new WebSocket('ws://localhost:3099/ws');
  const c2 = new WebSocket('ws://localhost:3099/ws');

  await Promise.all([waitMsg(c1, 'welcome'), waitMsg(c2, 'welcome')]);

  const loadout: CharacterLoadout = {
    displayName: 'Tester',
    skinTone: '#e0a984',
    hairColor: '#111111',
    hairStyle: 'short',
    jerseyColor: '#1d4ed8',
    shortsColor: '#111111',
    shoeColor: '#ffffff',
    racketId: 'aero-club',
  };

  c1.send(JSON.stringify({ type: 'create_party', name: 'Host', format: '2v2', loadout }));
  const p1 = await waitMsg(c1, 'party_state');
  const code = p1.party.code;
  assert.equal(code.length, 5);

  c2.send(JSON.stringify({ type: 'join_party', code, name: 'Guest', loadout }));
  const p2 = await waitMsg(c2, 'party_state', (m) => m.party.members.length === 2);
  assert.equal(p2.party.members.length, 2);

  c1.send(JSON.stringify({ type: 'start_match' }));
  const started = await waitMsg(c1, 'match_started');
  assert.equal(started.format, '2v2');
  assert.equal(started.playersMeta?.length, 4);

  const snap = await waitMsg(c1, 'match_wire_snapshot');
  assert.equal(snap.snapshot.players.length, 4);

  console.log('PARTY SERVER SMOKE TEST PASSED:', {
    code,
    members: p2.party.members.length,
    playersInMatch: snap.snapshot.players.length,
  });

  c1.close();
  c2.close();
} finally {
  killServerTree();
}
