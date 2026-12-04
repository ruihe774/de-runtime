console.log("WORKER reject start");
(async () => {
  throw new Error("reject-boom");
})();
