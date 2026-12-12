// Adapted from denoland/deno#18996: recursive Deno.remove/removeSync on
// directories. The original report is Windows + network drive (Google Drive)
// specific: the directory is deleted but a NotFound (os error 2) is thrown.
// This case establishes the retained-API baseline on this platform.
const root = Deno.args[0];

function attempt(label, fn) {
  try {
    fn();
    console.log(`${label}: OK`);
  } catch (e) {
    console.log(`${label}: ${e.name}: ${e.message}`);
  }
}

// Fresh tree.
try {
  Deno.removeSync(root, { recursive: true });
} catch {
  /* not present */
}
Deno.mkdirSync(root, { recursive: true });
Deno.mkdirSync(`${root}/new_dir`);
Deno.mkdirSync(`${root}/new_dir/empty_dir`);
Deno.mkdirSync(`${root}/new_dir/not_empty`);
await Deno.writeTextFile(`${root}/new_dir/not_empty/hello.txt`, "Hello World!");

attempt("removeSync(empty_dir, recursive)", () =>
  Deno.removeSync(`${root}/new_dir/empty_dir`, { recursive: true }));
console.log(
  "empty_dir exists after:",
  (() => {
    try {
      Deno.statSync(`${root}/new_dir/empty_dir`);
      return true;
    } catch {
      return false;
    }
  })(),
);

attempt("removeSync(not_empty, recursive)", () =>
  Deno.removeSync(`${root}/new_dir/not_empty`, { recursive: true }));
console.log(
  "not_empty exists after:",
  (() => {
    try {
      Deno.statSync(`${root}/new_dir/not_empty`);
      return true;
    } catch {
      return false;
    }
  })(),
);

// The full tree, as in the report.
Deno.mkdirSync(`${root}/new_dir/empty_dir`);
Deno.mkdirSync(`${root}/new_dir/not_empty`);
await Deno.writeTextFile(`${root}/new_dir/not_empty/hello.txt`, "Hello World!");
attempt("removeSync(new_dir, recursive)", () =>
  Deno.removeSync(`${root}/new_dir`, { recursive: true }));
console.log(
  "new_dir exists after:",
  (() => {
    try {
      Deno.statSync(`${root}/new_dir`);
      return true;
    } catch {
      return false;
    }
  })(),
);

// Async form.
Deno.mkdirSync(`${root}/async_dir/empty_dir`, { recursive: true });
await attemptAsync("remove(async_dir/empty_dir, recursive)", () =>
  Deno.remove(`${root}/async_dir/empty_dir`, { recursive: true }));
await attemptAsync("remove(root, recursive)", () =>
  Deno.remove(root, { recursive: true }));

async function attemptAsync(label, fn) {
  try {
    await fn();
    console.log(`${label}: OK`);
  } catch (e) {
    console.log(`${label}: ${e.name}: ${e.message}`);
  }
}
