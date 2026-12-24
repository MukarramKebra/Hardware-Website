// FEATURE: RECENTLY VIEWED
// ══════════════════════════════════════════════════════════════════════════════
function trackRecentlyViewed(id) {
  var list = JSON.parse(localStorage.getItem('jain_recently_viewed') || '[]');
  list = list.filter(function(x){ return x !== id; });
  list.unshift(id);
  if (list.length > 6) list = list.slice(0, 6);
  localStorage.setItem('jain_recently_viewed', JSON.stringify(list));
  renderRecentlyViewed();
}
function renderRecentlyViewed() {
  var section = document.getElementById('recentlyViewedSection');
  if (!section) return;
  var list = JSON.parse(localStorage.getItem('jain_recently_viewed') || '[]');
  var all = getAllProducts();
  var products = list.map(function(id){ return all.find(function(p){ return p.id === id; }); }).filter(Boolean);
  if (products.length < 2) { section.style.display = 'none'; return; }
  section.style.display = 'block';
  document.getElementById('recentlyViewedGrid').innerHTML = products.map(function(p) {
    var photo = productPhoto(p);
    var wishlisted = isWishlisted(p.id);
    return '<div class="rv-card" onclick="openProduct('+p.id+')">' +
      '<img src="'+photo+'" alt="'+p.name+'" onerror="imgError(this)" />' +
      '<div class="rv-name">'+p.name+'</div>' +
      '<div class="rv-price">'+(hasVisiblePrice(p) ? applySale(p.price, p.id).toFixed(3)+' KWD' : 'Price on request')+'</div>' +
    '</div>';
  }).join('');
}

// ══════════════════════════════════════════════════════════════════════════════
// FEATURE: WISHLIST
// ══════════════════════════════════════════════════════════════════════════════
// getWishlist() / isWishlisted() live in js/02-catalog-render.js (loaded earlier —
// see the comment there for why).
function showToast(msg, duration) {
  var el = document.getElementById('toastMsg');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(function(){ el.classList.remove('show'); }, duration || 2500);
}

function toggleWishlist(id, event) {
  if (event) event.stopPropagation();
  var list = getWishlist();
  if (list.includes(id)) {
    list = list.filter(function(x){ return x !== id; });
    showToast('Removed from wishlist');
  } else {
    list.push(id);
    showToast('❤️ Added to wishlist!');
  }
  localStorage.setItem('jain_wishlist', JSON.stringify(list));
  renderWishlistCount();
  // Repaint just this product's heart rather than the whole grid — see
  // _syncCardWishlistBtn in js/02-catalog-render.js for why.
  _syncCardWishlistBtn(id);
  renderRecentlyViewed();
}
function renderWishlistCount() {
  var count = getWishlist().length;
  var badge = document.getElementById('wishlistBadge');
  var navBadge = document.getElementById('navWishlistBadge');
  if (badge) { badge.textContent = count; badge.style.display = count ? 'flex' : 'none'; }
  if (navBadge) { navBadge.textContent = count; navBadge.style.display = count ? 'inline' : 'none'; }
}
function openWishlist() {
  var list = getWishlist();
  var all = getAllProducts();
  var products = list.map(function(id){ return all.find(function(p){ return p.id===id; }); }).filter(Boolean);
  var overlay = document.getElementById('wishlistOverlay');
  var body = document.getElementById('wishlistBody');
  if (!overlay || !body) return;
  if (!products.length) {
    body.innerHTML = '<div style="text-align:center;padding:40px;color:#999"><i class="fa fa-heart" style="font-size:40px;margin-bottom:12px;display:block;opacity:0.3"></i><p>No saved items yet.<br>Tap the ❤️ on any product to save it.</p></div>';
  } else {
    body.innerHTML = products.map(function(p) {
      var photo = productPhoto(p);
      return '<div class="wl-item">' +
        '<img src="'+photo+'" alt="'+p.name+'" onclick="closeWishlist();openProduct('+p.id+')" onerror="imgError(this)" />' +
        '<div class="wl-info" onclick="closeWishlist();openProduct('+p.id+')">' +
          '<div class="wl-name">'+p.name+'</div>' +
          '<div class="wl-price">'+(hasVisiblePrice(p) ? applySale(p.price, p.id).toFixed(3)+' KWD' : 'Price on request')+'</div>' +
        '</div>' +
        '<div class="wl-actions">' +
          (hasVisiblePrice(p)
            ? '<button class="wl-add-btn" onclick="addToCart('+p.id+')"><i class="fa fa-cart-plus"></i> Add to Cart</button>'
            : '<button class="wl-add-btn" style="background:#25D366" onclick="askPriceOnWhatsApp('+p.id+')"><i class="fab fa-whatsapp"></i> Ask Price</button>') +
          '<button class="wl-remove-btn" onclick="toggleWishlist('+p.id+', event)" aria-label="Remove from wishlist"><i class="fa fa-trash"></i></button>' +
        '</div>' +
      '</div>';
    }).join('');
  }
  overlay.classList.add('open');
  document.body.style.overflow = 'hidden';
}
function closeWishlist() {
  var overlay = document.getElementById('wishlistOverlay');
  if (overlay) overlay.classList.remove('open');
  document.body.style.overflow = '';
}

// ══════════════════════════════════════════════════════════════════════════════
// FEATURE: SHARE PRODUCT ON WHATSAPP
// ══════════════════════════════════════════════════════════════════════════════
function shareProduct(id) {
  var p = getAllProducts().find(function(x){ return x.id === id; });
  if (!p) return;
  var url = 'https://expertshardware.com/';
  var msg = '🔧 *' + p.name + '*\n' + (hasVisiblePrice(p) ? '💰 ' + p.price.toFixed(3) + ' KWD\n' : '') + '\nCheck it out at Expert Hardware, Kuwait:\n' + url;
  window.open('https://wa.me/?text=' + encodeURIComponent(msg), '_blank');
}

// ══════════════════════════════════════════════════════════════════════════════
// FEATURE: ASK PRICE ON WHATSAPP (for price-on-request items, price = 0)
// ══════════════════════════════════════════════════════════════════════════════
// Tapping "Ask Price" no longer fires WhatsApp straight away: the product goes
// onto a small "price request list" and a panel opens with "Add more products"
// and "Send all on WhatsApp", so a customer asking about several items sends
// ONE message with all of them. The list survives a page reload (localStorage)
// and is cleared once it's been sent.
var _prList = [];
try { _prList = JSON.parse(localStorage.getItem('price_req_list') || '[]'); if (!Array.isArray(_prList)) _prList = []; } catch (e) { _prList = []; }
function _prSave() { try { localStorage.setItem('price_req_list', JSON.stringify(_prList)); } catch (e) {} }
function _prEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
function _prLine(it) { return it.name + (it.label ? ' — ' + it.label : '') + (it.sku ? ' (' + it.sku + ')' : ''); }

function askPriceOnWhatsApp(id, variantIdx) {
  var p = getAllProducts().find(function(x){ return x.id === id; });
  if (!p) return;
  var opts = getVariants(id);
  var v = (variantIdx !== undefined && variantIdx !== null && variantIdx !== '' && opts.length) ? (opts[parseInt(variantIdx, 10) || 0] || opts[0]) : null;
  // getProductSku()/_variantSku() already return a "SKU-xxxx" / "SKU: xxxx"
  // formatted string, so it's inserted directly rather than wrapped in
  // another "(SKU: ...)" label, which used to print "SKU: SKU: ..." twice.
  var key = id + '|' + (v ? v.label : '');
  if (!_prList.some(function(x){ return x.key === key; })) {
    _prList.push({ key: key, id: id, name: p.name, label: v ? v.label : '', sku: v ? _variantSku(v, id) : getProductSku(id) });
    _prSave();
  } else {
    showToast('Already on your price list');
  }
  openPriceReq();
}

function _prEnsureDom() {
  if (document.getElementById('prOverlay')) return;
  var ov = document.createElement('div');
  ov.id = 'prOverlay';
  ov.className = 'pr-overlay';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', 'Price request list');
  ov.addEventListener('click', function(e){ if (e.target === ov) closePriceReq(); });
  ov.innerHTML = '<div class="pr-box"></div>';
  document.body.appendChild(ov);
  var fab = document.createElement('button');
  fab.id = 'prFab';
  fab.type = 'button';
  fab.className = 'pr-fab';
  fab.onclick = openPriceReq;
  document.body.appendChild(fab);
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape') closePriceReq(); });
}

function _prRender() {
  _prEnsureDom();
  var n = _prList.length;
  var box = document.querySelector('#prOverlay .pr-box');
  box.innerHTML =
    '<div class="pr-head"><div class="pr-title"><i class="fab fa-whatsapp"></i> Price request list <span class="pr-count">' + n + '</span></div>' +
      '<button type="button" class="pr-x" onclick="closePriceReq()" aria-label="Close"><i class="fa fa-times"></i></button></div>' +
    (n
      ? '<ul class="pr-items">' + _prList.map(function(it, i) {
          return '<li><div class="pr-it"><div class="pr-nm">' + _prEsc(it.name) + '</div>' +
            '<div class="pr-meta">' + _prEsc((it.label ? it.label + ' · ' : '') + (it.sku || '')) + '</div></div>' +
            '<button type="button" class="pr-rm" onclick="removePriceReq(' + i + ')" aria-label="Remove ' + _prEsc(it.name) + '"><i class="fa fa-trash"></i></button></li>';
        }).join('') + '</ul>'
      : '<p class="pr-empty">Your list is empty. Tap “Ask Price” on a product to add it.</p>') +
    '<div class="pr-actions">' +
      '<button type="button" class="pr-more" onclick="priceReqAddMore()"><i class="fa fa-plus"></i> Add more products</button>' +
      '<button type="button" class="pr-send" onclick="sendPriceReq()"' + (n ? '' : ' disabled') + '><i class="fab fa-whatsapp"></i> Send all on WhatsApp' + (n ? ' (' + n + ')' : '') + '</button>' +
    '</div>' +
    (n ? '<button type="button" class="pr-clear" onclick="clearPriceReq()">Clear list</button>' : '');
}

function _prUpdateFab() {
  _prEnsureDom();
  var fab = document.getElementById('prFab');
  var open = document.getElementById('prOverlay').classList.contains('open');
  var n = _prList.length;
  fab.innerHTML = '<i class="fab fa-whatsapp"></i> Price list <span>' + n + '</span>';
  fab.style.display = (n && !open) ? 'flex' : 'none';
}

function openPriceReq() {
  _prRender();
  document.getElementById('prOverlay').classList.add('open');
  _prUpdateFab();
}
function closePriceReq() {
  var ov = document.getElementById('prOverlay');
  if (ov) ov.classList.remove('open');
  _prUpdateFab();
}
function removePriceReq(i) {
  _prList.splice(i, 1);
  _prSave();
  _prRender();
  _prUpdateFab();
}
function clearPriceReq() {
  _prList = [];
  _prSave();
  _prRender();
  _prUpdateFab();
}
// Close the panel (and the product popup, if it's what the customer came from)
// so they can browse; the floating "Price list" button keeps the list reachable.
function priceReqAddMore() {
  closePriceReq();
  var po = document.getElementById('prodOverlay');
  if (po && po.classList.contains('open') && typeof closeProduct === 'function') closeProduct();
  showToast('Tap “Ask Price” on more products to add them');
}
function sendPriceReq() {
  if (!_prList.length) return;
  var msg = _prList.length === 1
    ? 'Hi, I want this ' + _prLine(_prList[0]) + ' price'
    : 'Hi, I want the price of these products:\n\n' + _prList.map(function(it, i){ return (i + 1) + '. ' + _prLine(it); }).join('\n') + '\n\n_From Expert Hardware Website_';
  window.open('https://wa.me/96597474193?text=' + encodeURIComponent(msg), '_blank');
  _prList = [];
  _prSave();
  closePriceReq();
  showToast('Price request sent — we will reply on WhatsApp');
}
// Show the floating "Price list" button again after a reload if items are saved.
if (_prList.length) {
  if (document.body) _prUpdateFab(); else document.addEventListener('DOMContentLoaded', _prUpdateFab);
}

// ══════════════════════════════════════════════════════════════════════════════
// FEATURE: PRODUCT REVIEWS & RATINGS
// ══════════════════════════════════════════════════════════════════════════════
var _currentReviewProductId = null;
var _selectedStars = 0;

function renderStarsDisplay(rating, size) {
  var full = Math.round(rating || 0);
  var out = '';
  for (var i = 1; i <= 5; i++) {
    out += '<i class="fa fa-star" style="color:'+(i<=full?'#f5c518':'#ddd')+';font-size:'+(size||14)+'px"></i>';
  }
  return out;
}
function openReviews(id) {
  _currentReviewProductId = id;
  _selectedStars = 0;
  var p = getAllProducts().find(function(x){ return x.id === id; });
  var overlay = document.getElementById('reviewOverlay');
  if (!overlay) return;
  document.getElementById('reviewProductName').textContent = p ? p.name : '';
  document.getElementById('reviewStarInput').innerHTML = [1,2,3,4,5].map(function(s){
    return '<i class="fa fa-star rev-star-btn" data-star="'+s+'" onclick="selectStar('+s+')" style="font-size:28px;color:#ddd;cursor:pointer;padding:4px"></i>';
  }).join('');
  document.getElementById('reviewNameInput').value = '';
  document.getElementById('reviewCommentInput').value = '';
  document.getElementById('reviewErr').textContent = '';
  loadReviews(id);
  overlay.classList.add('open');
  document.body.style.overflow = 'hidden';
}
function closeReviews() {
  var overlay = document.getElementById('reviewOverlay');
  if (overlay) overlay.classList.remove('open');
  document.body.style.overflow = '';
}
function selectStar(n) {
  _selectedStars = n;
  var stars = document.querySelectorAll('.rev-star-btn');
  stars.forEach(function(s, i) {
    s.style.color = i < n ? '#f5c518' : '#ddd';
  });
}
async function loadReviews(id) {
  var list = document.getElementById('reviewList');
  if (!list) return;
  list.innerHTML = '<div style="text-align:center;padding:20px;color:#aaa"><i class="fa fa-spinner fa-spin"></i></div>';
  try {
    var res = await sbFetch(SB_URL + '/rest/v1/expert_reviews?product_id=eq.'+id+'&order=created_at.desc', { headers: SB_H });
    if (res.error || !res.data || !res.data.length) {
      list.innerHTML = '<p style="text-align:center;color:#aaa;font-size:13px;padding:20px 0">No reviews yet. Be the first!</p>';
      return;
    }
    list.innerHTML = res.data.map(function(r) {
      var date = new Date(r.created_at).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'});
      return '<div class="rev-item">' +
        '<div class="rev-item-top">' +
          '<span class="rev-item-name"><i class="fa fa-user-circle"></i> '+encodeHtml(r.reviewer_name||'Anonymous')+'</span>' +
          '<span class="rev-item-date">'+date+'</span>' +
        '</div>' +
        '<div class="rev-item-stars">'+renderStarsDisplay(r.rating, 13)+'</div>' +
        (r.comment ? '<div class="rev-item-comment">'+encodeHtml(r.comment)+'</div>' : '') +
      '</div>';
    }).join('');
  } catch(e) {
    list.innerHTML = '<p style="text-align:center;color:#aaa;font-size:13px">Could not load reviews.</p>';
  }
}
async function submitReview() {
  if (!_selectedStars) { document.getElementById('reviewErr').textContent = 'Please select a star rating.'; return; }
  var name = document.getElementById('reviewNameInput').value.trim() || 'Anonymous';
  var comment = document.getElementById('reviewCommentInput').value.trim();
  var btn = document.getElementById('reviewSubmitBtn');
  btn.disabled = true; btn.textContent = 'Submitting...';
  try {
    var res = await sbFetch(SB_URL + '/rest/v1/expert_reviews', {
      method: 'POST',
      headers: Object.assign({}, SB_H, { 'Content-Type': 'application/json', 'Prefer': 'return=minimal' }),
      body: JSON.stringify({ product_id: _currentReviewProductId, rating: _selectedStars, reviewer_name: name, comment: comment })
    });
    if (res.error) throw new Error('Failed');
    showToast('Review submitted — thank you! ⭐');
    selectStar(0);
    document.getElementById('reviewNameInput').value = '';
    document.getElementById('reviewCommentInput').value = '';
    _selectedStars = 0;
    loadReviews(_currentReviewProductId);
  } catch(e) {
    document.getElementById('reviewErr').textContent = 'Could not submit review. Try again.';
  }
  btn.disabled = false; btn.textContent = 'Submit Review';
}
async function getAvgRating(id) {
  try {
    var res = await sbFetch(SB_URL + '/rest/v1/expert_reviews?product_id=eq.'+id+'&select=rating', { headers: SB_H });
    if (res.error || !res.data || !res.data.length) return null;
    var avg = res.data.reduce(function(s,r){ return s+r.rating; }, 0) / res.data.length;
    return { avg: avg, count: res.data.length };
  } catch(e) { return null; }
}
function encodeHtml(s) {
  return (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ══════════════════════════════════════════════════════════════════════════════
// FEATURE: BULK / TRADE QUOTE
// ══════════════════════════════════════════════════════════════════════════════
var _bulkRows = [];
function openBulkQuote() {
  _bulkRows = [{ product: '', qty: 1 }];
  renderBulkRows();
  var overlay = document.getElementById('bulkOverlay');
  if (overlay) { overlay.classList.add('open'); document.body.style.overflow = 'hidden'; }
}
function closeBulkQuote() {
  var overlay = document.getElementById('bulkOverlay');
  if (overlay) overlay.classList.remove('open');
  document.body.style.overflow = '';
}
function addBulkRow() {
  _bulkRows.push({ product: '', qty: 1 });
  renderBulkRows();
}
function removeBulkRow(i) {
  if (_bulkRows.length <= 1) return;
  _bulkRows.splice(i, 1);
  renderBulkRows();
}
function renderBulkRows() {
  var all = getAllProducts();
  var opts = '<option value="">-- Select Product --</option>' + all.map(function(p){
    return '<option value="'+p.id+'">'+p.name+(hasVisiblePrice(p) ? ' ('+p.price.toFixed(3)+' KWD)' : '')+'</option>';
  }).join('');
  document.getElementById('bulkRows').innerHTML = _bulkRows.map(function(r, i) {
    return '<div class="bulk-row">'+
      '<select class="bulk-sel" onchange="_bulkRows['+i+'].product=parseInt(this.value)||this.value">'+opts+'</select>'+
      '<input type="number" class="bulk-qty" value="'+r.qty+'" min="1" placeholder="Qty" autocomplete="off" onchange="_bulkRows['+i+'].qty=parseInt(this.value)||1" />'+
      '<button class="bulk-del-btn" onclick="removeBulkRow('+i+')" '+(i===0&&_bulkRows.length===1?'disabled':'')+'>'+
        '<i class="fa fa-trash"></i>'+
      '</button>'+
    '</div>';
  }).join('');
}
function sendBulkQuote() {
  var name = (document.getElementById('bulkName')||{}).value || '';
  var phone = (document.getElementById('bulkPhone')||{}).value || '';
  var all = getAllProducts();
  var lines = _bulkRows.filter(function(r){ return r.product; }).map(function(r) {
    var p = all.find(function(x){ return x.id == r.product; });
    return p ? '• ' + p.name + ' × ' + r.qty : null;
  }).filter(Boolean);
  if (!lines.length) { showToast('Please select at least one product'); return; }
  var msg = '📋 *Bulk / Trade Quote Request*\n';
  if (name) msg += '👤 Name: ' + name + '\n';
  if (phone) msg += '📞 Phone: ' + phone + '\n';
  msg += '\n*Items Requested:*\n' + lines.join('\n') + '\n\n_From Expert Hardware Website_';
  window.open('https://wa.me/96597474193?text=' + encodeURIComponent(msg), '_blank');
  closeBulkQuote();
}

// ══════════════════════════════════════════════════════════════════════════════
// FEATURE: ORDER TRACKING
// ══════════════════════════════════════════════════════════════════════════════
function openOrderTracker() {
  var overlay = document.getElementById('trackOverlay');
  if (!overlay) return;
  document.getElementById('trackOrderId').value = '';
  document.getElementById('cancelOrderId').value = '';
  document.getElementById('cancelResults').innerHTML = '';
  document.getElementById('trackResults').innerHTML = '';
  document.getElementById('trackErr').textContent = '';
  switchOrderTab('track');
  overlay.classList.add('open');
  document.body.style.overflow = 'hidden';
}
function closeOrderTracker() {
  var overlay = document.getElementById('trackOverlay');
  if (overlay) overlay.classList.remove('open');
  document.body.style.overflow = '';
}
function switchOrderTab(tab) {
  document.getElementById('panelTrack').style.display  = tab === 'track'  ? '' : 'none';
  document.getElementById('panelCancel').style.display = tab === 'cancel' ? '' : 'none';
  document.getElementById('tabTrack').classList.toggle('active',  tab === 'track');
  document.getElementById('tabCancel').classList.toggle('active', tab === 'cancel');
}
// Pulls an Order ID out of whatever the customer pasted (tolerates surrounding
// spaces, a leading "Order ID:" label, or being copied with extra text).
// New orders have a 10-char code ("K7MQ4-XR2PT", dash optional); orders placed
// before that have the long UUID form, which is still accepted.
function _parseOrderId(raw) {
  var s = String(raw || '');
  var u = s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (u) return u[0].toLowerCase();
  var c = s.match(/\b([A-Z0-9]{5})[-\s]?([A-Z0-9]{5})\b/i);
  return c ? (c[1] + c[2]).toUpperCase() : null;
}
async function findCancelOrders() {
  var inputEl = document.getElementById('cancelOrderId');
  var orderId = _parseOrderId(inputEl && inputEl.value);
  var errEl = document.getElementById('cancelErr');
  var resultsEl = document.getElementById('cancelResults');
  if (!orderId) { errEl.textContent = 'Please enter your Order ID (from your confirmation email).'; resultsEl.innerHTML = ''; return; }
  errEl.textContent = '';
  resultsEl.innerHTML = '<div style="text-align:center;padding:20px;color:#aaa"><i class="fa fa-spinner fa-spin"></i> Searching...</div>';
  try {
    var res = await sbFetch(SB_URL + '/rest/v1/rpc/get_order_by_code', {
      method: 'POST',
      headers: Object.assign({}, SB_H, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ p_code: orderId })
    });
    if (res.error || !res.data || !res.data.length) {
      resultsEl.innerHTML = '<div style="text-align:center;padding:24px;color:#aaa"><i class="fa fa-search" style="font-size:32px;opacity:0.3;display:block;margin-bottom:10px"></i><p>No order found with that Order ID.<br><small>Check you typed the whole ID from your confirmation email.</small></p></div>';
      return;
    }
    var now = Date.now();
    var html = res.data.map(function(o) {
      var created = new Date(o.created_at).getTime();
      var ageMs = now - created;
      var canCancel = ageMs < 3600000 && o.status !== 'cancelled' && o.status !== 'delivered';
      var minsAgo = Math.floor(ageMs / 60000);
      var dt = new Date(o.created_at).toLocaleString('en-GB',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});
      var items = '';
      try { var arr = typeof o.items==='string' ? JSON.parse(o.items) : (o.items||[]); items = arr.map(function(it){ return it.name+' ×'+it.qty; }).join(', '); } catch(e){}
      var statusColor = {pending:'#f59e0b',confirmed:'#3b82f6',delivered:'#16a34a',cancelled:'#dc2626'}[o.status]||'#aaa';
      var st = o.status||'pending';
      return '<div class="track-order-card">'+
        '<div class="track-status-row">'+
          '<div><div class="track-status-label" style="color:'+statusColor+'">'+st.charAt(0).toUpperCase()+st.slice(1)+'</div>'+
          '<div class="track-date">'+dt+' &nbsp;·&nbsp; '+minsAgo+' min ago</div></div>'+
          '<div class="track-total">'+parseFloat(o.total||0).toFixed(3)+' KWD</div>'+
        '</div>'+
        '<div class="track-items">'+items+'</div>'+
        (canCancel
          ? '<button class="cancel-order-btn" onclick="cancelOrder(\''+o.id+'\',this)"><i class="fa fa-times-circle"></i> Cancel This Order</button>'
          : (o.status==='cancelled'
            ? '<div class="cancel-status-msg cancelled">Order already cancelled</div>'
            : ageMs >= 3600000
            ? '<div class="cancel-status-msg expired"><i class="fa fa-lock"></i> Cannot cancel — over 1 hour old</div>'
            : '<div class="cancel-status-msg delivered">Order '+st+' — cannot cancel</div>')
        )+
      '</div>';
    }).join('');
    resultsEl.innerHTML = html;
  } catch(e) {
    resultsEl.innerHTML = '<p style="color:#dc2626;text-align:center">Could not load orders. Try again.</p>';
  }
}
async function cancelOrder(orderId, btn) {
  if (!confirm('Are you sure you want to cancel this order?')) return;
  btn.disabled = true;
  btn.innerHTML = '<i class="fa fa-spinner fa-spin"></i> Cancelling...';
  var res = await sbFetch(SB_URL + '/rest/v1/rpc/cancel_order', {
    method: 'POST',
    headers: Object.assign({}, SB_H, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ p_id: orderId })
  });
  if (res.error || res.data !== true) {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa fa-times-circle"></i> Cancel This Order';
    showToast('Could not cancel. Please try again.');
  } else {
    btn.closest('.track-order-card').querySelector('.cancel-order-btn').outerHTML = '<div class="cancel-status-msg cancelled"><i class="fa fa-check-circle"></i> Order cancelled successfully</div>';
    showToast('✅ Order cancelled.');
  }
}
async function trackOrder() {
  var inputEl = document.getElementById('trackOrderId');
  var orderId = _parseOrderId(inputEl && inputEl.value);
  var errEl = document.getElementById('trackErr');
  var resultsEl = document.getElementById('trackResults');
  if (!orderId) { errEl.textContent = 'Please enter your Order ID (from your confirmation email).'; resultsEl.innerHTML = ''; return; }
  errEl.textContent = '';
  resultsEl.innerHTML = '<div style="text-align:center;padding:20px;color:#aaa"><i class="fa fa-spinner fa-spin"></i> Searching...</div>';
  try {
    var res = await sbFetch(SB_URL + '/rest/v1/rpc/get_order_by_code', {
      method: 'POST',
      headers: Object.assign({}, SB_H, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ p_code: orderId })
    });
    if (res.error || !res.data || !res.data.length) {
      resultsEl.innerHTML = '<div style="text-align:center;padding:24px;color:#aaa"><i class="fa fa-search" style="font-size:32px;opacity:0.3;display:block;margin-bottom:10px"></i><p>No order found with that Order ID.<br><small>Check you typed the whole ID from your confirmation email.</small></p></div>';
      return;
    }
    var statusIcon = { pending:'fa-clock', confirmed:'fa-check-circle', delivered:'fa-truck', cancelled:'fa-times-circle' };
    var statusColor = { pending:'#f59e0b', confirmed:'#3b82f6', delivered:'#16a34a', cancelled:'#dc2626' };
    resultsEl.innerHTML = res.data.map(function(o) {
        var dt = o.created_at ? new Date(o.created_at).toLocaleString('en-GB',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}) : '—';
        var items = '';
        try { var arr = typeof o.items==='string' ? JSON.parse(o.items) : (o.items||[]); items = arr.map(function(it){ return it.name+' ×'+it.qty; }).join(', '); } catch(e){}
        var st = o.status || 'pending';
        var icon = statusIcon[st] || 'fa-circle';
        var color = statusColor[st] || '#aaa';
        return '<div class="track-order-card">'+
          '<div class="track-status-row">'+
            '<i class="fa '+icon+'" style="color:'+color+';font-size:20px"></i>'+
            '<div>'+
              '<div class="track-status-label" style="color:'+color+'">'+st.charAt(0).toUpperCase()+st.slice(1)+'</div>'+
              '<div class="track-date">'+dt+'</div>'+
            '</div>'+
            '<div class="track-total">'+parseFloat(o.total||0).toFixed(3)+' KWD</div>'+
          '</div>'+
          '<div class="track-items">'+items+'</div>'+
          (o.address ? '<div class="track-addr"><i class="fa fa-map-marker-alt"></i> '+o.address+'</div>' : '')+
        '</div>';
      }).join('');
  } catch(e) {
    resultsEl.innerHTML = '<p style="color:#dc2626;text-align:center">Could not load orders. Try again.</p>';
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// FEATURE: WHATSAPP CHAT FAB
// ══════════════════════════════════════════════════════════════════════════════
function openWAChat() {
  window.open('https://wa.me/96597474193?text=' + encodeURIComponent('Hi! I\'d like to ask about your products at Expert Hardware 🔧'), '_blank');
}

// Call on page load to restore recently viewed and wishlist state
(function initExtras() {
  setTimeout(function() {
    renderRecentlyViewed();
    renderWishlistCount();
  }, 500);
})();

// Backs the WebSite/SearchAction schema in index.html's <head> — a visitor
// arriving from a search engine's sitelinks search box (?q=...) lands here
// with the same search already applied, instead of an unfiltered homepage.
(function _applySearchQueryParam() {
  try {
    var q = new URLSearchParams(window.location.search).get('q');
    if (q) {
      var input = document.getElementById('searchInput');
      if (input) input.value = q;
    }
  } catch(e) {}
})();

// Header search icon (desktop only, see css/01-base.css) — reveals an inline
// input right in the header instead of jumping the page down to the product
// grid's own search box (the previous scroll-to-and-focus behavior read as
// the page yanking itself away, flagged directly). Typing here mirrors into
// the real #searchInput and reuses its existing live-filter listener, so
// there's one source of truth for the actual search logic, and no scroll
// happens at all.
function toggleHeaderSearch(forceOpen) {
  var wrap = document.getElementById('headerSearchWrap');
  var open = typeof forceOpen === 'boolean' ? forceOpen : !wrap.classList.contains('open');
  wrap.classList.toggle('open', open);
  var input = document.getElementById('headerSearchInput');
  if (open) {
    setTimeout(function() { input.focus(); }, 50);
  } else {
    input.value = '';
    onHeaderSearchInput('');
  }
}

function onHeaderSearchInput(val) {
  var real = document.getElementById('searchInput');
  if (!real) return;
  real.value = val;
  debouncedRenderProducts();
  // Same closest-match-first overlay the grid's own search box opens (see
  // js/02-catalog-render.js) — this used to only mirror into the grid
  // filter with no visible feedback until you scrolled down to it.
  debouncedSearchOverlay(val);
}

// Enter on either search box jumps straight to the results instead of
// doing nothing (the grid form has onsubmit="return false" to stop an
// actual page reload, and the header input never had a submit at all).
// If the overlay's open, this is exactly what "View all results" does;
// if someone types fast and hits Enter before the debounce fires, force
// an immediate overlay update first so viewAllSearchResults() has
// something to scroll past instead of jumping to a stale/empty grid.
function submitHeaderSearch() {
  var val = document.getElementById('headerSearchInput').value;
  if (!val.trim()) return;
  renderProducts();
  updateSearchOverlay(val);
  viewAllSearchResults();
  // Hide the header search box without going through toggleHeaderSearch(false)
  // — that clears headerSearchInput and mirrors the empty value into the
  // real #searchInput via onHeaderSearchInput(''), which wiped out the
  // search that was just submitted a moment before the debounce re-ran it,
  // so the grid landed back on "show everything" instead of staying on
  // whatever was searched.
  document.getElementById('headerSearchWrap').classList.remove('open');
}
function submitGridSearch() {
  var val = document.getElementById('searchInput').value;
  if (!val.trim()) return;
  renderProducts();
  updateSearchOverlay(val);
  viewAllSearchResults();
}

document.addEventListener('click', function(e) {
  var wrap = document.getElementById('headerSearchWrap');
  if (wrap && wrap.classList.contains('open') && !wrap.contains(e.target)) {
    toggleHeaderSearch(false);
  }
});

// Render products immediately from hardcoded array (instant display), then
// load live stock/photos/hidden status from Supabase and re-render. This runs
// here (last script to load) so every helper renderProducts() needs is defined.
renderProducts();
// Safety net for renderProducts()'s "still loading" check (see
// window._catalogReady in js/02-catalog-render.js) — even if the Supabase
// fetch fails outright (not just a partial field error, which loadSBData()
// already recovers from on its own), this still flips the flag so a
// category with no matching hardcoded/base products doesn't show "Loading
// products..." forever.
loadSBData().catch(function() {
  window._catalogReady = true;
  window._catalogLoadFailed = true;
  renderProducts();
  // Also build the crawlable link list on this path — the grid only renders
  // its first batch now, so without this a failed fetch leaves the homepage
  // linking to ~48 product pages instead of every product it does know about.
  if (typeof _renderSeoProductLinks === 'function') _renderSeoProductLinks();
}).then(function() {
  // Whole catalog is in (or the fetch failed and we're on the built-in list):
  // if the address is a category or product link, open it now.
  try { _pmOpenFromLocation(); } catch (e) {}
});

// <base href="/"> (index.html) makes a bare "#section" link resolve to
// "/#section", which would reload the whole page whenever the address bar holds
// a product link. Handle those clicks in-page instead: close any open product,
// then scroll to the section.
document.addEventListener('click', function(e) {
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
  var a = e.target.closest && e.target.closest('a[href^="#"]');
  if (!a) return;
  var h = a.getAttribute('href');
  e.preventDefault();
  var overlay = document.getElementById('prodOverlay');
  var wasOpen = overlay && overlay.classList.contains('open');
  if (wasOpen) closeProduct();
  var go = function() {
    var t = h.length > 1 ? document.getElementById(decodeURIComponent(h.slice(1))) : null;
    if (t) t.scrollIntoView({ behavior: 'smooth' });
    else if (h === '#') window.scrollTo({ top: 0, behavior: 'smooth' });
    if (!wasOpen) history.replaceState(history.state, '', location.pathname + location.search + h);
  };
  if (wasOpen) setTimeout(go, 80); else go();
});
if (new URLSearchParams(window.location.search).get('q')) {
  setTimeout(scrollToProducts, 300);
}
