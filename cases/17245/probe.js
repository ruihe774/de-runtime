const inputs = [
  "non-special:opaque  ?hi",
  "non-special:opaque  #hi",
  "non-special:opaque  ",
  "data:space ?query",
  "data:space  ?query#fragment",
];
for (const s of inputs) {
  const u = new URL(s);
  const again = new URL(u.href);
  console.log(JSON.stringify({input:s, href:u.href, pathname:u.pathname, stable: again.href===u.href, href2:again.href}));
}
for (const [href,setter,val] of [["data:space ?query","search",""],["data:space  ?query#fragment","search",""],["data:space  ?query#fragment","hash",""]]) {
  const u=new URL(href); u[setter]=val; console.log(JSON.stringify({href,setter,val,out:u.href,pathname:u.pathname}));
}
