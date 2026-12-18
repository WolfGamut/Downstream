'use strict';
// The tray owns the input pipe. Closing it also stops the server on launcher exit.
// No HTTP shutdown endpoint is exposed to browser tabs or other applications.
const { createServer } = require('./server.cjs');
const server = createServer();
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  server.close();
  server.closeAllConnections();
  try {
    await server.exports.close();
    process.exit(0);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
server.once('error', error => {
  console.error(error.code === 'EADDRINUSE' ? 'PORT_BUSY' : error.message);
  process.exit(1);
});
server.listen(8770, '127.0.0.1', () => console.log('READY'));
process.stdin.on('end', stop).on('error', stop).resume();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
