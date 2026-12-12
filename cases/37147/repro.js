// Issue 37147: close event code on a failed connection.
const ws = new WebSocket("ws://127.0.0.1:9"); // nothing listens on port 9
let error = false;
ws.onerror = () => { error = true; };
ws.onclose = (e) =>
  console.log(
    "error:",
    error,
    "close:",
    e.code,
    JSON.stringify(e.reason),
    e.wasClean,
  );
