// The original issue's dependency was mapped to an npm: specifier. This checks
// what the fork does with such a mapping (the npm/node_modules layer is removed).
import "pkg";
console.log("unexpectedly imported pkg");
