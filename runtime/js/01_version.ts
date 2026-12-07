// Copyright 2018-2026 the Deno authors. MIT license.

import { primordials } from "ext:core/mod.js";
const { ObjectFreeze } = primordials;

const version = {
  deno: "",
  v8: "",
  typescript: "",
  deRuntime: "",
};

function setVersions(
  denoVersion: string,
  v8Version: string,
  tsVersion: string,
  deRuntimeVersion: string,
) {
  version.deno = denoVersion;
  version.v8 = v8Version;
  version.typescript = tsVersion;
  version.deRuntime = deRuntimeVersion;

  ObjectFreeze(version);
}

export { setVersions, version };
