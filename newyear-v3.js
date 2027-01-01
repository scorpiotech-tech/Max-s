(function () {
  // من 28 ديسمبر 2026 لحد آخر يوم 2 يناير 2027
  var today = new Date();
  if (today < new Date(2026, 11, 28) || today >= new Date(2027, 0, 3)) return;
  var mode = '', layer, gifts, card = null;
  var HAT = '<svg viewBox="0 0 70 56" width="100%" height="100%"><path d="M10 42C14 18 30 6 44 10C54 14 58 26 60 34L50 30L52 42Z" fill="#d9262c"/><rect x="5" y="39" width="52" height="13" rx="6.5" fill="#fff" stroke="#d8d2c8"/><circle cx="61" cy="37" r="8" fill="#fff" stroke="#d8d2c8"/></svg>';
  var MOTO = '<svg viewBox="0 0 180 150" width="180" height="150"><path d="M168 100h12M162 114h18M170 128h10" stroke="#b9b2aa" stroke-width="3"/><rect x="112" y="52" width="48" height="42" rx="6" fill="#d3141c"/><path d="M133 52h7v42h-7z" fill="#e8b84a"/><path d="M136 52C122 38 122 56 136 52C150 56 150 38 136 52" fill="none" stroke="#e8b84a" stroke-width="4"/><path d="M34 118L44 72H54L60 104H92L100 92H150Q160 96 158 114H108L98 122H52Z" fill="#8b0000"/><path d="M44 72L36 62H52" fill="none" stroke="#2b2b2b" stroke-width="5"/><path d="M102 92L96 104L70 108L66 122" fill="none" stroke="#2b2b2b" stroke-width="11" stroke-linecap="round"/><path d="M104 90L84 58" stroke="#d3141c" stroke-width="22" stroke-linecap="round"/><path d="M86 64L50 66" stroke="#d3141c" stroke-width="9" stroke-linecap="round"/><circle cx="78" cy="38" r="15" fill="#e6b48c"/><circle cx="71" cy="36" r="2" fill="#2b2b2b"/><path d="M63 33C66 12 90 8 104 22L116 38L95 28L93 33Z" fill="#d9262c"/><rect x="60" y="27" width="37" height="9" rx="4.5" fill="#fff" stroke="#d8d2c8"/><circle cx="117" cy="40" r="6" fill="#fff"/><circle cx="38" cy="122" r="20" fill="#2b2b2b"/><circle cx="38" cy="122" r="8" fill="#cfcac4"/><circle cx="138" cy="122" r="20" fill="#2b2b2b"/><circle cx="138" cy="122" r="8" fill="#cfcac4"/></svg>';

  function el(css, html) {
    var d = document.createElement('div');
    d.className = 'mx-add';
    d.style.cssText = css;
    if (html) d.innerHTML = html;
    return d;
  }
  function shown(e) { return e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'; }
  function button(text) {
    var all = document.querySelectorAll('button,a,[role=button],input[type=submit]');
    for (var i = 0; i < all.length; i++) {
      var t = (all[i].innerText || all[i].value || '').trim();
      if (t.indexOf(text) > -1 && t.length < text.length + 6 && shown(all[i])) return all[i];
    }
    return null;
  }
  function up(e, test) {
    while (e && e !== document.body) { if (test(e)) return e; e = e.parentElement; }
    return null;
  }
  function addHat(img, size) {
    if (img.mxHat && img.mxHat.isConnected) return;
    var host = up(img.parentElement, function (p) {
      return getComputedStyle(p).overflow === 'visible' && p.offsetWidth > img.offsetWidth + 24 && p.offsetHeight > 0;
    }) || document.body;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    var a = img.getBoundingClientRect(), b = host.getBoundingClientRect();
    img.mxHat = el('position:absolute;pointer-events:none;z-index:5;transform:rotate(20deg);width:' + size + 'px;height:' + size * 0.8 + 'px;left:' + (a.right - b.left - size * 0.75) + 'px;top:' + (a.top - b.top - size * 0.35) + 'px', HAT);
    host.appendChild(img.mxHat);
  }
  function logoHat(root) {
    var imgs = root.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      var r = imgs[i].getBoundingClientRect();
      if (shown(imgs[i]) && r.width >= 60 && r.width <= 220 && Math.abs(r.width - r.height) < 14 && r.top + scrollY < 450) {
        addHat(imgs[i], r.width * 0.7);
        return;
      }
    }
  }
  function drawLayer(count, size, opacity, branch, year) {
    layer.innerHTML = '';
    var n = '';
    for (var k = 0; k < 40; k++) {
      var u = k / 40, x = 120 * u, y = 2 + 24 * u * (1 - u);
      n += 'M' + x + ' ' + y + 'l5 6M' + x + ' ' + y + 'l5 -4';
    }
    var tile = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="20"><path d="' + n + '" stroke="#2a7039" stroke-width="1.6"/><circle cx="30" cy="9" r="3" fill="#d9262c"/><circle cx="60" cy="11" r="3" fill="#e8b84a"/><circle cx="90" cy="9" r="3" fill="#2f6fd0"/></svg>';
    var g = el('position:absolute;left:0;right:0;top:0;height:' + branch + 'px');
    g.style.backgroundImage = 'url("data:image/svg+xml,' + encodeURIComponent(tile) + '")';
    gifts = el('position:absolute;inset:0;overflow:hidden');
    var colors = [['#d9262c', '#ffd36b'], ['#1f8a4c', '#ffd36b'], ['#e8b84a', '#b5121a']];
    for (var i = 0; i < count; i++) {
      var c = colors[i % 3], s = size * (0.75 + Math.random() * 0.5), t = 9 + Math.random() * 8;
      gifts.appendChild(el('position:absolute;top:0;left:' + ((i + Math.random()) * 92 / count) + '%;width:' + s + 'px;height:' + s + 'px;opacity:' + opacity + ';transform:translateY(-60px);animation:mxF ' + t + 's linear ' + (-Math.random() * t) + 's infinite',
        '<svg viewBox="0 0 50 50" width="100%" height="100%"><rect x="8" y="19" width="34" height="27" rx="3" fill="' + c[0] + '"/><rect x="5" y="13" width="40" height="10" rx="2" fill="' + c[0] + '"/><path d="M22 13h6v33h-6z" fill="' + c[1] + '"/><path d="M25 13C9 0 9 16 25 13C41 16 41 0 25 13" fill="none" stroke="' + c[1] + '" stroke-width="3.5"/></svg>'));
    }
    layer.appendChild(gifts);
    layer.appendChild(g);
    if (year) layer.appendChild(el('position:absolute;top:22px;left:0;right:0;text-align:center;font:bold 26px sans-serif;color:#e8b84a;text-shadow:0 1px 4px #000', '2027'));
  }
  function addSnow() {
    for (var i = 0; i < 26; i++) {
      var s = 5 + Math.random() * 5, t = 10 + Math.random() * 8;
      gifts.appendChild(el('position:absolute;top:0;left:' + Math.random() * 98 + '%;width:' + s + 'px;height:' + s + 'px;border-radius:50%;background:#bfe0f5;opacity:.8;transform:translateY(-60px);animation:mxF ' + t + 's linear ' + (-Math.random() * t) + 's infinite'));
    }
  }
  // الهدايا تعدي "ورا" الكارت: بنقص مكان الكارت من طبقة الهدايا
  function clip() {
    if (!gifts) return;
    var p = '';
    if (card && card.isConnected) {
      var r = card.getBoundingClientRect(), W = innerWidth, H = innerHeight;
      p = 'path(evenodd,"M0 0H' + W + 'V' + H + 'H0Z M' + r.left + ' ' + r.top + 'H' + r.right + 'V' + r.bottom + 'H' + r.left + 'Z")';
    }
    gifts.style.clipPath = p;
  }
  function reset() {
    var old = document.querySelectorAll('.mx-add');
    for (var i = 0; i < old.length; i++) if (old[i] !== layer) old[i].remove();
    layer.innerHTML = '';
    gifts = card = null;
  }
  function tick() {
    var enter = button('ادخل المنيو');
    var track = button('تتبع طلبي');
    var complaint = button('ادخل المحادثة');
    var now = enter ? 'welcome' : track ? 'track' : complaint ? 'complaint' : (button('إضافة') && document.body.innerText.indexOf('السلة') > -1) ? 'menu' : '';
    if (now !== mode) {
      reset();
      mode = now;
      if (now === 'welcome') drawLayer(14, 32, 1, 20, true);
      if (now === 'track') drawLayer(10, 30, 0.9, 20, false);
      if (now === 'menu') drawLayer(6, 20, 0.5, 14, false);
      if (now === 'complaint') { drawLayer(0, 0, 0, 14, false); addSnow(); }
    }
    if (mode === 'welcome') {
      card = up(enter, function (p) { return p.querySelector('select') && p.querySelector('input'); });
      if (card) logoHat(card);
    }
    if (mode === 'track') {
      card = up(track, function (p) { return p.querySelector('input'); });
      if (card) card.style.boxShadow = '0 0 0 3px #e8b84a';
      logoHat(document);
      var back = button('رجوع للمنيو');
      if (back && !document.querySelector('.mx-moto')) {
        var m = el('position:relative;overflow:hidden;width:100%;height:160px;direction:ltr;pointer-events:none', '<div style="position:absolute;left:0;bottom:0;width:180px;height:150px;animation:mxR 6s linear infinite">' + MOTO + '</div>');
        m.className = 'mx-add mx-moto';
        back.insertAdjacentElement('afterend', m);
      }
    }
    if (mode === 'complaint') {
      card = up(complaint, function (p) { return p.querySelector('textarea') && p.querySelector('input'); });
      if (card) {
        card.style.boxShadow = '0 0 0 3px #e8b84a';
        logoHat(card);
      }
    }
    if (mode === 'menu') {
      logoHat(document);
      var all = document.querySelectorAll('button,a,[role=button]');
      for (var i = 0; i < all.length; i++) {
        if ((all[i].innerText || '').trim() !== 'إضافة') continue;
        var row = up(all[i], function (p) { return p.querySelector('img'); });
        var img = row && row.querySelector('img');
        if (!img || !shown(img) || img.offsetWidth < 60 || img.offsetWidth > 220) continue;
        img.style.border = '3px solid #e8b84a';
        img.style.boxSizing = 'border-box';
        addHat(img, 46);
      }
    }
    clip();
  }
  function start() {
    var st = document.createElement('style');
    st.textContent = '@keyframes mxF{from{transform:translateY(-60px) rotate(-25deg)}to{transform:translateY(calc(100vh + 60px)) rotate(25deg)}}@keyframes mxR{from{transform:translateX(100vw)}to{transform:translateX(-200px)}}';
    document.head.appendChild(st);
    layer = el('position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:2147483647');
    document.body.appendChild(layer);
    tick();
    setInterval(tick, 700);
    addEventListener('scroll', clip, true);
    addEventListener('resize', clip);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
