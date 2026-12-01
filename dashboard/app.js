// Token Launch Radar's page: board, evidence and detail views from window.RADAR,
// re-priced in the browser from the published fit; the integrity strip checks it.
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
  var med = function (xs) {
    if (!xs.length) return 0;
    var s = xs.slice().sort(function (a, b) { return a - b; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  var trunc = function (s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  var growthTerm = function (c) { return Math.max(-50, Math.min(100, c === null || c === undefined ? 0 : c)) / 100; };

  // -- the model, in the browser --
  // One re-priceable fit spec: a line (with its bend) plus category offsets.
  function specValue(spec, tvl, category) {
    var x = Math.log(tvl) - Math.log(1e8);
    var z = spec.intercept + spec.slope * x;
    if (spec.curve_coef !== null && spec.curve_coef !== undefined) z += spec.curve_coef * x * x;
    z += category ? (spec.cat_offsets[category] || 0) : 0;
    return Math.exp(z);
  }
  function launchValue(r) {
    var v = D.fit.value;
    if (v.intercept === null) return r.tvl_usd * v.flat_ratio;
    if (v.ensemble) {
      var ps = v.ensemble.members.map(function (m) { return specValue(m, r.tvl_usd, r.category); });
      if (v.ensemble.combine === 'geomean') return Math.exp(ps.reduce(function (s, x) { return s + Math.log(x); }, 0) / ps.length);
      var sorted = ps.slice().sort(function (a, b) { return a - b; });
      var mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
    var z = v.intercept + v.slope * (Math.log(r.tvl_usd) - Math.log(1e8));
    if (v.curve_coef !== null && v.curve_coef !== undefined) { var lx = Math.log(r.tvl_usd) - Math.log(1e8); z += v.curve_coef * lx * lx; }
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
    if (o.catage_coef !== null) {
      var cma = (r.category && o.cat_median_age && o.cat_median_age[r.category] !== undefined) ? o.cat_median_age[r.category] : o.median_age_days / 365.25;
      z += o.catage_coef * Math.log(cma);
    }
    z = Math.max(-30, Math.min(30, z));
    return 1 / (1 + Math.exp(-z));
  }
  function fnv(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  // Gas table: the same table lib/model.ts prices the board with.
  function gasOf(r) {
    var chain = r.chains.length ? r.chains[0] : '';
    if (chain === 'Ethereum') return 6;
    if (chain === 'Solana') return 0.05;
    if (chain === 'Gnosis') return 0.1;
    if (['Base', 'Arbitrum One', 'Optimism', 'Polygon', 'zkSync Era', 'Linea', 'Scroll', 'Mantle', 'Blast', 'Mode', 'Taiko', 'Sonic', 'Fantom'].indexOf(chain) >= 0) return 0.2;
    if (chain === 'BSC' || chain === 'Binance') return 0.3;
    if (chain === 'Avalanche') return 0.5;
    return 1;
  }
  var round2 = function (x) { return Math.round(x * 100) / 100; };
  function planHours(r) { return r.econ.hours; }

  var state = { ticket: D.scenario.ticket_usd, share: D.scenario.share, tbill: D.scenario.tbill_apr, verdict: 'all', q: '', cat: 'all', tag: 'all', sort: 'rank' };
  function econ(r, ticket, share, tbill) {
    var t = ticket === undefined ? state.ticket : ticket;
    var sh = share === undefined ? state.share : share;
    var tb = tbill === undefined ? state.tbill : tbill;
    var slice = r.implied_value_usd * sh * (t / (r.tvl_usd + t));
    var weeks = Math.max(1, Math.ceil(r.hold_days / 7));
    var fees = round2((4 + 0.5 * weeks) * gasOf(r) + 1);
    var tbc = round2(t * tb * (r.hold_days / 365));
    var net = round2(slice - fees - tbc);
    var hours = planHours(r);
    var nph = hours > 0 ? round2(net / hours) : 0;
    return { slice: slice, fees: fees, tbill: tbc, net: net, hours: hours, nph: nph, verdict: net < 0 ? 'skip' : nph >= D.scenario.min_hourly_usd ? 'farm' : 'thin' };
  }
  function netAt(r, t) { return econ(r, t).net; }
  function threshold(r, hourly) {
    var target = function (t) { var e = econ(r, t); return hourly ? e.nph - D.scenario.min_hourly_usd : e.net; };
    var lo = Math.log(100), hi = Math.log(1e8), gr = (Math.sqrt(5) - 1) / 2;
    var c = hi - gr * (hi - lo), d = lo + gr * (hi - lo);
    for (var i = 0; i < 60; i++) {
      if (target(Math.exp(c)) < target(Math.exp(d))) { lo = c; c = d; d = lo + gr * (hi - lo); }
      else { hi = d; d = c; c = hi - gr * (hi - lo); }
    }
    var peak = Math.exp((lo + hi) / 2);
    if (target(peak) < 0) return null;
    var a = 100, b = peak;
    if (target(a) >= 0) return 100;
    for (var j = 0; j < 50; j++) { var m = (a + b) / 2; if (target(m) >= 0) b = m; else a = m; }
    return Math.ceil(b / 10) * 10;
  }

  // -- header --
  var C = D.counts, V = D.fit.value, O = D.fit.odds, H = D.evidence.honesty;
  $('#sub').textContent = 'Snapshot ' + D.as_of + ' · ' + D.source + ' · ' + C.protocols + ' protocols scanned, ' +
    C.pre_token + ' with no token yet, ' + C.ranked + ' ranked. The house watchlist holds ' + C.watchlist +
    ' protocols; this board covers all ' + C.watchlist + ' and adds ' + (C.ranked - C.watchlist) +
    ' more the snapshot supports. Model ' + D.model_version + '.';
  $('#formula').innerHTML =
    '<code>impliedValue(p) = launchValue(p) × launchOdds(p)</code>' +
    '<span>launch value: a regression on the ' + V.peers_n + ' priced peers puts a $100M-TVL launch at <b>' + usd(V.base_at_100m_usd) +
    '</b>, scaling as TVL<sup>' + V.slope.toFixed(4) + '</sup> · launch odds: a logistic fit on ' + O.population_n +
    ' protocols listed a year or more, of which ' + pct(O.global_rate) + ' have launched</span>' +
    '<span class="seal">board seal <code>' + D.seal + '</code> · every figure below is recomputed</span>';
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
    // Peers re-derive from the same line, when kept terms are ones peers can feed.
    var peerMatched = null;
    if (V.intercept === null || (V.growth_coef === null && V.age_coef === null && V.chains_coef === null)) {
      peerMatched = 0;
      for (i = 0; i < D.peers.length; i++) {
        var pp = D.peers[i];
        var pred = V.intercept === null ? pp.tvl_usd * V.flat_ratio
          : launchValue({ tvl_usd: pp.tvl_usd, category: pp.category, change_7d: null, age_days: null, chains: [] });
        if (Math.abs(pred - pp.pred_usd) <= Math.max(2, pp.pred_usd * 0.001)) peerMatched++;
      }
    }
    // Calibration bins re-check: counts sum to the population and launch total.
    var cal = D.evidence.odds_calibration, calOk = true, calN = 0;
    if (cal) {
      var calLaunched = 0;
      for (i = 0; i < cal.length; i++) {
        calN += cal[i].n;
        calLaunched += cal[i].launched;
        if (Math.abs(cal[i].observed - Math.round(cal[i].launched / cal[i].n * 1e4) / 1e4) > 1e-12) calOk = false;
      }
      if (calN !== O.population_n || calLaunched !== O.launched_n) calOk = false;
    }
    var ok = matched === D.rows.length && seal === D.seal && mono && watch === C.watchlist && ledgerSum === C.protocols &&
      (peerMatched === null || peerMatched === D.peers.length) && calOk;
    var el = $('#integrity');
    el.className = 'integrity ' + (ok ? 'ok' : 'bad');
    el.textContent = ok
      ? 'Integrity ✓ — this page recomputed all ' + D.rows.length + ' implied values from the published fit, every one within $1; seal, rank order, all ' + C.watchlist + ' watchlist rows and the ' + ledgerSum + '-protocol ledger re-check' +
        (peerMatched === null ? '' : '; the ' + D.peers.length + ' priced peers\u2019 fitted values re-derive from the same line') +
        (cal ? '; the odds calibration bins re-check (' + cal.length + ' bins, ' + calN + ' protocols).' : '.')
      : 'Integrity ✗ — recomputation matched ' + matched + ' of ' + D.rows.length + ' rows; seal ' + (seal === D.seal ? 'ok' : 'MISMATCH') + '; rank order ' + (mono ? 'ok' : 'BROKEN') + '; watchlist rows ' + watch + '; ledger ' + ledgerSum +
        (peerMatched === null ? '' : '; peer fits ' + peerMatched + ' of ' + D.peers.length) + (calOk ? '' : '; calibration bins MISMATCH') + '. Do not trust this page.';
  })();
  $('#kpis').innerHTML = [
    ['Value fit, held out', 'miss ' + miss(V.wf_miss), 'walk-forward on ' + V.wf_n + ' newer peers; leave-one-out ' + miss(V.loo_miss) + '. Flat multiple: ' + miss(V.flat_wf_miss) + ' / ' + miss(V.flat_loo_miss) + '.'],
    ['Launch odds, held out', 'Brier ' + O.wf_brier.toFixed(3), 'walk-forward, against ' + O.base_wf_brier.toFixed(3) + ' for the base rate; ten-fold ' + O.cv_brier.toFixed(3) + ' against ' + O.base_cv_brier.toFixed(3) + '; ' + pct(O.wf_acc) + ' of held-out calls right.'],
    ['Printed ranges, tested', pct(H.cover50, 0) + ' inside P25–P75', 'on ' + H.n + ' newer walk-forward peers; P10–P90 held ' + pct(H.cover80, 0) + ' against its 80% claim.'],
    ['How the fits were chosen', 'value: 1 of ' + D.evidence.value_probes.length + ' · odds: ' + O.terms.length + ' of ' + (D.evidence.odds_ladder.length - 1), 'value: the size line plus the search\u2019s balanced winner — ' + V.pick.label + ' (walk-forward ' + miss(V.pick.wf_miss) + ', leave-one-out ' + miss(V.pick.loo_miss) + ', stability ' + pct(V.pick.stability, 0) + '). Odds kept ' + O.terms.join(', ') + ' on combined held-out Brier. The rest is tabled below.'],
    ['Worth farming at ' + usdFull(D.scenario.ticket_usd), C.farm + ' of ' + C.ranked, 'after fees and forgone T-bill interest, at ' + pct(D.scenario.share, 1) + ' of the drop: ' + C.farm + ' farm, ' + C.thin + ' thin, ' + C.skip + ' skip. Change the ticket and every verdict re-prices.']
  ].map(function (k) { return '<div class="kpi"><p class="kpi-k">' + k[0] + '</p><p class="kpi-v">' + k[1] + '</p><p class="kpi-n">' + k[2] + '</p></div>'; }).join('');

  // -- ledger --
  var LANES = { 'ranked-watchlist': '#e8a33d', 'ranked-floor': '#c47f27', 'ranked-early': '#8a5a1d', priced: '#4f9da6', unpriced: '#5b7a8c', cex: '#7a4a56', versioned: '#5d5470', wrapped: '#546e5a', bridge: '#6e6250', staked: '#4a5d78', exchange: '#75543a', unranked: '#3c4450' };
  $('#ledgerbar').innerHTML = D.ledger.map(function (l) {
    return '<span style="width:' + (l.count / C.protocols * 100).toFixed(2) + '%;background:' + (LANES[l.key] || '#555') + '" title="' + esc(l.label) + ': ' + l.count + '"></span>';
  }).join('');
  $('#ledgerlegend').innerHTML = D.ledger.map(function (l) {
    return '<span class="lane"><i style="background:' + (LANES[l.key] || '#555') + '"></i>' + esc(l.label) + ' — <b>' + l.count + '</b></span>';
  }).join(' ');

  // -- evidence --
  $('#evidence-note').textContent = 'How each fit was chosen, in the open — the rules differ by fit, deliberately. ' +
    'The ladders run in a fixed order against everything kept so far, so each row is the price of adding that one term. ' +
    'The value ladder runs the strict gate: a term joins only if it improves both held-out tests and keeps its sign in at least 90% of 100 bootstrap refits — and it keeps only the size line. ' +
    'The odds ladder is out-of-sample first: a term joins when it lowers the sum of its two held-out Brier scores (ten-fold cross-validation plus walk-forward); sign stability is printed per row and vetoes nothing. ' +
    'The value fit\u2019s category effect comes from neither ladder: the search below — every category construction tried, scored the same three ways — picks it on the lowest combined miss, leave-one-out and walk-forward each measured against the size-only line and averaged. One hard veto sits on top: a variant whose production fit prices any board candidate\u2019s launch above ten times the size line\u2019s largest launch is vetoed, however good its scores look. Its leave-one-out cost and stability are printed beside the winner, not hidden. ' +
    'Two of the ' + (D.evidence.value_ladder.length - 1 + D.evidence.odds_ladder.length - 1) + ' ladder candidates are controls — a slug\u2019s length for value, a name\u2019s length for odds — planted to prove the tests can say no. ' +
    'The odds population is protocols listed at least 365 days before the snapshot: each has had a full year in which a launch could have happened.';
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
  // The category-effect search: every variant scored three ways, one adopted on the lowest
  // combined miss among the variants the sanity veto spares; vetoed rows stay tabled.
  (function valueProbes() {
    var el = $('#value-probes');
    if (!el || !D.evidence.value_probes) return;
    el.innerHTML = '<tr><th>Variant tried</th><th>Leave-one-out</th><th>Walk-forward</th><th>Sign stability</th><th>Verdict</th></tr>' +
      D.evidence.value_probes.map(function (s) {
        return '<tr><td>' + esc(s.label) + '</td><td class="num">' + miss(s.loo_miss) + '</td><td class="num">' + miss(s.wf_miss) + '</td><td class="num">' + pct(s.stability, 0) + '</td><td>' + (s.kept ? '<span class="kept">adopted</span>' : (s.vetoed ? '<span class="cut">vetoed — top launch absurd</span>' : '<span class="cut">not adopted</span>')) + '</td></tr>';
      }).join('');
    var adopted = null;
    D.evidence.value_probes.forEach(function (s) { if (s.kept) adopted = s; });
    if (!adopted) return;
    var vetoedCount = 0;
    D.evidence.value_probes.forEach(function (s) { if (s.vetoed) vetoedCount++; });
    $('#value-probes-note').textContent = 'Every way of adding a category term that was tried — ' + D.evidence.value_probes.length + ' variants, including ensembles combining member fits by geometric mean or median (the ratio member\u2019s shrinkage is picked inside each training set by its own walk-forward) — each scored the same three ways. ' +
      'The rule: lowest combined miss wins — leave-one-out and walk-forward each against the size line alone, averaged; ties within 1% go to the simpler structure. The winner is ' + adopted.label + ', at ' + miss(adopted.wf_miss) + ' walk-forward and ' + miss(adopted.loo_miss) + ' leave-one-out against ' + miss(V.pick.size_wf_miss) + ' / ' + miss(V.pick.size_loo_miss) + ' for the size line alone. ' +
      vetoedCount + ' variants are vetoed, not merely beaten: each prices some board candidate\u2019s launch above ten times the size line\u2019s largest launch. ' +
      'The trade is printed: the winner\u2019s leave-one-out is ' + miss(adopted.loo_miss) + ' against ' + miss(V.pick.size_loo_miss) + ' for size alone — ' + (adopted.loo_miss <= V.pick.size_loo_miss ? 'better this round, not worse' : 'worse: the categories hold a median of two priced peers each') + ' — and its offsets hold their sign in ' + pct(adopted.stability, 0) + ' of refits, under the ladder\u2019s 90% bar.';
  })();
  // Calibration chart: predicted vs observed, five out-of-fold bins.
  (function oddsCalibration() {
    var el = $('#odds-calibration');
    if (!el || !D.evidence.odds_calibration) return;
    var bins = D.evidence.odds_calibration;
    var W = 760, H = 300, mL = 52, mR = 16, mT = 14, mB = 40;
    var pw = W - mL - mR, ph = H - mT - mB;
    var X = function (v) { return (mL + v * pw).toFixed(1); };
    var Y = function (v) { return (mT + (1 - v) * ph).toFixed(1); };
    var s = '<svg class="calchart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Calibration chart: predicted launch probability against the launch rate observed">';
    var g;
    for (g = 0; g <= 5; g++) {
      var v = g / 5;
      s += '<line x1="' + mL + '" y1="' + Y(v) + '" x2="' + (W - mR) + '" y2="' + Y(v) + '" stroke="#141d29"/>' +
        '<text x="' + (mL - 6) + '" y="' + (parseFloat(Y(v)) + 3.5).toFixed(1) + '" fill="#5f7082" font-size="10" text-anchor="end">' + pct(v, 0) + '</text>' +
        '<text x="' + X(v) + '" y="' + (H - mB + 16) + '" fill="#5f7082" font-size="10" text-anchor="middle">' + pct(v, 0) + '</text>';
    }
    s += '<line x1="' + X(0) + '" y1="' + Y(0) + '" x2="' + X(1) + '" y2="' + Y(1) + '" stroke="#3a4a5c" stroke-dasharray="4 3"/>';
    bins.forEach(function (b) {
      s += '<circle cx="' + X(b.predicted) + '" cy="' + Y(b.observed) + '" r="5" fill="#e8a33d" stroke="#141d29" stroke-width="1"><title>Bin ' + b.bin + ': predicted ' + pct(b.predicted, 1) + ', observed ' + pct(b.observed, 1) + ', n=' + b.n + '</title></circle>' +
        '<text x="' + X(b.predicted) + '" y="' + (parseFloat(Y(b.observed)) - 9).toFixed(1) + '" fill="#93a1b0" font-size="10" text-anchor="middle">n=' + b.n + '</text>';
    });
    s += '<text x="' + (W - mR) + '" y="' + (H - 6) + '" fill="#5f7082" font-size="10" text-anchor="end">predicted →</text></svg>';
    el.innerHTML = s;
    var ece = 0;
    bins.forEach(function (b) { ece += (b.n / O.population_n) * Math.abs(b.observed - b.predicted); });
    $('#odds-calibration-note').textContent = 'Each dot is one fifth of the ' + O.population_n + ' dated protocols, binned by the probability a fit trained without them gave: the dashed line is perfect calibration. ' +
      'The fit is close in the middle and the top — the highest bin says ' + pct(bins[4].predicted, 0) + ', the record says ' + pct(bins[4].observed, 0) + ' — and it under-calls the bottom bin, ' + pct(bins[0].predicted, 0) + ' predicted against ' + pct(bins[0].observed, 0) + ' observed. ' +
      'Mean absolute gap across bins: ' + pct(ece, 1) + '. The integrity strip checks the bins\u2019 arithmetic.';
  })();
  (function oddsCoefs() {
    var rows = [['Intercept', O.intercept, O.se_intercept]];
    [['Years listed, ln', O.years_coef, O.se_years], ['Category launch share', O.catshare_coef, O.se_catshare],
     ['Size — ln TVL', O.size_coef, O.se_size], ['Seven-day TVL growth', O.growth_coef, O.se_growth],
     ['Chain count, ln', O.chains_coef, O.se_chains], ['Category median age, ln', O.catage_coef, O.se_catage]].forEach(function (t) { if (t[1] !== null) rows.push(t); });
    $('#odds-coefs').innerHTML = '<tr><th>Odds term</th><th class="num">Coefficient</th><th class="num">Std. error</th><th class="num">z</th></tr>' +
      rows.map(function (t) {
        return '<tr><td>' + t[0] + '</td><td class="num">' + t[1].toFixed(3) + '</td><td class="num">' + t[2].toFixed(3) + '</td><td class="num">' + (t[1] / t[2]).toFixed(1) + '</td></tr>';
      }).join('');
  })();

  // The value fit, drawn: every priced peer in log-log space, the fitted size curve
  // and the P25–P75 band of its leave-one-out residuals.
  (function fitScatter() {
    var el = $('#fit-scatter');
    if (!el || !D.peers.length) return;
    var W = 760, H = 300, mL = 58, mR = 12, mT = 12, mB = 36;
    var pw = W - mL - mR, ph = H - mT - mB;
    var xs = D.peers.map(function (p) { return Math.log10(Math.max(1, p.tvl_usd)); });
    var ys = D.peers.map(function (p) { return Math.log10(Math.max(1, p.mcap_usd)); });
    var x0 = Math.floor(Math.min.apply(null, xs)), x1 = Math.ceil(Math.max.apply(null, xs));
    var y0 = Math.floor(Math.min.apply(null, ys)), y1 = Math.ceil(Math.max.apply(null, ys));
    if (x1 - x0 < 2) x1 = x0 + 2;
    if (y1 - y0 < 2) y1 = y0 + 2;
    var X = function (v) { return (mL + (v - x0) / (x1 - x0) * pw).toFixed(1); };
    var Y = function (v) { return (mT + (y1 - v) / (y1 - y0) * ph).toFixed(1); };
    var lineAt = function (lx) { // the fit's log10 market cap at log10 TVL lx, before any category multiple
      if (V.intercept === null) return lx + Math.log10(V.flat_ratio);
      return Math.log10(Math.max(1, launchValue({ tvl_usd: Math.pow(10, lx), category: null, change_7d: null, age_days: null, chains: [] })));
    };
    var q25 = V.resid_q25 / Math.LN10, q75 = V.resid_q75 / Math.LN10;
    var s = '<svg class="fitscatter" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Scatter of the priced peers: market cap against TVL, with the fitted size curve and its P25 to P75 band">';
    var g;
    for (g = x0; g <= x1; g++) s += '<line x1="' + X(g) + '" y1="' + mT + '" x2="' + X(g) + '" y2="' + (H - mB) + '" stroke="#141d29"/><text x="' + X(g) + '" y="' + (H - mB + 16) + '" fill="#5f7082" font-size="10" text-anchor="middle">' + usd(Math.pow(10, g)) + '</text>';
    for (g = y0; g <= y1; g++) s += '<line x1="' + mL + '" y1="' + Y(g) + '" x2="' + (W - mR) + '" y2="' + Y(g) + '" stroke="#141d29"/><text x="' + (mL - 6) + '" y="' + (parseFloat(Y(g)) + 3.5).toFixed(1) + '" fill="#5f7082" font-size="10" text-anchor="end">' + usd(Math.pow(10, g)) + '</text>';
    s += '<path d="M' + X(x0) + ' ' + Y(lineAt(x0) + q75) + ' L' + X(x1) + ' ' + Y(lineAt(x1) + q75) + ' L' + X(x1) + ' ' + Y(lineAt(x1) + q25) + ' L' + X(x0) + ' ' + Y(lineAt(x0) + q25) + ' Z" fill="#e8a33d" opacity="0.08"/>';
    s += '<line x1="' + X(x0) + '" y1="' + Y(lineAt(x0)) + '" x2="' + X(x1) + '" y2="' + Y(lineAt(x1)) + '" stroke="#e8a33d" stroke-width="1.6"/>';
    var inside = 0;
    D.peers.forEach(function (p) {
      var resid = Math.log(p.mcap_usd / p.pred_usd);
      var inBand = resid >= V.resid_q25 && resid <= V.resid_q75;
      if (inBand) inside++;
      s += '<circle cx="' + X(Math.log10(Math.max(1, p.tvl_usd))) + '" cy="' + Y(Math.log10(Math.max(1, p.mcap_usd))) + '" r="3" fill="' + (inBand ? '#4f9da6' : '#8a5a1d') + '" opacity="0.8"><title>' + esc(p.name) + ' — TVL ' + usd(p.tvl_usd) + ', cap ' + usd(p.mcap_usd) + ', fit ' + usd(p.pred_usd) + '</title></circle>';
    });
    s += '<text x="' + (W - mR) + '" y="' + (H - 4) + '" fill="#5f7082" font-size="10" text-anchor="end">TVL →</text></svg>';
    el.innerHTML = s;
    $('#fit-scatter-note').textContent = 'Each dot is one of the ' + D.peers.length + ' priced peers the value fit learns from (teal inside the band, brown outside); ' +
      'the amber line is the fitted size curve before any category multiple, and the shaded band is the P25–P75 band of its leave-one-out residuals — the band every board row prints as its range. ' +
      inside + ' of ' + D.peers.length + ' peers land inside it; its held-out coverage is tested in the cards at the top.';
  })();

  // -- the board --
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
      usdFull(state.ticket) + ' ticket, ' + pct(state.share, 1) + ' of the drop, T-bills at ' + pct(state.tbill) + '. Click a row for its figures, nearest priced peers and farm plan.';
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

  // -- detail --
  function nearestPeers(r) {
    var lt = Math.log(r.tvl_usd);
    return D.peers.slice().sort(function (a, b) {
      var sa = a.category === r.category ? 0 : 1, sb = b.category === r.category ? 0 : 1;
      if (sa !== sb) return sa - sb;
      return Math.abs(Math.log(a.tvl_usd) - lt) - Math.abs(Math.log(b.tvl_usd) - lt);
    }).slice(0, 8);
  }
  // The figure's build as a log-space chart, from the published parameters.
  function waterfall(r) {
    var v = D.fit.value;
    var L = function (x) { return Math.log10(Math.max(1, x)); };
    var bars = []; // {label, detail, from|null, to, kind, val, mult} — log10 dollars
    var cap = [];
    var cum;
    if (v.intercept === null) {
      cum = L(r.tvl_usd * v.flat_ratio);
      bars.push({ label: 'Flat multiple', detail: 'cap/TVL × TVL', from: null, to: cum, kind: 'total', val: r.tvl_usd * v.flat_ratio });
      cap.push('TVL × the flat cap/TVL multiple');
    } else {
      cum = v.intercept / Math.LN10;
      bars.push({ label: 'Base', detail: 'a $100M-TVL launch', from: null, to: cum, kind: 'total', val: Math.exp(v.intercept) });
      cap.push('<b>' + usd(Math.exp(v.intercept)) + '</b> base');
      var parts = [{ label: 'Size', detail: 'TVL ' + usd(r.tvl_usd), d: v.slope * (Math.log(r.tvl_usd) - Math.log(1e8)) }];
      if (v.curve_coef !== null && v.curve_coef !== undefined) { var cx = Math.log(r.tvl_usd) - Math.log(1e8); parts.push({ label: 'Curvature', detail: 'the line\u2019s bend', d: v.curve_coef * cx * cx }); }
      if (v.growth_coef !== null) parts.push({ label: '7d growth', detail: r.change_7d === null ? 'no 7d move' : (r.change_7d >= 0 ? '+' : '−') + Math.abs(r.change_7d).toFixed(1) + '% in 7d', d: v.growth_coef * growthTerm(r.change_7d) });
      if (v.age_coef !== null) parts.push({ label: 'Years listed', detail: r.age_days === null ? 'age not recorded' : (r.age_days / 365.25).toFixed(1) + ' years', d: v.age_coef * Math.log(1 + (r.age_days === null ? v.median_age_days : r.age_days) / 365.25) });
      if (v.chains_coef !== null) parts.push({ label: 'Chains', detail: r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains'), d: v.chains_coef * Math.log(Math.max(1, r.chains.length)) });
      parts.push({ label: 'Category', detail: r.category || 'uncategorised', d: r.category ? (v.cat_offsets[r.category] || 0) : 0 });
      parts.forEach(function (p) {
        var from = cum;
        cum += p.d / Math.LN10;
        var m = '×' + Math.exp(p.d).toFixed(2);
        bars.push({ label: p.label, detail: p.detail, from: from, to: cum, kind: p.d >= 0 ? 'up' : 'down', val: Math.exp(cum * Math.LN10), mult: m });
        cap.push(m + ' ' + p.label.toLowerCase());
      });
    }
    bars.push({ label: 'If it launches', detail: 'value fit\u2019s price', from: null, to: L(r.launch_value_usd), kind: 'total', val: r.launch_value_usd });
    bars.push({ label: 'Launch odds', detail: 'odds fit\u2019s call', from: L(r.launch_value_usd), to: L(r.implied_value_usd), kind: 'odds', val: r.implied_value_usd, mult: '×' + r.odds.toFixed(2) });
    bars.push({ label: 'Implied value', detail: 'board\u2019s number', from: null, to: L(r.implied_value_usd), kind: 'total', val: r.implied_value_usd });
    cap.push('= <b>' + usdFull(r.launch_value_usd) + '</b> if it launches; × ' + pct(r.odds, 1) + ' launch odds = <b>' + usdFull(r.implied_value_usd) + '</b> implied');
    var W = 760, H = 290, mL = 58, mR = 10, mT = 24, mB = 62;
    var pw = W - mL - mR, ph = H - mT - mB;
    var levels = [];
    bars.forEach(function (b) { levels.push(b.to); if (b.from !== null) levels.push(b.from); });
    var hi = Math.ceil(Math.max.apply(null, levels) + 0.35);
    var lo = Math.floor(Math.min.apply(null, levels) - 0.35);
    if (hi - lo < 2) lo = hi - 2;
    var Y = function (lv) { return mT + (hi - lv) / (hi - lo) * ph; };
    var slot = pw / bars.length, bw = Math.min(88, slot * 0.6);
    var X = function (i) { return mL + slot * i + (slot - bw) / 2; };
    var COL = { total: '#e8a33d', up: '#3fb96f', down: '#e5534b', odds: '#4f9da6' };
    var s = '<svg class="wfchart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="How this row\u2019s implied value is built">';
    for (var g = lo; g <= hi; g++) {
      s += '<line x1="' + mL + '" y1="' + Y(g).toFixed(1) + '" x2="' + (W - mR) + '" y2="' + Y(g).toFixed(1) + '" stroke="#18222e"/>' +
        '<text x="' + (mL - 6) + '" y="' + (Y(g) + 3.5).toFixed(1) + '" fill="#5f7082" font-size="10.5" text-anchor="end">' + usd(Math.pow(10, g)) + '</text>';
    }
    bars.forEach(function (b, i) {
      var top = b.from === null ? b.to : Math.max(b.from, b.to);
      var bot = b.from === null ? lo : Math.min(b.from, b.to);
      if (b.from !== null) {
        s += '<line x1="' + (X(i - 1) + bw).toFixed(1) + '" y1="' + Y(b.from).toFixed(1) + '" x2="' + X(i).toFixed(1) + '" y2="' + Y(b.from).toFixed(1) + '" stroke="#3a4a5c" stroke-dasharray="3 3"/>';
      }
      s += '<rect x="' + X(i).toFixed(1) + '" y="' + Y(top).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1.5, Y(bot) - Y(top)).toFixed(1) + '" fill="' + COL[b.kind] + '" rx="2"/>' +
        '<text x="' + (X(i) + bw / 2).toFixed(1) + '" y="' + (Y(b.to) - 6).toFixed(1) + '" fill="#e9eef4" font-size="11.5" font-weight="600" text-anchor="middle">' + usd(b.val) + '</text>' +
        '<text x="' + (X(i) + bw / 2).toFixed(1) + '" y="' + (H - 41) + '" fill="#93a1b0" font-size="11" text-anchor="middle">' + esc(trunc(b.label, 15)) + '</text>' +
        '<text x="' + (X(i) + bw / 2).toFixed(1) + '" y="' + (H - 26) + '" fill="#5f7082" font-size="10" text-anchor="middle">' + esc(trunc(b.detail, 19)) + '</text>' +
        (b.mult ? '<text x="' + (X(i) + bw / 2).toFixed(1) + '" y="' + (H - 11) + '" fill="' + COL[b.kind] + '" font-size="10.5" text-anchor="middle">' + b.mult + '</text>' : '');
    });
    s += '</svg><p class="wfcap">The build in one line: ' + cap.join(' ') + '. The axis is logarithmic.</p>';
    return s;
  }
  // The odds, taken apart: each kept term's contribution to this row's z.
  function oddsBuild(r) {
    var o = D.fit.odds;
    var age = r.age_days === null ? o.median_age_days : r.age_days;
    var rows = [['Intercept', '—', o.intercept, o.se_intercept, o.intercept]];
    if (o.years_coef !== null) {
      var f1 = Math.log(Math.max(1, age) / 365.25);
      rows.push(['Years listed, ln', f1.toFixed(2) + (r.age_days === null ? ' (median age)' : ''), o.years_coef, o.se_years, o.years_coef * f1]);
    }
    if (o.catshare_coef !== null) {
      var learned = r.category !== null && o.cat_share[r.category] !== undefined;
      var sh = learned ? o.cat_share[r.category] : o.global_rate;
      rows.push(['Category launch share', pct(sh, 1) + (learned ? '' : ' (global rate)'), o.catshare_coef, o.se_catshare, o.catshare_coef * sh]);
    }
    if (o.size_coef !== null) {
      var f3 = Math.log(Math.max(1, r.tvl_usd) / 1e8);
      rows.push(['Size — ln TVL', f3.toFixed(2), o.size_coef, o.se_size, o.size_coef * f3]);
    }
    if (o.growth_coef !== null) {
      var f4 = growthTerm(r.change_7d);
      rows.push(['Seven-day TVL growth', (f4 * 100).toFixed(0) + '%', o.growth_coef, o.se_growth, o.growth_coef * f4]);
    }
    if (o.chains_coef !== null) {
      var f5 = Math.log(Math.max(1, r.chains.length));
      rows.push(['Chain count, ln', f5.toFixed(2), o.chains_coef, o.se_chains, o.chains_coef * f5]);
    }
    if (o.catage_coef !== null) {
      var cma = (r.category && o.cat_median_age && o.cat_median_age[r.category] !== undefined) ? o.cat_median_age[r.category] : o.median_age_days / 365.25;
      var f6 = Math.log(cma);
      rows.push(['Category median age, ln', f6.toFixed(2) + ' — ' + cma.toFixed(1) + 'y median' + ((r.category && o.cat_median_age && o.cat_median_age[r.category] !== undefined) ? '' : ' (global)'), o.catage_coef, o.se_catage, o.catage_coef * f6]);
    }
    var z = 0;
    rows.forEach(function (x) { z += x[4]; });
    var body = rows.map(function (x) {
      return '<tr><td>' + x[0] + '</td><td class="num">' + x[1] + '</td><td class="num">' + x[2].toFixed(3) + ' ± ' + x[3].toFixed(3) + '</td><td class="num">' + (x[4] >= 0 ? '+' : '−') + Math.abs(x[4]).toFixed(3) + '</td></tr>';
    }).join('');
    return { body: body, z: z };
  }
  // The category's own record, from the same published data.
  function categoryBlock(r) {
    if (!r.category) {
      return '<p class="note">No category here, so both fits use their global figures: no category offset in the value fit, the global launch share in the odds fit.</p>';
    }
    var cp = D.peers.filter(function (p) { return p.category === r.category; });
    var ratios = cp.map(function (p) { return p.mcap_usd / p.pred_usd; });
    var capTvls = cp.map(function (p) { return p.mcap_usd / p.tvl_usd; });
    var catRows = D.rows.filter(function (x) { return x.category === r.category; });
    var pos = 0;
    catRows.forEach(function (x, i) { if (x.slug === r.slug) pos = i + 1; });
    var off = V.cat_offsets[r.category];
    var share = O.cat_share[r.category];
    var lines = [
      ['Priced peers in ' + esc(r.category), cp.length + ' of ' + D.peers.length + ' the value fit learned from'],
      ['Their median market cap ÷ TVL', cp.length ? '×' + med(capTvls).toFixed(2) : '— no priced peer in this category'],
      ['The value fit\u2019s record on them — median actual ÷ fit', cp.length ? '×' + med(ratios).toFixed(2) : '—'],
      ['Category offset inside the value fit', off === undefined ? 'none — the category prices on the global line' : '×' + Math.exp(off).toFixed(2) + ' on the size price'],
      ['Launch share the odds fit learned for it', share === undefined ? pct(O.global_rate, 1) + ' — the global rate' : pct(share, 1) + ', against ' + pct(O.global_rate, 1) + ' across all categories'],
      ['Ranked rows in this category', catRows.length + ' — this one stands #' + pos + ' of them, between ' + usd(catRows[0].implied_value_usd) + ' and ' + usd(catRows[catRows.length - 1].implied_value_usd) + ' implied']
    ];
    return '<div class="tablewrap"><table class="wf">' + lines.map(function (x) { return '<tr><td>' + x[0] + '</td><td class="num">' + x[1] + '</td></tr>'; }).join('') + '</table></div>';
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
      ['Value range — the fit\u2019s P25 to P75 on held-out peers', usdFull(r.value_p25_usd) + ' – ' + usdFull(r.value_p75_usd)],
      ['Rank range — across 150 bootstrap refits of both fits', '#' + r.rank_lo + ' – #' + r.rank_hi + ' (board rank #' + r.rank + ')'],
      ['Your slice — ' + pct(state.share, 1) + ' of the drop on a ' + usdFull(state.ticket) + ' ticket in a ' + usdFull(r.tvl_usd) + ' pool', signed(e.slice)],
      ['Farm fees — the plan below, at this chain\u2019s gas', signed(-e.fees)],
      ['T-bill interest forgone — ' + pct(state.tbill) + ' on the ticket for ' + r.hold_days + ' days', signed(-e.tbill)],
      ['Net of farming it', signed(e.net)],
      ['Hands-on time in the plan', e.hours.toFixed(1) + ' hours'],
      ['Net per hour', (e.nph < 0 ? '−$' : '$') + Math.abs(e.nph).toFixed(2)]
    ];
    var near = nearestPeers(r);
    var peers = near.map(function (p) {
      return '<tr><td>' + esc(p.name) + (p.category === r.category ? ' <span class="tag derived">same category</span>' : '') + '</td><td class="num">' + usd(p.tvl_usd) + '</td><td class="num">×' + (p.tvl_usd / r.tvl_usd).toFixed(1) + '</td><td class="num">' + usd(p.pred_usd) + '</td><td class="num">' + usd(p.mcap_usd) + '</td><td class="num">×' + (p.mcap_usd / p.pred_usd).toFixed(2) + '</td></tr>';
    }).join('');
    var nearMed = med(near.map(function (p) { return p.mcap_usd / p.pred_usd; }));
    var sameCat = D.peers.filter(function (p) { return p.category === r.category; });
    var ob = oddsBuild(r);
    var tickets = [1000, 5000, 25000], shares = [0.035, 0.07, 0.14];
    var matrix = '<tr><th>Net of fees and T-bills</th>' + shares.map(function (s) { return '<th class="num">' + pct(s, 1) + ' of the drop</th>'; }).join('') + '</tr>' +
      tickets.map(function (t) {
        return '<tr><td>' + usdFull(t) + ' ticket</td>' + shares.map(function (s) {
          var cell = econ(r, t, s);
          var cur = t === state.ticket && s === state.share;
          return '<td class="num' + (cur ? ' cur' : '') + '"><span class="verdict ' + cell.verdict + '">' + vName[cell.verdict] + '</span> ' + signed(cell.net) + '</td>';
        }).join('') + '</tr>';
      }).join('');
    $('#detail').innerHTML =
      '<h2>' + esc(r.name) + ' <span class="tag ' + r.tag + '">' + tagName[r.tag] + '</span></h2>' +
      '<p class="note">' + (r.category ? esc(r.category) : 'Uncategorised') + ' · ' + (r.chains.length ? esc(r.chains.join(', ')) : 'no chain listed') +
      ' · listed ' + (r.listed_at || 'date not in the snapshot') + (r.age_days !== null ? ' (' + r.age_days + ' days)' : '') + ' · board rank #' + r.rank + ' of ' + D.rows.length + '</p>' +
      '<div class="banner ' + e.verdict + '"><b>' + vName[e.verdict] + '</b> at a ' + usdFull(state.ticket) + ' ticket — net ' + signed(e.net) + ', ' +
      (e.nph < 0 ? '−$' : '$') + Math.abs(e.nph).toFixed(2) + ' per hands-on hour. ' +
      (pays ? 'The position starts paying at a ' + usdFull(pays) + ' ticket' + (clears ? ' and clears $' + D.scenario.min_hourly_usd + ' an hour from ' + usdFull(clears) : ' but never reaches $' + D.scenario.min_hourly_usd + ' an hour at any ticket') + '.' : 'No ticket up to $100M makes this position pay.') + '</div>' +
      '<h3>The figure, step by step</h3>' + waterfall(r) +
      '<div class="tablewrap"><table class="wf">' +
      wf.map(function (row) { return '<tr><td>' + row[0] + '</td><td class="num">' + row[1] + '</td></tr>'; }).join('') + '</table></div>' +
      '<h3>How these odds are built</h3><div class="tablewrap"><table>' +
      '<tr><th>Odds term</th><th class="num">This row</th><th class="num">Coefficient ± SE</th><th class="num">Adds to z</th></tr>' + ob.body + '</table></div>' +
      '<p class="note">The contributions sum to z = ' + ob.z.toFixed(2) + ', which the logistic curve turns into the ' + pct(launchOdds(r), 1) + ' above. ' +
      'The ± is each coefficient\u2019s standard error from the fit\u2019s own information matrix' +
      (O.catage_coef !== null ? ': years and the category share are pinned to several standard errors; the category-age term is weaker and kept on its held-out record — a direction, not a measurement. ' : ': the kept terms are pinned to several standard errors, so the odds rest on measured effects. ') +
      'The raw record behind them is tabled in the evidence on the board page.</p>' +
      '<h3>The category\u2019s own record</h3>' + categoryBlock(r) +
      '<h3>Nearest priced peers — what the fit said against what the market says</h3><div class="tablewrap"><table>' +
      '<tr><th>Peer</th><th class="num">TVL</th><th class="num">TVL ÷ this row</th><th class="num">The fit said</th><th class="num">Market says</th><th class="num">Actual ÷ fit</th></tr>' + peers + '</table></div>' +
      '<p class="note">Across these eight nearest peers the fit\u2019s median miss is ' + miss(nearMed) + (sameCat.length ? '; across the ' + sameCat.length + ' priced peers in this row\u2019s own category it is ' + miss(med(sameCat.map(function (p) { return p.mcap_usd / p.pred_usd; }))) : '') +
      '. Overall the fit misses peers by a median of ' + miss(V.loo_miss) + ' leave-one-out — that scatter draws this row\u2019s P25–P75 range.</p>' +
      '<h3>The same position at other tickets and shares</h3><div class="tablewrap"><table>' + matrix + '</table></div>' +
      '<p class="note">The outlined cell is the board\u2019s scenario; every other cell re-prices this row at that ticket and share.</p>' +
      '<h3>The farm plan — ' + r.farm_steps.length + ' steps</h3><ol class="plan">' +
      r.farm_steps.map(function (s) { var p = splitStep(s); return '<li>' + esc(p.body) + (p.cost ? '<span class="stepmeta">Cost: ' + esc(p.cost) + ' · Time: ' + esc(p.time) + '</span>' : '') + '</li>'; }).join('') + '</ol>';
    $('#view-board').hidden = true;
    $('#view-live').hidden = true;
    $('#view-detail').hidden = false;
    window.scrollTo(0, 0);
  }

  // -- model card --
  var zMinOdds = Math.min.apply(null, [[O.years_coef, O.se_years], [O.catshare_coef, O.se_catshare], [O.size_coef, O.se_size], [O.growth_coef, O.se_growth], [O.chains_coef, O.se_chains], [O.catage_coef, O.se_catage]]
    .filter(function (t) { return t[0] !== null; }).map(function (t) { return Math.abs(t[0] / t[1]); }));
  var oddsTermNames = { years: 'years listed', catshare: 'the category\u2019s own launch share', size: 'size', growth: 'seven-day TVL growth', chains: 'chain count', catAge: 'the category\u2019s median age' };
  var oddsTermsText = O.terms.map(function (t) { return oddsTermNames[t] || t; }).join(', ');
  $('#model-card').innerHTML = '<h2>How the number is made</h2>' +
    '<p><b>Launch value.</b> ' + V.peers_n + ' of the snapshot\u2019s tokenised protocols have both a price and a TVL to learn from. ' +
    'On them, ln(market cap) is regressed on candidate terms; the surviving fit prices a launch at <b>' + usdFull(V.base_at_100m_usd) + ' for $100M of TVL</b>, ' +
    'scaling with TVL to the power ' + V.slope.toFixed(4) + ' — bigger protocols launch bigger, but at a thinner multiple per TVL dollar. ' +
    'Held out, it misses by a median of ' + miss(V.wf_miss) + ' walk-forward against ' + miss(V.flat_wf_miss) + ' for the flat peer multiple it replaces. ' +
    'On top of the line sits a category effect, and it does not come from the ladder: it is the winner of the ' + D.evidence.value_probes.length + '-variant search tabled above — ' + V.pick.label + ' — picked on the lowest combined held-out miss. ' +
    'It cuts the forward miss from ' + miss(V.pick.size_wf_miss) + ' (size alone) to ' + miss(V.pick.wf_miss) + ', and ' + (V.pick.loo_miss <= V.pick.size_loo_miss ? 'leave-one-out improves with it, ' + miss(V.pick.size_loo_miss) + ' to ' + miss(V.pick.loo_miss) : 'pays in leave-one-out, ' + miss(V.pick.size_loo_miss) + ' to ' + miss(V.pick.loo_miss)) + ', with offsets holding their sign in ' + pct(V.pick.stability, 0) + ' of refits — under the 90% bar the ladder enforces elsewhere. Both sides of the trade are printed wherever this fit is priced.</p>' +
    '<p><b>Launch odds.</b> A second fit reads the launch record itself: of ' + O.population_n + ' protocols listed at least a year, ' + O.launched_n + ' (' + pct(O.global_rate, 1) + ') have tokens. ' +
    'A logistic fit on ' + oddsTermsText + ' scores Brier ' + O.wf_brier.toFixed(3) + ' walk-forward against ' + O.base_wf_brier.toFixed(3) + ' for the base rate. ' +
    'Its kept coefficients are measured, not just signed: each carries a standard error from the fit\u2019s information matrix, and the least certain sits ' + zMinOdds.toFixed(1) + ' standard errors from zero' +
    (O.catage_coef !== null ? ' — years and the category share are pinned several standard errors out, the category-age term is weaker and kept on its held-out record: a direction, not a measurement' : '') + '. The full table is in the evidence above. ' +
    'Its calibration — what it said against what happened — is charted below the buckets.</p>' +
    '<p><b>The verdict.</b> A rank alone does not say whether farming pays. At the standard scenario — a ' + usdFull(D.scenario.ticket_usd) + ' ticket, ' + pct(D.scenario.share, 1) + ' of the drop, ' +
    'T-bills at ' + pct(D.scenario.tbill_apr) + ' — a row\u2019s slice is charged the plan\u2019s fees and the interest the ticket would have earned parked, over a hold of 30 to 75 days by listing age. ' +
    'Underwater is SKIP; paying but under $' + D.scenario.min_hourly_usd + ' per hands-on hour is THIN; above it is FARM. The ticket, share and rate controls re-price every verdict on this page live.</p>' +
    '<p><b>What to distrust.</b> The value fit learns from protocols that did launch, so it prices the winners\u2019 distribution; the odds fit keeps that honest, and the two multiply. ' +
    'Ranges are wide because launches are: the P25–P75 band is the fit\u2019s held-out scatter, not decoration. Nothing here is a price prediction, and none of it is advice.</p>';
  $('#live').innerHTML = '<tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Cap / TVL</th><th class="num">7d</th></tr>' +
    D.live.map(function (p) {
      return '<tr><td>' + esc(p.name) + '</td><td>' + esc(p.category || '—') + '</td><td class="num">' + usd(p.tvl_usd) + '</td><td class="num">' + usd(p.mcap_usd) + '</td><td class="num">' + p.mcap_tvl.toFixed(2) + '</td><td class="num">' + (p.change_7d === null ? '—' : (p.change_7d >= 0 ? '+' : '−') + Math.abs(p.change_7d).toFixed(1) + '%') + '</td></tr>';
    }).join('');
  $('#foot').textContent = 'Built from the sealed snapshot alone: no live prices, no name special-cased, no figure typed in. ' +
    'Rejected terms are published as rejected. Model ' + D.model_version + ' · seal ' + D.seal + '.';

  // -- wiring --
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
