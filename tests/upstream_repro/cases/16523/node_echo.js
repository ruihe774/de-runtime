// Node baseline: readline line echo, as in the issue.
const net = require("node:net");
const readline = require("node:readline");
const server = net.createServer((socket) => {
  const rl = readline.createInterface({ input: socket });
  rl.on("line", (line) => socket.write(line + "\n"));
});
server.listen(0, "127.0.0.1", () => {
  console.log("READY " + server.address().port);
});
