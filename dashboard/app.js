// Token Radar v3 — renders the board from window.RADAR (data.js, written by main.ts).
// No network: no fetch, no imports, no remote resources. State lives in the URL hash
// so a screenshot can open a filtered, sorted or detailed view directly.

(function () {
  var data = window.RADAR;
  var meta = data.meta;
  var rows = data.rows;

  function money(n) {
    if (n === null || n === undefined) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'k';
    return '$' + Math.round(n);
  }
  function rangeText(lo, hi) {
    // "$5.4–37.4M" when both ends share a unit, else the full form.
    function unit(n) { return n >= 1e9 ? 'B' : n >= 1e6 ? 'M' : n >= 1e3 ? 'k' : ''; }
    function val(n, u) {
      if (u === 'B') return (n / 1e9).toFixed(1);
      if (u === 'M') return (n / 1e6).toFixed(1);
      if (u === 'k') return (n / 1e3).toFixed(0);
      return String(Math.round(n));
    }
    var ulo = unit(lo);
    var uhi = unit(hi);
    if (ulo === uhi && ulo) return '$' + val(lo, ulo) + '–' + val(hi, uhi) + ulo;
    return money(lo) + '–' + money(hi);
  }
  function pct(n) {
    if (n === null || n === undefined) return '—';
    return (n >= 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  var qEl = document.getElementById('q');
  var catEl = document.getElementById('cat');
  var verdictEl = document.getElementById('verdict');
  var wlEl = document.getElementById('wl');
  var sortEl = document.getElementById('sort');
  var rowsEl = document.getElementById('rows');
  var countEl = document.getElementById('count');
  var detailEl = document.getElementById('detail');

  // Category filter options, most rows first.
  var counts = {};
  rows.forEach(function (r) { counts[r.category || 'Unknown'] = (counts[r.category || 'Unknown'] || 0) + 1; });
  Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c + ' (' + counts[c] + ')';
    catEl.appendChild(o);
  });

  var selected = null;

  function view() {
    var q = qEl.value.trim().toLowerCase();
    return rows.filter(function (r) {
      if (q && (r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0 && (r.category || '').toLowerCase().indexOf(q) < 0)) return false;
      if (catEl.value && (r.category || 'Unknown') !== catEl.value) return false;
      if (verdictEl.value && r.verdict !== verdictEl.value) return false;
      if (wlEl.checked && !r.watchlist) return false;
      return true;
    });
  }

  function sorted(list) {
    var s = sortEl.value;
    var copy = list.slice();
    if (s === 'odds') copy.sort(function (a, b) { return b.odds_12m - a.odds_12m || b.implied_value_usd - a.implied_value_usd; });
    else if (s === 'raw') copy.sort(function (a, b) { return b.raw_implied_usd - a.raw_implied_usd; });
    else if (s === 'perhour') copy.sort(function (a, b) { return b.per_hour_usd - a.per_hour_usd; });
    else if (s === 'tvl') copy.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
    else if (s === 'growth') copy.sort(function (a, b) { return (b.change_7d === null ? -1e9 : b.change_7d) - (a.change_7d === null ? -1e9 : a.change_7d); });
    else copy.sort(function (a, b) { return a.rank - b.rank; });
    return copy;
  }

  function render() {
    var list = sorted(view());
    countEl.textContent = 'Showing ' + list.length + ' of ' + rows.length + ' ranked protocols';
    rowsEl.innerHTML = list.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"' + (selected === r.slug ? ' class="sel"' : '') + '>'
        + '<td>' + r.rank + '</td>'
        + '<td class="name"><b>' + esc(r.name) + '</b><span>' + esc(r.slug) + (r.watchlist ? ' <span class="wl">WATCHLIST</span>' : '') + '</span></td>'
        + '<td>' + esc(r.category || '—') + '</td>'
        + '<td>' + money(r.tvl_usd) + '</td>'
        + '<td>' + pct(r.change_7d) + '</td>'
        + '<td>' + money(r.raw_implied_usd) + '</td>'
        + '<td>' + r.odds_12m.toFixed(2) + '</td>'
        + '<td><b>' + money(r.implied_value_usd) + '</b></td>'
        + '<td>' + rangeText(r.value_low_usd, r.value_high_usd) + '</td>'
        + '<td>$' + r.per_hour_usd.toFixed(2) + '</td>'
        + '<td><span class="pill ' + r.verdict + '">' + r.verdict + '</span></td>'
        + '</tr>';
    }).join('');
    rowsEl.querySelectorAll('tr').forEach(function (tr) {
      tr.addEventListener('click', function () { showDetail(tr.getAttribute('data-slug')); });
    });
  }

  function showDetail(slug) {
    var r = rows.find(function (x) { return x.slug === slug; });
    if (!r) return;
    selected = slug;
    var factor = meta.odds.categoryFactor ? meta.odds.categoryFactor[r.category || 'Unknown'] : undefined;
    var steps = r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    detailEl.innerHTML =
      '<h2>' + esc(r.name) + '</h2>'
      + '<p class="meta">Rank #' + r.rank + ' · ' + esc(r.category || 'Unknown') + ' · ' + esc(r.chains.join(', '))
      + (r.watchlist ? ' · on the watchlist' : '') + '</p>'
      + '<div class="lbl">Expected value</div><div class="big">' + money(r.implied_value_usd) + '</div>'
      + '<div class="rangebar"><i></i></div>'
      + '<div class="rangetxt"><span>' + money(r.value_low_usd) + '</span><span>range ÷/× ' + meta.rangeFactor.toFixed(2) + '</span><span>' + money(r.value_high_usd) + '</span></div>'
      + '<dl>'
      + '<dt>Raw implied value</dt><dd>' + money(r.raw_implied_usd) + '</dd>'
      + '<dt>12-month launch odds</dt><dd>' + r.odds_12m.toFixed(2) + '</dd>'
      + (factor !== undefined ? '<dt>Category factor</dt><dd>' + factor.toFixed(2) + '</dd>' : '')
      + '<dt>TVL</dt><dd>' + money(r.tvl_usd) + '</dd>'
      + '<dt>7-day TVL change</dt><dd>' + pct(r.change_7d) + '</dd>'
      + '<dt>Age</dt><dd>' + (r.age_years === null ? 'unknown' : r.age_years.toFixed(1) + ' yrs') + '</dd>'
      + '<dt>Farmer share if it launches</dt><dd>' + money(r.farmer_value_usd) + '</dd>'
      + '<dt>Gas for the plan</dt><dd>$' + r.gas_usd.toFixed(2) + '</dd>'
      + '<dt>Time required</dt><dd>' + r.hours + ' hours</dd>'
      + '<dt>Conditional $/hour</dt><dd>$' + r.per_hour_usd.toFixed(2) + '</dd>'
      + '<dt>Verdict</dt><dd><span class="pill ' + r.verdict + '">' + r.verdict + '</span></dd>'
      + '</dl>'
      + '<div class="lbl">Farm plan</div><ol>' + steps + '</ol>';
    render();
    try { history.replaceState(null, '', '#detail=' + slug); } catch (e) { /* file:// has no history API in some shells */ }
  }

  // Hash-driven initial state: #detail=<slug>, #verdict=Farm, #category=RWA, #sort=odds.
  var hash = (location.hash || '').replace(/^#/, '');
  hash.split('&').forEach(function (pair) {
    var kv = pair.split('=');
    if (kv[0] === 'verdict' && ['Farm', 'Watch', 'Skip'].indexOf(kv[1]) >= 0) verdictEl.value = kv[1];
    if (kv[0] === 'category') catEl.value = decodeURIComponent(kv[1] || '');
    if (kv[0] === 'sort' && ['rank', 'odds', 'raw', 'perhour', 'tvl', 'growth'].indexOf(kv[1]) >= 0) sortEl.value = kv[1];
  });

  [qEl, catEl, verdictEl, wlEl, sortEl].forEach(function (el) {
    el.addEventListener('input', render);
    el.addEventListener('change', render);
  });

  render();
  var detailSlug = null;
  hash.split('&').forEach(function (pair) {
    var kv = pair.split('=');
    if (kv[0] === 'detail') detailSlug = decodeURIComponent(kv[1] || '');
  });
  if (detailSlug) showDetail(detailSlug);
})();
