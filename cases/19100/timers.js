// Adapted from denoland/deno#19100 (setTimeout/setInterval minimum delay).
// Measures setInterval(1) periods and setTimeout lateness for several delays
// with performance.now(); no external deps, runs on the retained web timer API.
function now() { return performance.now(); }
function q(a, p) {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}
function fmt(a) {
  return {
    n: a.length,
    min: +q(a, 0).toFixed(3),
    p50: +q(a, 0.5).toFixed(3),
    max: +q(a, 1).toFixed(3),
  };
}

async function measureInterval(delay, n) {
  const periods = [];
  await new Promise((resolve) => {
    let last = now();
    let count = 0;
    const id = setInterval(() => {
      const t = now();
      periods.push(t - last);
      last = t;
      if (++count >= n) {
        clearInterval(id);
        resolve();
      }
    }, delay);
  });
  return periods;
}

async function measureTimeout(delay, n) {
  const late = [];
  for (let i = 0; i < n; i++) {
    await new Promise((resolve) => {
      const start = now();
      setTimeout(() => {
        late.push(now() - start - delay);
        resolve();
      }, delay);
    });
  }
  return late;
}

const intervals = await measureInterval(1, 60);
console.log("setInterval(1) periods ms:", JSON.stringify(fmt(intervals)));
console.log("setInterval(1) raw:", JSON.stringify(intervals.map((x) => +x.toFixed(3))));

for (const d of [0, 1, 2, 5, 100]) {
  const late = await measureTimeout(d, d === 100 ? 10 : 20);
  console.log(`setTimeout(${d}) lateness ms:`, JSON.stringify(fmt(late)));
  console.log(`setTimeout(${d}) raw:`, JSON.stringify(late.map((x) => +x.toFixed(3))));
}
