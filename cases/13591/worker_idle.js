// Control: worker that is alive (setInterval) but never blocks in a syscall.
setInterval(() => {}, 1000);
console.log("worker: idle");
