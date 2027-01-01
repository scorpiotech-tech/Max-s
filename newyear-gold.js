(function () {
  if (new Date() >= new Date(2027, 0, 3)) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  function el(css) { var d = document.createElement('div'); d.style.cssText = css; return d; }
  function start() {
    var layer = el('position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:2147483647');
    layer.setAttribute('aria-hidden', 'true');
    var style = document.createElement('style');
    style.textContent = '@keyframes mxFall{from{transform:translateY(-60px) rotate(-25deg)}50%{transform:translateY(50vh) rotate(25deg)}to{transform:translateY(calc(100vh + 60px)) rotate(-25deg)}}[data-ny="snow"]{box-shadow:0 0 0 2px #e8bb55,0 0 16px rgba(255,200,80,.45)!important}';
    layer.appendChild(style);

    var colors = [['#d9262c', '#ffd36b'], ['#1f8a4c', '#ffd36b'], ['#e8b84a', '#b5121a']];
    var count = window.innerWidth < 600 ? 10 : 18;
    for (var i = 0; i < count; i++) {
      var c = colors[i % 3], s = 20 + Math.random() * 20, t = 8 + Math.random() * 8;
      var g = el('position:absolute;top:0;left:' + Math.random() * 95 + '%;width:' + s + 'px;height:' + s + 'px;transform:translateY(-60px);animation:mxFall ' + t + 's linear ' + Math.random() * t + 's infinite');
      g.innerHTML = '<svg viewBox="0 0 50 50" width="100%" height="100%"><rect x="8" y="19" width="34" height="27" rx="3" fill="' + c[0] + '"/><rect x="5" y="13" width="40" height="10" rx="2" fill="' + c[0] + '"/><path d="M22 13h6v33h-6z" fill="' + c[1] + '"/><path d="M25 13C9 0 9 16 25 13C41 16 41 0 25 13" fill="none" stroke="' + c[1] + '" stroke-width="3.5"/></svg>';
      layer.appendChild(g);
    }

    var needles = '', balls = '';
    for (var k = 0; k < 60; k++) {
      var u = k / 60, x = 180 * u, y = 4 + 44 * u * (1 - u);
      needles += 'M' + x + ' ' + y + 'l' + (7 + k % 9) + ' ' + (5 + k * 7 % 10) + 'M' + x + ' ' + y + 'l' + (6 + k % 7) + ' -' + (4 + k % 8);
    }
    [[45, '#d9262c'], [90, '#e8b84a'], [135, '#2f6fd0']].forEach(function (b) {
      var u = b[0] / 180;
      balls += '<circle cx="' + b[0] + '" cy="' + (11 + 44 * u * (1 - u)) + '" r="7" fill="' + b[1] + '"/>';
    });
    var tile = '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="60"><path d="' + needles + '" stroke="#2a7039" stroke-width="2.2"/>' + balls + '</svg>';
    var garland = el('position:absolute;left:0;right:0;top:0;height:20px;background:repeat-x left top/auto 20px');
    garland.style.backgroundImage = 'url("data:image/svg+xml,' + encodeURIComponent(tile) + '")';
    layer.appendChild(garland);

    for (var j = 0; j < 0; j++) {
      var star = el('position:absolute;color:#ffd36b;top:' + (8 + Math.random() * 88) + '%;' + (j % 2 ? 'left:' : 'right:') + Math.random() * 8 + '%;font-size:' + (8 + Math.random() * 12) + 'px');
      star.textContent = '✦';
      layer.appendChild(star);
    }

    var badge = el('position:absolute;right:0;width:38%;top:66px;text-align:center;color:#ffd36b;font-weight:800;font-size:34px;letter-spacing:3px;text-shadow:0 2px 8px #000');
    badge.textContent = '٢٠٢٧';
    layer.appendChild(badge);var w2=document.createElement('div');w2.textContent='كل سنة وأنتم طيبين';w2.style.cssText='position:absolute;left:0;width:38%;top:74px;text-align:center;color:#ffd36b;font-weight:800;font-size:4vw;max-width:260px;text-shadow:0 2px 8px #000';layer.appendChild(w2);
    document.body.appendChild(layer);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
/* v2 */
(function () {
  if (new Date() >= new Date(2027, 0, 3)) return;
  function start() {
    var back = document.createElement('div');
    back.style.cssText = 'position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:2147483645';
    function svg(css, box, body) { back.insertAdjacentHTML('beforeend', '<svg viewBox="' + box + '" style="position:absolute;' + css + '">' + body + '</svg>'); }
    var rays = '';
    for (var i = 0; i < 28; i++) {
      var a = i * Math.PI / 14, r = i % 2 ? 34 : 48, x = Math.cos(a), y = Math.sin(a);
      rays += '<path d="M' + (50 + x * 14) + ' ' + (50 + y * 14) + 'L' + (50 + x * r) + ' ' + (50 + y * r) + '" stroke="#ffd36b"/><circle cx="' + (50 + x * (r + 2)) + '" cy="' + (50 + y * (r + 2)) + '" r="1.5" fill="#fff3c4"/>';
    }
    [['left:-45px;top:12%', 110], ['right:-40px;top:42%', 90], ['left:-35px;top:66%', 90], ['right:-45px;top:84%', 100]].forEach(function (f) {
      svg(f[0] + ';opacity:.45;width:' + f[1] + 'px;height:' + f[1] + 'px', '0 0 100 100', rays);
    });
    for (var k = 0; k < 0; k++) {
      svg((k % 2 ? 'left:' : 'right:') + Math.random() * 7 + '%;top:' + (5 + Math.random() * 90) + '%;width:18px;height:12px;transform:rotate(' + Math.random() * 180 + 'deg)', '0 0 18 12', '<path d="M1 8q5-9 9-2t7 0" fill="none" stroke="#ffd36b" stroke-width="3"/>');
    }
    var bulbs = '<path d="M0 0Q50 60 100 0" fill="none" stroke="#e0ad4a"/>';
    for (var j = 1; j < 8; j++) {
      var u = j / 8;
      bulbs += '<circle cx="' + 100 * u + '" cy="' + (120 * u * (1 - u) + 3) + '" r="5" fill="#ffd36b" opacity=".3"/><circle cx="' + 100 * u + '" cy="' + (120 * u * (1 - u) + 3) + '" r="2" fill="#fff1bd"/>';
    }
    svg('left:0;top:14px;width:35%', '0 0 100 40', bulbs);
    svg('right:0;top:14px;width:35%', '0 0 100 40', bulbs);
    document.body.appendChild(back);

    var hat = document.createElement('div');
    hat.style.cssText = 'position:absolute;pointer-events:none;z-index:2147483646;display:none;transform:rotate(0deg)';
    hat.innerHTML = '<svg viewBox="0 0 120 100" width="100%"><path d="M22 70C24 34 52 8 78 14C98 19 108 40 106 62L96 58C92 42 84 36 76 36L80 70Z" fill="#e0242a"/><rect x="14" y="62" width="76" height="19" rx="9.5" fill="#f7f3ee"/><circle cx="103" cy="66" r="11" fill="#f7f3ee"/></svg>';
    document.body.appendChild(hat);

    function decorate() {
      var w = window.innerWidth, logo = null;
      [].forEach.call(document.querySelectorAll('img'), function (m) {
        var r = m.getBoundingClientRect(), top = r.top + window.scrollY;
        if (!logo && top < 260 && r.width > 50 && r.width < 220 && Math.abs(r.width - r.height) < 25 && Math.abs(r.left + r.width / 2 - w / 2) < 40) logo = m;
      });
      if (logo) {
        var r = logo.getBoundingClientRect();
        hat.style.display = 'block';
        hat.style.width = r.width * 1.25 + 'px';
        hat.style.left = r.left + window.scrollX + r.width * -0.02 + 'px';
        hat.style.top = r.top + window.scrollY - r.height * 0.65 + 'px';
      }
      [].forEach.call(document.querySelectorAll('body *'), function (e) {
        if (back.contains(e) || e === logo) return;
        var r = e.getBoundingClientRect();
        if (r.width < w * 0.25 || r.height < 40 || r.height > 420) return;
        if (parseFloat(getComputedStyle(e).borderTopLeftRadius) < 20) return;
        e.style.boxShadow = '0 0 0 2px #e8bb55, 0 0 16px rgba(255,200,80,.5)';
      });
    }
    decorate();
    setInterval(decorate, 1000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
