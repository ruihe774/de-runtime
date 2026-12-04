function coveredByWorker() {
  return "ready";
}
postMessage(coveredByWorker());
setInterval(() => {}, 5000);
