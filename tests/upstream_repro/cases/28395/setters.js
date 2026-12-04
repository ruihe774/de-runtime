function show(label, input, fn) {
  const u = new URL(input);
  const before = u.href;
  try { fn(u); } catch (e) { console.log(label, JSON.stringify({ before, threw: String(e) })); return; }
  const href = u.href;
  let reparse;
  try { reparse = new URL(href).href; } catch (e) { reparse = "PARSE_ERROR:" + e; }
  console.log(label, JSON.stringify({ before, href, reparse, roundtrips: href === reparse, pathname: u.pathname }));
}
show("opaque set pathname 'c '", "a:b", (u) => { u.pathname = "c "; });
show("opaque set pathname 'c'", "a:b", (u) => { u.pathname = "c"; });
show("opaque search remove after space", "a:b ?q", (u) => { u.search = ""; });
show("opaque hash remove after space", "a:b #f", (u) => { u.hash = ""; });
show("opaque search remove space only", "a:b ?", (u) => { u.search = ""; });
show("opaque base join space", "a:b", (u) => { u.href = "c "; });
