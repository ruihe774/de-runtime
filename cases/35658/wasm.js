// Pilot for issue 35658: hand-assembled wasm module importing a shared memory.
// Exports size() -> memory.size, spin() -> loops until memory.size >= 3,
// spinLoad() -> loops on word 0 until nonzero, then loads the word at 131072
// (inside a memory that was 1 page when the function started).

export function moduleBytes() {
  return new Uint8Array([
    // magic + version
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    // type section: () -> i32
    0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f,
    // import section: env.mem shared memory min 1 max 16
    0x02, 0x0d, 0x01, 0x03, 0x65, 0x6e, 0x76, 0x03, 0x6d, 0x65, 0x6d,
    0x02, 0x03, 0x01, 0x10,
    // function section: 3 functions of type 0
    0x03, 0x04, 0x03, 0x00, 0x00, 0x00,
    // export section: "size" func 0, "spin" func 1, "spinLoad" func 2
    0x07, 0x1a, 0x03,
    0x04, 0x73, 0x69, 0x7a, 0x65, 0x00, 0x00,
    0x04, 0x73, 0x70, 0x69, 0x6e, 0x00, 0x01,
    0x08, 0x73, 0x70, 0x69, 0x6e, 0x4c, 0x6f, 0x61, 0x64, 0x00, 0x02,
    // code section
    0x0a, 0x2a, 0x03,
    // func 0: local decls 0; memory.size 0
    0x04, 0x00, 0x3f, 0x00, 0x0b,
    // func 1: (local decls 0)
    //   loop { memory.size; i32.const 3; i32.lt_u; br_if 0 }
    //   memory.size
    0x0e, 0x00,
    0x03, 0x40, 0x3f, 0x00, 0x41, 0x03, 0x49, 0x0d, 0x00, 0x0b,
    0x3f, 0x00, 0x0b,
    // func 2: (local decls 0)
    //   loop { i32.const 0; i32.load; i32.eqz; br_if 0 }
    //   i32.const 131072; i32.load
    0x14, 0x00,
    0x03, 0x40, 0x41, 0x00, 0x28, 0x02, 0x00, 0x45, 0x0d, 0x00, 0x0b,
    0x41, 0x80, 0x80, 0x08, 0x28, 0x02, 0x00, 0x0b,
  ]);
}

if (import.meta.main) {
  const bytes = moduleBytes();
  console.log("validate:", WebAssembly.validate(bytes));
  const mem = new WebAssembly.Memory({
    initial: 1,
    maximum: 16,
    shared: true,
  });
  const { instance } = await WebAssembly.instantiate(bytes, { env: { mem } });
  console.log("size():", instance.exports.size());
  // clone support for passing Memory to a Worker
  try {
    const clone = structuredClone(mem);
    console.log("structuredClone(Memory): ok, size:", clone.buffer.byteLength);
  } catch (e) {
    console.log("structuredClone(Memory): " + e.name + ": " + e.message);
  }
}
