import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { checkedURL } from './fetch.mjs';

// The proxy pins browser traffic too, including CONNECT and WebSocket upgrades.
export async function proxy(env = process.env) {
  let ownOrigin, blocked = 0, stopping = false;
  const sockets = new Set();
  const track = socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); return socket; };
  const check = async url => {
    try {
      if (env.LBU_NO_INTERNET === '1' && new URL(url).origin !== ownOrigin) throw new Error('Network access is disabled.');
      const checked = await checkedURL(url, { ownOrigin });
      if (stopping) throw new Error('Browser proxy closed.');
      return checked;
    } catch (e) { blocked++; throw e; }
  };
  const tunnel = async (url, client, head, connect = true, request) => {
    try {
      const { url: target, addresses } = await check(url), address = addresses[0];
      const socket = track(net.connect({ host: address.address, family: address.family, port: Number(target.port) || (target.protocol === 'https:' ? 443 : 80) }));
      socket.on('error', () => client.destroy()); client.on('error', () => socket.destroy());
      socket.setTimeout(15000, () => socket.destroy());
      await once(socket, 'connect');
      if (connect) client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      else {
        const headers = Object.entries(request.headers).filter(([key]) => !key.startsWith('proxy-')).map(([key, value]) => `${key}: ${value}`).join('\r\n');
        socket.write(`${request.method} ${target.pathname}${target.search} HTTP/1.1\r\n${headers}\r\n\r\n`);
      }
      if (head.length) socket.write(head); client.pipe(socket); socket.pipe(client);
      client.once('close', () => socket.destroy()); socket.once('close', () => client.destroy());
    } catch { client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); }
  };
  const server = http.createServer(async (req, res) => {
    try {
      const { url, addresses } = await check(req.url), chosen = addresses[0];
      if (url.protocol !== 'http:') throw new Error('Use CONNECT for HTTPS.');
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([key]) => !key.startsWith('proxy-')));
      const outgoing = http.request(url, { method: req.method, headers, lookup: (_host, options, cb) => options?.all ? cb(null, [chosen]) : cb(null, chosen.address, chosen.family) }, incoming => { res.writeHead(incoming.statusCode, incoming.headers); incoming.pipe(res); });
      outgoing.on('socket', track); outgoing.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      outgoing.setTimeout(15000, () => outgoing.destroy()); req.on('error', () => outgoing.destroy()); req.pipe(outgoing);
    } catch { res.writeHead(403); res.end('Address refused.'); }
  });
  server.on('connection', track);
  server.on('connect', (req, socket, head) => tunnel(`https://${req.url}`, socket, head));
  server.on('upgrade', (req, socket, head) => tunnel(req.url.replace(/^ws:/, 'http:'), socket, head, false, req));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return { address: `http://127.0.0.1:${server.address().port}`, get blocked() { return blocked; }, setOrigin(origin) { ownOrigin = origin; }, async close() { stopping = true; for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); } };
}
