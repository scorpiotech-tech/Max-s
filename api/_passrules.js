/* MAXS customer password rules: ordinary on purpose — just a length (6 to 64). Easy passwords like 123456 are allowed.
   (Login attempts are rate-limited by the server, so a short simple password is not open to guessing at scale.)
   ONE source: public/shared/password-rules.js. api/_passrules.js is an identical copy (a test fails if they differ).
   passProblem(p) -> '' when the password is fine, otherwise an Arabic message that says WHY it was refused. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.passProblem = api.passProblem;
})(typeof self !== 'undefined' ? self : this, function () {
  function passProblem(p) {
    var s = typeof p === 'string' ? p : '';
    if (s.length < 6) return 'كلمة السر لازم تكون 6 حروف أو أرقام على الأقل';
    if (s.length > 64) return 'كلمة السر لازم تكون 64 حرف أو رقم على الأكثر';
    return '';
  }
  return { passProblem: passProblem };
});
