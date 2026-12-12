// Control: no worker at all, same timer schedule. Should exit at ~5s.
let beats = 0;
const timer = setInterval(() => {
  beats++;
  console.log("heartbeat " + beats);
}, 500);

setTimeout(() => {
  console.log("main done, beats=" + beats);
  clearInterval(timer);
}, 5000);
