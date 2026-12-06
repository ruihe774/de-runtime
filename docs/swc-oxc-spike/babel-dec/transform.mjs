import * as babel from "@babel/core";
import fs from "node:fs";
const [, , srcFile, version, outFile] = process.argv;
const src = fs.readFileSync(srcFile, "utf8");
const { code } = babel.transformSync(src, {
  plugins: [["@babel/plugin-proposal-decorators", { version }]],
  configFile: false,
  babelrc: false,
  sourceType: "module",
});
fs.writeFileSync(outFile, code);
console.log(`wrote ${outFile} (${version})`);
