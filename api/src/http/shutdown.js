// Graceful shutdown. Railway (and Docker, Kubernetes...) stop a service by sending SIGTERM,
// then kill it for real a few seconds later. On SIGTERM we:
//   1. stop accepting new connections (server.close),
//   2. let requests already in flight finish (a student's "Start mission" isn't cut in half),
//   3. close the database pool, then exit 0.
// If that takes longer than `timeoutMs`, exit 1 anyway rather than hang.
// Analogy: a shop at closing time locks the door but serves the customers already inside.

function installGracefulShutdown({ server, pool, timeoutMs = 10_000, logger = console, proc = process }) {
  let shuttingDown = false;

  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.log(`${signal} received: finishing in-flight requests, then shutting down`);

    const force = setTimeout(() => {
      logger.error(`Shutdown took longer than ${timeoutMs}ms; exiting anyway`);
      proc.exit(1);
    }, timeoutMs);
    force.unref(); // this timer alone must not keep the process alive

    try {
      const closed = new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      // Idle keep-alive connections would otherwise hold close() open until they time out.
      // Busy ones are left alone and close once their response is sent.
      server.closeIdleConnections?.();
      await closed;
      await pool.end();
      clearTimeout(force);
      logger.log('Shutdown complete');
      proc.exit(0);
    } catch (err) {
      logger.error('Shutdown failed:', err);
      proc.exit(1);
    }
  }

  proc.on('SIGTERM', () => shutdown('SIGTERM'));
  proc.on('SIGINT', () => shutdown('SIGINT'));
  return shutdown;
}

module.exports = { installGracefulShutdown };
