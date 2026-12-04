// Issue 36446: after `await Deno.writeTextFile`, does the file immediately
// exist for a subsequent check? The issue used std's `exists`/`existsSync`;
// those are not Deno namespace APIs, so this uses the retained equivalents
// Deno.stat (async) and Deno.statSync. It also covers the reported variants
// (async write + async check, async write + sync check, sync write + async
// check). Kept to 20 small writes, no stress.
const outDir = Deno.args[0];
await Deno.mkdir(outDir, { recursive: true });

async function checkAsync(path) {
  try {
    await Deno.stat(path);
    return true;
  } catch {
    return false;
  }
}
function checkSync(path) {
  try {
    Deno.statSync(path);
    return true;
  } catch {
    return false;
  }
}

const failures = [];
for (let i = 0; i < 20; i++) {
  const asyncPath = `${outDir}/async-${i}.txt`;
  await Deno.writeTextFile(asyncPath, `payload-${i}`);
  const asyncAfterAsync = await checkAsync(asyncPath);
  const asyncAfterSync = checkSync(asyncPath);

  const syncPath = `${outDir}/sync-${i}.txt`;
  Deno.writeTextFileSync(syncPath, `payload-${i}`);
  const syncAfterAsync = await checkAsync(syncPath);

  if (!asyncAfterAsync || !asyncAfterSync || !syncAfterAsync) {
    failures.push({ i, asyncAfterAsync, asyncAfterSync, syncAfterAsync });
  }
}

console.log(JSON.stringify({
  iterations: 20,
  failures: failures.length,
  details: failures.slice(0, 5),
}));
console.log("last async-written file exists after await:", await checkAsync(`${outDir}/async-19.txt`));
