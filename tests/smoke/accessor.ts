// Auto-accessors come from the TC39 decorators proposal; V8 does not parse
// them. On the oxc pioneer branch they are rejected like decorators until oxc
// can lower them (oxc-project/oxc#9170).
class Counter {
  accessor count = 0;
}

console.log(new Counter().count);
