// Start the HTTP server and resolve only once the port is actually bound.
// Express 5 passes startup errors (EADDRINUSE, EACCES) to the listen callback
// instead of throwing; if that argument is ignored the process prints
// "listening" and then exits silently. This helper turns it into a rejection.
function listen(app, port) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, (err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(server);
    });
  });
}

module.exports = { listen };
