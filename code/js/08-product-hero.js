// ── PRODUCT HERO MOTION ───────────────────────────────────────────────────
// Motion layer for the product popup's hero layout (markup is built by
// openProduct() in 03-product-cart-checkout.js; styles are the "Product hero"
// block at the end of css/07-modals.css).
//
// Everything here is an enhancement: the popup is fully usable with this file
// missing, GSAP blocked, or prefers-reduced-motion on. The hold-to-zoom loupe
// is plain DOM and needs no GSAP; float / tilt / entrance / variant swap /
// heart burst use GSAP, which is fetched once (idle, then on demand).
(function () {
  var GSAP_URL = 'https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/gsap.min.js';
  var _gsapP = null;
  var _st = null; // state for the product currently shown

  function reduced() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function loadGsap() {
    if (window.gsap) return Promise.resolve(window.gsap);
    if (_gsapP) return _gsapP;
    _gsapP = new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = GSAP_URL;
      s.async = true;
      s.onload = function () { resolve(window.gsap || null); };
      s.onerror = function () { _gsapP = null; resolve(null); };
      document.head.appendChild(s);
    });
    return _gsapP;
  }
  // Warm the library up once the page is settled, so the first product opened
  // already has it and its entrance animation can play
  window.addEventListener('load', function () {
    var warm = function () { if (!reduced()) loadGsap(); };
    if (window.requestIdleCallback) requestIdleCallback(warm, { timeout: 4000 });
    else setTimeout(warm, 2500);
  });

  // Font size of the big word behind the product, in container-width units
  function wordSize(txt) {
    var n = Math.max(1, String(txt).length);
    return Math.max(7, Math.min(21, 155 / n)).toFixed(2);
  }

  // Hold a mouse/pen on the product for a magnifying loupe (touch is left
  // alone so scrolling the page still works)
  function wireLoupe(st) {
    var stage = st.stage, loupe = st.loupe;
    if (!stage || !loupe) return;
    var inner = loupe.firstElementChild;
    var holding = false;

    function place(e) {
      var img = st.img;
      if (!img || !img.naturalWidth) return;
      var sr = stage.getBoundingClientRect();
      var r = img.getBoundingClientRect();
      var scale = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
      var cw = img.naturalWidth * scale, ch = img.naturalHeight * scale;
      var x0 = r.left + (r.width - cw) / 2, y0 = r.top + (r.height - ch) / 2;
      var Z = 2.4, L = loupe.offsetWidth;
      loupe.style.left = (e.clientX - sr.left - L / 2) + 'px';
      loupe.style.top  = (e.clientY - sr.top  - L / 2) + 'px';
      inner.style.backgroundSize = (cw * Z) + 'px ' + (ch * Z) + 'px';
      inner.style.backgroundPosition = (-((e.clientX - x0) * Z - L / 2)) + 'px ' + (-((e.clientY - y0) * Z - L / 2)) + 'px';
    }
    function down(e) {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      if (e.target.closest && e.target.closest('button,a,input')) return;
      var img = st.img;
      if (!img || img.style.display === 'none' || !img.currentSrc) return;
      holding = true;
      st.hold = true;
      try { stage.setPointerCapture(e.pointerId); } catch (err) {}
      inner.style.backgroundImage = 'url("' + img.currentSrc.replace(/"/g, '%22') + '")';
      if (st.hint) st.hint.classList.add('seen');
      if (st.tiltReset) st.tiltReset();
      place(e);
      loupe.classList.add('show');
    }
    function move(e) { if (holding) place(e); }
    function up() {
      if (!holding) return;
      holding = false;
      st.hold = false;
      loupe.classList.remove('show');
    }
    stage.addEventListener('pointerdown', down);
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
  }

  // Float + pointer tilt (fine pointers only) + entrance
  function wireMotion(st, g, playEntrance) {
    var hero = st.hero, tilt = st.tilt, floatEl = st.floatEl, floor = st.floor, stage = st.stage;
    if (!hero || !tilt || !floatEl) return;

    // Gentle bob
    var tl = g.timeline({ repeat: -1, yoyo: true, defaults: { duration: 2.6, ease: 'sine.inOut' } });
    tl.to(floatEl, { y: -10 }, 0);
    if (floor) tl.to(floor, { scaleX: 0.88, opacity: 0.65 }, 0);
    st.tl = tl;
    // Don't burn cycles while scrolled out of view
    if ('IntersectionObserver' in window) {
      st.io = new IntersectionObserver(function (en) { en[0].isIntersecting ? tl.resume() : tl.pause(); });
      st.io.observe(hero);
    }

    // Lean towards the pointer, glow follows
    if (window.matchMedia('(pointer: fine)').matches) {
      g.set(tilt, { transformPerspective: 1100 });
      var ry = g.quickTo(tilt, 'rotationY', { duration: 0.8, ease: 'power3.out' });
      var rx = g.quickTo(tilt, 'rotationX', { duration: 0.8, ease: 'power3.out' });
      var fx = floor ? g.quickTo(floor, 'x', { duration: 0.9, ease: 'power3.out' }) : null;
      var glow = { x: 0, y: 0 };
      st.glow = glow;
      var drift = function (x, y) {
        g.to(glow, {
          x: x, y: y, duration: 1, ease: 'power3.out', overwrite: true,
          onUpdate: function () {
            hero.style.setProperty('--mx', glow.x.toFixed(2) + '%');
            hero.style.setProperty('--my', glow.y.toFixed(2) + '%');
          }
        });
      };
      st.tiltReset = function () { ry(0); rx(0); if (fx) fx(0); drift(0, 0); };
      st.onMove = function (e) {
        if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
        var r = stage.getBoundingClientRect();
        var nx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
        var ny = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
        var k = st.hold ? 0 : 1;
        ry(nx * 12 * k); rx(-ny * 7 * k);
        if (fx) fx(-nx * 14 * k);
        drift(nx * 8, ny * 6);
      };
      stage.addEventListener('pointermove', st.onMove);
      stage.addEventListener('pointerleave', st.tiltReset);
    }

    if (playEntrance) {
      var texts = hero.querySelectorAll('.pm-left > *, .pm-buy > *');
      g.from(texts, { y: 18, autoAlpha: 0, duration: 0.55, ease: 'power3.out', stagger: 0.05, clearProps: 'transform,opacity,visibility' });
      if (st.img) g.fromTo(st.img, { yPercent: 28, rotation: 6, autoAlpha: 0 }, { yPercent: 0, rotation: 0, autoAlpha: 1, duration: 0.8, ease: 'back.out(1.3)', clearProps: 'transform,opacity,visibility' });
      if (st.word) g.fromTo(st.word, { yPercent: 40, autoAlpha: 0 }, { yPercent: 0, autoAlpha: 1, duration: 0.9, ease: 'power3.out', clearProps: 'transform,opacity,visibility' });
    }
  }

  window.pmHeroInit = function () {
    window.pmHeroDestroy();
    var hero = document.getElementById('pmHero');
    if (!hero) return;
    var st = _st = {
      hero: hero,
      stage: document.getElementById('pmStage'),
      tilt: document.getElementById('pmTilt'),
      floatEl: document.getElementById('pmFloat'),
      floor: document.getElementById('pmFloor'),
      img: document.getElementById('pmMainImg'),
      word: document.getElementById('pmWord'),
      loupe: document.getElementById('pmLoupe'),
      hint: document.getElementById('pmHint'),
      src: ''
    };
    st.src = st.img ? st.img.getAttribute('src') : '';
    if (st.word) st.word.style.setProperty('--n', wordSize(st.word.textContent));
    wireLoupe(st);
    if (reduced()) return;
    // Entrance only if GSAP is already here — otherwise the content would
    // flash visible and then snap hidden when it arrives
    var ready = !!window.gsap;
    loadGsap().then(function (g) {
      if (!g || _st !== st) return; // blocked, or a different product opened meanwhile
      wireMotion(st, g, ready);
    });
  };

  window.pmHeroDestroy = function () {
    var st = _st;
    _st = null;
    if (!st) return;
    if (st.tl) st.tl.kill();
    if (st.io) st.io.disconnect();
    if (st.stage && st.onMove) st.stage.removeEventListener('pointermove', st.onMove);
    if (window.gsap) {
      if (st.glow) window.gsap.killTweensOf(st.glow);
      [st.tilt, st.floatEl, st.floor, st.img, st.word].forEach(function (el) { if (el) window.gsap.killTweensOf(el); });
    }
  };

  // A different size/pack was picked: the photo may have changed, the big word
  // swaps, and the price nudges. Without GSAP everything simply changes in place.
  window.pmHeroVariantChanged = function (label) {
    var st = _st;
    if (!st) return;
    if (st.word && label) {
      st.word.textContent = label;
      st.word.style.setProperty('--n', wordSize(label));
    }
    var g = window.gsap;
    if (!g || reduced()) return;
    var src = st.img ? st.img.getAttribute('src') : '';
    if (st.img && src !== st.src) {
      st.src = src;
      g.fromTo(st.img, { yPercent: 40, rotation: 7, autoAlpha: 0 }, { yPercent: 0, rotation: 0, autoAlpha: 1, duration: 0.6, ease: 'back.out(1.3)', clearProps: 'transform,opacity,visibility' });
    }
    if (st.word) g.fromTo(st.word, { yPercent: 50, autoAlpha: 0 }, { yPercent: 0, autoAlpha: 1, duration: 0.7, ease: 'power3.out', clearProps: 'transform,opacity,visibility' });
    var price = document.getElementById('pmPriceDisplay');
    if (price) g.fromTo(price, { y: 8, opacity: 0.4 }, { y: 0, opacity: 1, duration: 0.45, ease: 'power2.out', clearProps: 'transform,opacity' });
  };

  // Small hearts thrown out of the Save button when something is saved
  window.pmHeroBurst = function (btn) {
    var g = window.gsap;
    if (!g || reduced() || !btn) return;
    var icon = btn.querySelector('i.fa-heart');
    if (icon) g.fromTo(icon, { scale: 0.5 }, { scale: 1, duration: 0.55, ease: 'back.out(3)' });
    var burst = btn.querySelector('.pm-burst');
    if (!burst) return;
    Array.prototype.forEach.call(burst.children, function (h, i) {
      var a = (-90 + (i - 3) * 26 + g.utils.random(-8, 8)) * (Math.PI / 180);
      var d = g.utils.random(30, 52);
      g.fromTo(h,
        { x: 0, y: 0, scale: 0.4, autoAlpha: 1, rotation: 0 },
        { x: Math.cos(a) * d, y: Math.sin(a) * d, scale: g.utils.random(0.6, 1), rotation: g.utils.random(-30, 30), autoAlpha: 0, duration: g.utils.random(0.6, 0.9), ease: 'power2.out' });
    });
  };
})();
