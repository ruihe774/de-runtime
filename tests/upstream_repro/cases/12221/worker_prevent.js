self.addEventListener("unhandledrejection", (e) => {
  console.log("WORKER unhandledrejection: " + e.reason.message);
  e.preventDefault();
});
(async () => {
  throw new Error("reject-prevented");
})();
