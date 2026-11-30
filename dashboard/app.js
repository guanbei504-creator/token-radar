// Token Launch Radar's page. Reads window.RADAR (written beside dashboard/ by main.ts) and renders
// the ranked board, the evidence ladders, a per-protocol detail view and the already-trading view.
// The page re-prices every row in the browser from the published fit parameters and says so in the
// integrity strip: if the numbers on the board did not come from the model printed above them, the
// strip fails loudly instead of passing silently. No network, no framework.
(function () {
  'use strict';
  var D = window.RADAR;
  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var usd = function (n) {
    if (n === null || n === undefined) return '—';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  };
  var usdFull = function (n) { return '$' + Math.round(n).toLocaleString('en-US'); };
  var signed = function (n) { return (n < 0 ? '−$' : '$') + Math.round(Math.abs(n)).toLocaleString('en-US'); };
  var pct = function (x, d) { return (x * 100).toFixed(d === undefined ? 0 : d) + '%'; };
  var miss = function (x) { return '×' + x.toFixed(2); };
  var growthTerm = function (c) { return Math.max(-50, Math.min(100, c === null || c === undefined ? 0 : c)) / 100; };

  // ------------------------------------------------------------ the model, re-run in the browser
  // These two functions mirror lib/model.ts term for term, from the parameters data.js publishes.
  function launchValue(r) {
    var v = D.fit.value;
    if (v.intercept === null) return r.tvl_usd * v.flat_ratio;
    var z = v.intercept + v.slope * (Math.log(r.tvl_usd) - Math.log(1e8));
    if (v.growth_coef !== null) z += v.growth_coef * growthTerm(r.change_7d);
    if (v.age_coef !== null) z += v.age_coef * Math.log(1 + (r.age_days === null ? v.median_age_days : r.age_days) / 365.25);
    if (v.chains_coef !== null) z += v.chains_coef * Math.log(Math.max(1, r.chains.length));
    z += v.cat_offsets[r.category] || 0;
    return Math.exp(z);
  }
  function launchOdds(r) {
    var o = D.fit.odds;
    var age = r.age_days === null ? o.median_age_days : r.age_days;
    var z = o.intercept;
    if (o.years_coef !== null) z += o.years_coef * Math.log(Math.max(1, age) / 365.25);
    if (o.catshare_coef !== null) z += o.catshare_coef * (o.cat_share[r.category] !== undefined ? o.cat_share[r.category] : o.global_rate);
    if (o.size_coef !== null) z += o.size_coef * Math.log(Math.max(1, r.tvl_usd) / 1e8);
    if (o.growth_coef !== null) z += o.growth_coef * growthTerm(r.change_7d);
    if (o.chains_coef !== null) z += o.chains_coef * Math.log(Math.max(1, r.chains.length));
    z = Math.max(-30, Math.min(30, z));
    return 1 / (1 + Math.exp(-z));
  }
  function fnv(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  var GAS = { Ethereum: 8, BSC: 1.5, Solana: 0.3, Arbitrum: 0.3, Base: 0.3, OP: 0.3, Polygon: 0.3, Avalanche: 0.8, Mantle: 0.3, Linea: 0.3, Scroll: 0.3, zkSync: 0.3, Blast: 0.3, Mode: 0.3, Manta: 0.3, Taiko: 0.3, Berachain: 0.3, Sonic: 0.3, Sui: 0.3, Aptos: 0.3, Tron: 1 };
  function gasOf(r) { var g = GAS[r.chains.length ? r.chains[0] : '']; return g === undefined ? 1 : g; }
  function planHours(r) { return r.econ.hours; }

  var state = { ticket: D.scenario.ticket_usd, share: D.scenario.share, tbill: D.scenario.tbill_apr, verdict: 'all', q: '', cat: 'all', tag: 'all', sort: 'rank' };
  function econ(r, ticket, share, tbill) {
    var t = ticket === undefined ? state.ticket : ticket;
    var sh = share === undefined ? state.share : share;
    var tb = tbill === undefined ? state.tbill : tbill;
    var slice = r.implied_value_usd * sh * (t / (r.tvl_usd + t));
    var weeks = Math.max(1, Math.ceil(r.hold_days / 7));
    var fees = (4 + 0.5 * weeks) * gasOf(r) + 1;
    var tbc = t * tb * (r.hold_days / 365);
    var net = slice - fees - tbc;
    var hours = planHours(r);
    var nph = hours > 0 ? net / hours : 0;
    return { slice: slice, fees: fees, tbill: tbc, net: net, hours: hours, nph: nph, verdict: net < 0 ? 'skip' : nph >= D.scenario.min_hourly_usd ? 'farm' : 'thin' };
  }
  function netAt(r, t) { return econ(r, t).net; }
  function threshold(r, hourly) {
    var target = function (t) { var e = econ(r, t); return hourly ? e.nph - D.scenario.min_hourly_usd : e.net; };
    var lo = Math.log(100), hi = Math.log(1e8), gr = (Math.sqrt(5) - 1) / 2;
    var c = hi - gr * (hi - lo), d = lo + gr * (hi - lo);
    for (var i = 0; i < 60; i++) {
      if (target(Math.exp(c)) < target(Math.exp(d))) { hi = d; d = c; c = hi - gr * (hi - lo); }
      else { lo = c; c = d; d = lo + gr * (hi - lo); }
    }
    var peak = Math.exp((lo + hi) / 2);
    if (target(peak) < 0) return null;
    var a = 100, b = peak;
    if (target(a) >= 0) return 100;
    for (var j = 0; j < 50; j++) { var m = (a + b) / 2; if (target(m) >= 0) b = m; else a = m; }
    return Math.ceil(b / 10) * 10;
  }

  // ------------------------------------------------------------ header, formula, integrity, KPIs
  var C = D.counts, V = D.fit.value, O = D.fit.odds, H = D.evidence.honesty;
  $('#sub').textContent = 'Snapshot ' + D.as_of + ' · ' + D.source + ' · ' + C.protocols + ' protocols scanned, ' +
    C.pre_token + ' with no token yet, ' + C.ranked + ' ranked. The house watchlist holds ' + C.watchlist +
    ' protocols; this board covers all ' + C.watchlist + ' and adds ' + (C.ranked - C.watchlist) +
    ' more the snapshot itself supports. Model ' + D.model_version + '.';
  $('#formula').innerHTML =
    '<code>impliedValue(p) = launchValue(p) × launchOdds(p)</code>' +
    '<span>launch value: a regression on the ' + V.peers_n + ' priced peers puts a $100M-TVL launch at <b>' + usd(V.base_at_100m_usd) +
    '</b>, scaling as TVL<sup>' + V.slope.toFixed(4) + '</sup> · launch odds: a logistic fit on ' + O.population_n +
    ' protocols listed a year or more, of which ' + pct(O.global_rate) + ' have launched</span>' +
    '<span class="seal">board seal <code>' + D.seal + '</code> · every figure below is recomputed from the snapshot, nothing is typed in</span>';
  (function integrity() {
    var matched = 0, i, r;
    for (i = 0; i < D.rows.length; i++) {
      r = D.rows[i];
      if (Math.abs(Math.max(1, Math.round(launchValue(r) * launchOdds(r))) - r.implied_value_usd) <= 1) matched++;
    }
    var seal = fnv(D.rows.map(function (x) { return x.rank + '|' + x.slug + '|' + x.implied_value_usd + '|' + x.tvl_usd + ';'; }).join(''));
    var mono = true;
    for (i = 1; i < D.rows.length; i++) if (D.rows[i].implied_value_usd > D.rows[i - 1].implied_value_usd) mono = false;
    var watch = D.rows.filter(function (x) { return x.tag === 'watchlist'; }).length;
    var ledgerSum = D.ledger.reduce(function (s, l) { return s + l.count; }, 0);
    var ok = matched === D.rows.length && seal === D.seal && mono && watch === C.watchlist && ledgerSum === C.protocols;
    var el = $('#integrity');
    el.className = 'integrity ' + (ok ? 'ok' : 'bad');
    el.textContent = ok
      ? 'Integrity ✓ — this page recomputed all ' + D.rows.length + ' implied values from the published fit and matched every one within $1; the board seal, the rank order, all ' + C.watchlist + ' watchlist rows and the ' + ledgerSum + '-protocol ledger re-check.'
      : 'Integrity ✗ — recomputation matched ' + matched + ' of ' + D.rows.length + ' rows; seal ' + (seal === D.seal ? 'ok' : 'MISMATCH') + '; rank order ' + (mono ? 'ok' : 'BROKEN') + '; watchlist rows ' + watch + '; ledger ' + ledgerSum + '. Do not trust this page.';
  })();
  $('#kpis').innerHTML = [
    ['Value fit, held out', 'miss ' + miss(V.wf_miss), 'walk-forward on ' + V.wf_n + ' newer peers; leave-one-out ' + miss(V.loo_miss) + '. The flat multiple it replaced: ' + miss(V.flat_wf_miss) + ' / ' + miss(V.flat_loo_miss) + '.'],
    ['Launch odds, held out', 'Brier ' + O.wf_brier.toFixed(3), 'walk-forward, against ' + O.base_wf_brier.toFixed(3) + ' for the base rate; ten-fold ' + O.cv_brier.toFixed(3) + ' against ' + O.base_cv_brier.toFixed(3) + '; ' + pct(O.wf_acc) + ' of held-out calls right.'],
    ['Printed ranges, tested', pct(H.cover50, 0) + ' inside P25–P75', 'on the ' + H.n + ' newer walk-forward peers the band claims 50% of; the P10–P90 band held ' + pct(H.cover80, 0) + ' against its 80% claim.'],
    ['Terms that survived', V.terms.length + ' of 6 · ' + O.terms.length + ' of 6', 'value kept: ' + V.terms.join(', ') + '. Odds kept: ' + O.terms.join(', ') + '. Everything rejected is tabled below with its scores, controls included.'],
    ['Worth farming at ' + usdFull(D.scenario.ticket_usd), C.farm + ' of ' + C.ranked, 'after fees and forgone T-bill interest, at ' + pct(D.scenario.share, 1) + ' of the drop: ' + C.farm + ' farm, ' + C.thin + ' thin, ' + C.skip + ' skip. Change the ticket above and every verdict re-prices.']
  ].map(function (k) { return '<div class="kpi"><p class="kpi-k">' + k[0] + '</p><p class="kpi-v">' + k[1] + '</p><p class="kpi-n">' + k[2] + '</p></div>'; }).join('');

  // ------------------------------------------------------------ ledger
  var LANES = { 'ranked-watchlist': '#e8a33d', 'ranked-floor': '#c47f27', 'ranked-early': '#8a5a1d', priced: '#4f9da6', unpriced: '#5b7a8c', cex: '#7a4a56', versioned: '#5d5470', wrapped: '#546e5a', bridge: '#6e6250', staked: '#4a5d78', exchange: '#75543a', unranked: '#3c4450' };
  $('#ledgerbar').innerHTML = D.ledger.map(function (l) {
    return '<span style="width:' + (l.count / C.protocols * 100).toFixed(2) + '%;background:' + (LANES[l.key] || '#555') + '" title="' + esc(l.label) + ': ' + l.count + '"></span>';
  }).join('');
  $('#ledgerlegend').innerHTML = D.ledger.map(function (l) {
    return '<span class="lane"><i style="background:' + (LANES[l.key] || '#555') + '"></i>' + esc(l.label) + ' — <b>' + l.count + '</b></span>';
  }).join(' ');

  // ------------------------------------------------------------ evidence
  $('#evidence-note').textContent = 'A candidate term joins a fit only if it improves both held-out tests and keeps its coefficient\u2019s sign in at least 90% of 100 bootstrap refits. ' +
    'The ladders run in a fixed order against everything kept so far, so each row is the price of adding that one term. Two of the twelve candidates are controls — a slug\u2019s length for value, a name\u2019s length for odds — ' +
    'planted to prove the gate can say no. The odds population is restricted to protocols listed at least 365 days before the snapshot: each has had a full year in which a launch could have happened, so the record is not censored by youth.';
  function ladderRows(steps, kind) {
    return '<tr><th>Term, in test order</th><th>' + (kind === 'value' ? 'Leave-one-out' : 'Ten-fold CV') + '</th><th>Walk-forward</th><th>Sign stability</th><th>Verdict</th></tr>' +
      steps.map(function (s) {
        var a = kind === 'value' ? miss(s.loo_miss) : s.cv_brier.toFixed(3);
        var b = kind === 'value' ? miss(s.wf_miss) : s.wf_brier.toFixed(3);
        return '<tr><td>' + esc(s.label) + '</td><td class="num">' + a + '</td><td class="num">' + b + '</td><td class="num">' +
          (s.stability === null ? '—' : pct(s.stability, 0)) + '</td><td>' + (s.kept ? '<span class="kept">kept</span>' : '<span class="cut">rejected</span>') + '</td></tr>';
      }).join('');
  }
  $('#value-ladder').innerHTML = ladderRows(D.evidence.value_ladder, 'value');
  $('#odds-ladder').innerHTML = ladderRows(D.evidence.odds_ladder, 'odds');
  $('#odds-buckets').innerHTML = '<tr><th>Time listed, no token yet</th><th class="num">Protocols</th><th class="num">Launched since</th><th class="num">Launch rate</th></tr>' +
    D.evidence.odds_buckets.map(function (b) {
      return '<tr><td>' + esc(b.label) + '</td><td class="num">' + b.n + '</td><td class="num">' + b.launched + '</td><td class="num">' + pct(b.rate, 1) + '</td></tr>';
    }).join('');

  // ------------------------------------------------------------ the board
  var cats = [];
  D.rows.forEach(function (r) { if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category); });
  cats.sort();
  $('#cat').innerHTML = '<option value="all">All categories</option>' + cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  var tagName = { watchlist: 'Watchlist', derived: 'Derived', early: 'Early' };
  var vName = { farm: 'FARM', thin: 'THIN', skip: 'SKIP' };
  function visible() {
    var q = state.q.trim().toLowerCase();
    return D.rows.filter(function (r) {
      if (state.cat !== 'all' && r.category !== state.cat) return false;
      if (state.tag !== 'all' && r.tag !== state.tag) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    }).map(function (r) { return { r: r, e: econ(r) }; })
      .filter(function (x) { return state.verdict === 'all' || x.e.verdict === state.verdict; })
      .sort(function (a, b) {
        if (state.sort === 'implied') return b.r.implied_value_usd - a.r.implied_value_usd;
        if (state.sort === 'launch') return b.r.launch_value_usd - a.r.launch_value_usd;
        if (state.sort === 'odds') return b.r.odds - a.r.odds;
        if (state.sort === 'tvl') return b.r.tvl_usd - a.r.tvl_usd;
        if (state.sort === 'nph') return b.e.nph - a.e.nph;
        return a.r.rank - b.r.rank;
      });
  }
  function renderBoard() {
    var rows = visible();
    $('#count').textContent = 'Showing ' + rows.length + ' of ' + D.rows.length + ' ranked protocols · verdicts priced at a ' +
      usdFull(state.ticket) + ' ticket, ' + pct(state.share, 1) + ' of the drop, T-bills at ' + pct(state.tbill) + '. Click a row for its figures, its nearest priced peers and its farm plan.';
    $('#empty').hidden = rows.length > 0;
    $('#board').innerHTML = '<tr><th class="num">#</th><th>Protocol</th><th class="num">TVL</th><th class="num">Launch odds</th><th class="num">If it launches</th><th class="num">Implied value</th><th>Verdict at this ticket</th><th class="num">Net / hour</th><th class="num">Rank range</th></tr>' +
      rows.map(function (x) {
        var r = x.r, e = x.e;
        var sub = r.category ? esc(r.category) : 'Uncategorised';
        if (r.change_7d !== null) sub += ' · 7d ' + (r.change_7d >= 0 ? '+' : '−') + Math.abs(r.change_7d).toFixed(1) + '%';
        if (r.age_days !== null) sub += ' · listed ' + (r.age_days / 365).toFixed(1) + 'y';
        return '<tr data-slug="' + esc(r.slug) + '"><td class="num">' + r.rank + '</td>' +
          '<td><span class="pname">' + esc(r.name) + '</span> <span class="tag ' + r.tag + '">' + tagName[r.tag] + '</span><br><span class="psub">' + sub + '</span></td>' +
          '<td class="num">' + usd(r.tvl_usd) + '</td>' +
          '<td class="num">' + pct(r.odds, 1) + '</td>' +
          '<td class="num">' + usd(r.launch_value_usd) + '</td>' +
          '<td class="num"><b>' + usd(r.implied_value_usd) + '</b><br><span class="range">' + usd(r.value_p25_usd) + ' – ' + usd(r.value_p75_usd) + '</span></td>' +
          '<td><span class="verdict ' + e.verdict + '">' + vName[e.verdict] + '</span> <span class="vnet">' + signed(e.net) + '</span></td>' +
          '<td class="num">' + (e.nph < 0 ? '−$' : '$') + Math.abs(e.nph).toFixed(2) + '</td>' +
          '<td class="num">' + r.rank_lo + '–' + r.rank_hi + '</td></tr>';
      }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('#board tr[data-slug]'), function (tr) {
      tr.addEventListener('click', function () { showDetail(tr.getAttribute('data-slug')); });
    });
  }

  // ------------------------------------------------------------ detail
  function nearestPeers(r) {
    var lt = Math.log(r.tvl_usd);
    return D.peers.slice().sort(function (a, b) {
      var sa = a.category === r.category ? 0 : 1, sb = b.category === r.category ? 0 : 1;
      if (sa !== sb) return sa - sb;
      return Math.abs(Math.log(a.tvl_usd) - lt) - Math.abs(Math.log(b.tvl_usd) - lt);
    }).slice(0, 5);
  }
  function splitStep(s) {
    var m = /^(.*) Cost: (.*?) Time: (about .*)$/.exec(s);
    return m ? { body: m[1], cost: m[2], time: m[3] } : { body: s, cost: '', time: '' };
  }
  function showDetail(slug) {
    var r = null;
    D.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    var e = econ(r);
    var pays = threshold(r, false), clears = threshold(r, true);
    var wf = [
      ['Total value locked (snapshot)', usdFull(r.tvl_usd)],
      ['Launch value — the value fit\u2019s price if a token launches', usdFull(r.launch_value_usd)],
      ['Launch odds — the odds fit\u2019s probability a token comes', pct(r.odds, 1)],
      ['Implied value — launch value × odds', usdFull(r.implied_value_usd)],
      ['Value range — the fit\u2019s P25 to P75 on held-out peers', usdFull(r.value_p25_usd) + ' – ' + usdFull(r.value_p75_usd)],
      ['Rank range — across 150 bootstrap refits of both fits', '#' + r.rank_lo + ' – #' + r.rank_hi + ' (board rank #' + r.rank + ')'],
      ['Your slice — ' + pct(state.share, 1) + ' of the drop on a ' + usdFull(state.ticket) + ' ticket in a ' + usdFull(r.tvl_usd) + ' pool', signed(e.slice)],
      ['Farm fees — the plan below, at this chain\u2019s gas', signed(-e.fees)],
      ['T-bill interest forgone — ' + pct(state.tbill) + ' on the ticket for ' + r.hold_days + ' days', signed(-e.tbill)],
      ['Net of farming it', signed(e.net)],
      ['Hands-on time in the plan', e.hours.toFixed(1) + ' hours'],
      ['Net per hour', (e.nph < 0 ? '−$' : '$') + Math.abs(e.nph).toFixed(2)]
    ];
    var peers = nearestPeers(r).map(function (p) {
      return '<tr><td>' + esc(p.name) + (p.category === r.category ? ' <span class="tag derived">same category</span>' : '') + '</td><td class="num">' + usd(p.tvl_usd) + '</td><td class="num">' + usd(p.pred_usd) + '</td><td class="num">' + usd(p.mcap_usd) + '</td><td class="num">×' + (p.mcap_usd / p.pred_usd).toFixed(2) + '</td></tr>';
    }).join('');
    var tickets = [1000, 5000, 25000], shares = [0.035, 0.07, 0.14];
    var matrix = '<tr><th>Net of fees and T-bills</th>' + shares.map(function (s) { return '<th class="num">' + pct(s, 1) + ' of the drop</th>'; }).join('') + '</tr>' +
      tickets.map(function (t) {
        return '<tr><td>' + usdFull(t) + ' ticket</td>' + shares.map(function (s) {
          var n = econ(r, t, s).net;
          return '<td class="num">' + signed(n) + '</td>';
        }).join('') + '</tr>';
      }).join('');
    $('#detail').innerHTML =
      '<h2>' + esc(r.name) + ' <span class="tag ' + r.tag + '">' + tagName[r.tag] + '</span></h2>' +
      '<p class="note">' + (r.category ? esc(r.category) : 'Uncategorised') + ' · ' + (r.chains.length ? esc(r.chains.join(', ')) : 'no chain listed') +
      ' · listed ' + (r.listed_at || 'date not in the snapshot') + (r.age_days !== null ? ' (' + r.age_days + ' days)' : '') + ' · board rank #' + r.rank + ' of ' + D.rows.length + '</p>' +
      '<div class="banner ' + e.verdict + '"><b>' + vName[e.verdict] + '</b> at a ' + usdFull(state.ticket) + ' ticket — net ' + signed(e.net) + ', ' +
      (e.nph < 0 ? '−$' : '$') + Math.abs(e.nph).toFixed(2) + ' per hands-on hour. ' +
      (pays ? 'The position starts paying at a ' + usdFull(pays) + ' ticket' + (clears ? ' and clears $' + D.scenario.min_hourly_usd + ' an hour from ' + usdFull(clears) : ' but never reaches $' + D.scenario.min_hourly_usd + ' an hour at any ticket') + '.' : 'No ticket up to $100M makes this position pay.') + '</div>' +
      '<h3>The figure, step by step</h3><div class="tablewrap"><table class="wf">' +
      wf.map(function (row) { return '<tr><td>' + row[0] + '</td><td class="num">' + row[1] + '</td></tr>'; }).join('') + '</table></div>' +
      '<h3>Nearest priced peers — what the fit said against what the market says</h3><div class="tablewrap"><table>' +
      '<tr><th>Peer</th><th class="num">TVL</th><th class="num">The fit said</th><th class="num">Market says</th><th class="num">Actual ÷ fit</th></tr>' + peers + '</table></div>' +
      '<p class="note">The fit misses individual peers by a median of ' + miss(V.loo_miss) + ' leave-one-out — that scatter is exactly what this row\u2019s P25–P75 range is drawn from.</p>' +
      '<h3>The same position at other tickets and shares</h3><div class="tablewrap"><table>' + matrix + '</table></div>' +
      '<h3>The farm plan — ' + r.farm_steps.length + ' steps</h3><ol class="plan">' +
      r.farm_steps.map(function (s) { var p = splitStep(s); return '<li>' + esc(p.body) + (p.cost ? '<span class="stepmeta">Cost: ' + esc(p.cost) + ' · Time: ' + esc(p.time) + '</span>' : '') + '</li>'; }).join('') + '</ol>';
    $('#view-board').hidden = true;
    $('#view-live').hidden = true;
    $('#view-detail').hidden = false;
    window.scrollTo(0, 0);
  }

  // ------------------------------------------------------------ model card, live view, footer
  $('#model-card').innerHTML = '<h2>How the number is made</h2>' +
    '<p><b>Launch value.</b> ' + V.peers_n + ' of the snapshot\u2019s tokenised protocols have both a price and a TVL to learn from. ' +
    'On them, ln(market cap) is regressed on candidate terms; the surviving fit prices a launch at <b>' + usdFull(V.base_at_100m_usd) + ' for $100M of TVL</b>, ' +
    'scaling with TVL to the power ' + V.slope.toFixed(4) + ' — bigger protocols launch bigger, but at a thinner multiple per TVL dollar. ' +
    'Held out, it misses by a median of ' + miss(V.wf_miss) + ' walk-forward against ' + miss(V.flat_wf_miss) + ' for the flat peer multiple this model replaces.</p>' +
    '<p><b>Launch odds.</b> A second fit reads the launch record itself: of ' + O.population_n + ' protocols listed at least a year, ' + O.launched_n + ' (' + pct(O.global_rate, 1) + ') have tokens. ' +
    'A logistic fit on years listed and the category\u2019s own launch share scores Brier ' + O.wf_brier.toFixed(3) + ' walk-forward against ' + O.base_wf_brier.toFixed(3) + ' for guessing the base rate every time. ' +
    'The raw record by age is tabled above; the fit is that table, smoothed.</p>' +
    '<p><b>The verdict.</b> A rank alone does not say whether farming pays. At the standard scenario — a ' + usdFull(D.scenario.ticket_usd) + ' ticket earning ' + pct(D.scenario.share, 1) + ' of the drop, ' +
    'T-bills at ' + pct(D.scenario.tbill_apr) + ' — a row\u2019s slice of its implied value is charged the farm plan\u2019s own fees and the interest the ticket would have earned parked, over a hold of 30 to 75 days by listing age. ' +
    'Underwater is SKIP; paying but under $' + D.scenario.min_hourly_usd + ' per hands-on hour is THIN; above it is FARM. The ticket, share and rate controls re-price every verdict on this page live.</p>' +
    '<p><b>What to distrust.</b> The value fit learns from protocols that did launch, so it prices the winners\u2019 distribution; the odds fit is what keeps that honest, and the two multiply. ' +
    'Ranges are wide because launches are: the P25–P75 band is the fit\u2019s own held-out scatter, not decoration. Nothing here is a price prediction for any single protocol, and none of it is advice.</p>';
  $('#live').innerHTML = '<tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Cap / TVL</th><th class="num">7d</th></tr>' +
    D.live.map(function (p) {
      return '<tr><td>' + esc(p.name) + '</td><td>' + esc(p.category || '—') + '</td><td class="num">' + usd(p.tvl_usd) + '</td><td class="num">' + usd(p.mcap_usd) + '</td><td class="num">' + p.mcap_tvl.toFixed(2) + '</td><td class="num">' + (p.change_7d === null ? '—' : (p.change_7d >= 0 ? '+' : '−') + Math.abs(p.change_7d).toFixed(1) + '%') + '</td></tr>';
    }).join('');
  $('#foot').textContent = 'Built from the sealed snapshot alone: no live prices, no protocol name special-cased, no figure typed in. ' +
    'Terms a held-out test rejected are published as rejected. Model ' + D.model_version + ' · seal ' + D.seal + '.';

  // ------------------------------------------------------------ wiring
  function show(view) {
    $('#view-board').hidden = view !== 'board';
    $('#view-live').hidden = view !== 'live';
    $('#view-detail').hidden = true;
    $('#nav-board').className = view === 'board' ? 'on' : '';
    $('#nav-live').className = view === 'live' ? 'on' : '';
  }
  $('#nav-board').addEventListener('click', function () { show('board'); });
  $('#nav-live').addEventListener('click', function () { show('live'); });
  $('#back').addEventListener('click', function () { show('board'); });
  $('#q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
  $('#cat').addEventListener('change', function (e) { state.cat = e.target.value; renderBoard(); });
  $('#tag').addEventListener('change', function (e) { state.tag = e.target.value; renderBoard(); });
  $('#sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });
  $('#ticket').addEventListener('change', function (e) { state.ticket = Number(e.target.value); renderBoard(); });
  $('#share').addEventListener('change', function (e) { state.share = Number(e.target.value); renderBoard(); });
  $('#tbill').addEventListener('change', function (e) { state.tbill = Number(e.target.value); renderBoard(); });
  Array.prototype.forEach.call(document.querySelectorAll('#verdict-chips button'), function (b) {
    b.addEventListener('click', function () {
      state.verdict = b.getAttribute('data-v');
      Array.prototype.forEach.call(document.querySelectorAll('#verdict-chips button'), function (x) { x.className = x === b ? 'on' : ''; });
      renderBoard();
    });
  });
  $('#export').addEventListener('click', function () {
    var lines = ['rank,slug,name,category,tvl_usd,launch_odds,launch_value_usd,implied_value_usd,value_p25_usd,value_p75_usd,verdict,net_usd,net_per_hour,rank_lo,rank_hi'];
    visible().forEach(function (x) {
      var r = x.r;
      lines.push([r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', '"' + (r.category || '') + '"', r.tvl_usd, r.odds, r.launch_value_usd, r.implied_value_usd, r.value_p25_usd, r.value_p75_usd, x.e.verdict, Math.round(x.e.net), x.e.nph.toFixed(2), r.rank_lo, r.rank_hi].join(','));
    });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/csv' }));
    a.download = 'token-radar-board.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  });
  renderBoard();
})();
