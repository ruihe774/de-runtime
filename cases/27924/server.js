// Adapted from denoland/deno#27924: server calls socket.close() as soon as the
// connection opens. A client that ignores the server's close frame (never
// responds) must not leave the socket stuck in CLOSING forever with no `close`
// event. The server prints state every 500ms; the driver observes it.
let nextId = 1;
let opened = 0;
let closed = 0;
let lastSocket = null;

const server = Deno.serve({
  hostname: "127.0.0.1",
  port: 0,
  onListen({ port }) {
    console.log(`PORT ${port}`);
  },
}, (request) => {
  const id = nextId++;
  const { socket, response } = Deno.upgradeWebSocket(request);
  lastSocket = socket;

  socket.onopen = () => {
    opened++;
    console.log(
      `EV OPEN id=${id} opened=${opened} closed=${closed} rs=${socket.readyState}`,
    );
    socket.close();
    console.log(
      `EV AFTER_CLOSE id=${id} rs=${socket.readyState} (2 = CLOSING)`,
    );
  };
  socket.onclose = () => {
    closed++;
    console.log(
      `EV CLOSE id=${id} opened=${opened} closed=${closed} rs=${socket.readyState}`,
    );
  };
  socket.onerror = (e) => {
    console.log(`EV ERROR id=${id} message=${e.message}`);
  };
  return response;
});

const ticker = setInterval(() => {
  console.log(
    `STATE opened=${opened} closed=${closed} lastRs=${
      lastSocket ? lastSocket.readyState : "none"
    }`,
  );
}, 500);

// Bounded run; the driver disconnects its client before this fires.
setTimeout(() => {
  console.log(`FINAL opened=${opened} closed=${closed}`);
  clearInterval(ticker);
  Deno.exit(0);
}, 8000);
