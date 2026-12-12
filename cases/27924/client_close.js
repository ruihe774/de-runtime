// Variant from the later comment on denoland/deno#27924: the *client* calls
// close() but the server never answers the close frame. readyState must not
// stay stuck at CLOSING (2) with no `close` event.
const port = Deno.args[0];
const ws = new WebSocket(`ws://127.0.0.1:${port}`);
let closedFired = false;

ws.onopen = () => {
  console.log(`OPEN rs=${ws.readyState}`);
  ws.close();
  console.log(`AFTER_CLOSE rs=${ws.readyState} (2 = CLOSING)`);
};
ws.onclose = () => {
  closedFired = true;
  console.log(`CLOSE fired rs=${ws.readyState} closedFired=${closedFired}`);
};
ws.onerror = (e) => {
  console.log(`ERROR message=${e.message}`);
};

let ticks = 0;
const ticker = setInterval(() => {
  console.log(`STATE rs=${ws.readyState} closedFired=${closedFired}`);
  ticks++;
  if (ticks >= 4) {
    clearInterval(ticker);
    console.log(`FINAL rs=${ws.readyState} closedFired=${closedFired}`);
    Deno.exit(0);
  }
}, 700);
