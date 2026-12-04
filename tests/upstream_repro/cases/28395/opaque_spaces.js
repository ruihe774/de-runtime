// WPT scenario referenced by the URL spec change: an opaque path ending in
// spaces, followed by a query/fragment. Removing the query/fragment must not
// silently strip the path's trailing spaces; the path must roundtrip.
function probe(input, mutate) {
  const url = new URL(input);
  const before = { href: url.href, pathname: url.pathname };
  if (mutate) mutate(url);
  const after = { href: url.href, pathname: url.pathname };
  const reparsed = new URL(after.href).href;
  console.log(JSON.stringify({
    input,
    before,
    after,
    reparsed,
    roundtrips: after.href === reparsed,
  }));
}
probe("data:space    ?test", (u) => u.searchParams.delete("test"));
probe("data:space    ?test#test", (u) => u.searchParams.delete("test"));
probe("data:space    #test", (u) => { u.hash = ""; });
probe("data:space    ?test", (u) => { u.search = ""; });
probe("data:space    #test", null);
probe("data:space    ?test", null);

// Reference expectations asserted by
// tests/wpt/suite/url/urlsearchparams-delete.any.js:
const url = new URL("data:space    ?test");
url.searchParams.delete("test");
console.log("WPT expected pathname:", JSON.stringify("space   %20"));
console.log("WPT actual pathname:  ", JSON.stringify(url.pathname));
console.log("WPT expected href:", JSON.stringify("data:space   %20"));
console.log("WPT actual href:  ", JSON.stringify(url.href));
