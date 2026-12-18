/**
 * TCP fault-injection proxy used by the PostgreSQL resilience suite.
 *
 * It forwards connections to a real PostgreSQL server while letting a test
 * sever the network path (destroying established sockets and refusing new
 * connections) and then bring the same endpoint back. This reproduces a
 * database outage from the application's point of view without stopping the
 * shared test server.
 */
import net from 'node:net';

export async function createFaultProxy({ targetHost = '127.0.0.1', targetPort, host = '127.0.0.1', port = 0 } = {}) {
  if (typeof targetHost !== 'string' || !targetHost) throw new Error('targetHost is required');
  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) throw new Error('targetPort is required');

  let server = null;
  let online = false;
  let closed = false;
  let listenPort = port;
  const sockets = new Set();

  const track = socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    return socket;
  };

  const destroyAll = () => {
    for (const socket of [...sockets]) socket.destroy();
    sockets.clear();
  };

  async function start() {
    if (online) return listenPort;
    if (closed) throw new Error('Fault proxy is closed');
    await new Promise((resolve, reject) => {
      const candidate = net.createServer(client => {
        if (!online || closed) { client.destroy(); return; }
        const upstream = track(net.connect({ host: targetHost, port: targetPort }));
        track(client);
        const teardown = () => {
          client.destroy();
          upstream.destroy();
        };
        client.on('error', teardown);
        upstream.on('error', teardown);
        client.on('close', () => upstream.destroy());
        upstream.on('close', () => client.destroy());
        client.pipe(upstream);
        upstream.pipe(client);
      });
      const onError = error => reject(error);
      candidate.once('error', onError);
      candidate.listen(listenPort, host, () => {
        candidate.off('error', onError);
        server = candidate;
        listenPort = candidate.address().port;
        online = true;
        resolve();
      });
    });
    return listenPort;
  }

  async function down() {
    if (!server) { online = false; return; }
    online = false;
    destroyAll();
    const active = server;
    server = null;
    await new Promise(resolve => active.close(() => resolve()));
  }

  async function up() {
    if (closed) throw new Error('Fault proxy is closed');
    return start();
  }

  async function close() {
    closed = true;
    await down();
  }

  function urlFor(databaseUrl) {
    const url = new URL(databaseUrl);
    url.hostname = host;
    url.port = String(listenPort);
    return url.toString();
  }

  await start();
  return {
    get port() { return listenPort; },
    get online() { return online; },
    urlFor,
    down,
    up,
    close,
  };
}
