/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// `--allow-net=:PORT` and `--deny-net=:PORT` cover the local hosts on that
// port: the flags are expanded before the permission is built (as upstream).
try {
  const response = await fetch("http://127.0.0.1:18431/remote.ts");
  console.log("status", response.status);
} catch (error) {
  console.log("error", (error as Error).name);
}
