// Launch Radar's dashboard. Reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the fitted board: KPI strip, protocol accounting, an integrity strip recomputed
// from the rows, held-out evidence for both models, live verdict controls, a sortable board
// with a farm-plan column, and a full-page dossier per protocol with the costed farm plan
// at a $5,000 default ticket. No network: every byte arrives in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtFull(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unrecorded';
    if (days >= 365) return (days / 365).toFixed(1) + ' yr';
    return Math.max(0, Math.round(days)) + ' d';
  }
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else if (k === 'html') node.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) node.appendChild(x); });
      else if (typeof c === 'string' || typeof c === 'number') node.appendChild(document.createTextNode(String(c)));
      else node.appendChild(c);
    }
    return node;
  }

  // The model, restated in the page: the same arithmetic as lib/model.ts, so the integrity
  // strip can recompute every row from the shipped coefficients and compare with board.json.
  function yearsOf(row, medYears) { return row.age_days === null || row.age_days === undefined ? medYears : row.age_days / 365.25; }
  function featsOf(row, medYears) {
    return { growth: row.change_7d || 0, years: yearsOf(row, medYears), lnChains: Math.log(Math.max(1, row.chains.length)), lnTvl: Math.log(Math.max(1, row.tvl_usd)), control: 0 };
  }
  function valueIf(row) {
    var m = DATA.model.value;
    if (!m.use_size) return m.flat * row.tvl_usd;
    var feats = featsOf(row, m.median_years);
    var z = m.beta[0] + m.beta[1] * Math.log(Math.max(1, row.tvl_usd));
    m.terms.forEach(function (t, i) { if (t !== 'lnTvl') z += (m.beta[i + 1] || 0) * feats[t]; });
    z += m.cat_effects[row.category || ''] || 0;
    return Math.exp(z);
  }
  function oddsOf(row) {
    var m = DATA.model.odds;
    var feats = featsOf(row, m.median_years);
    var order = ['years', 'lnTvl', 'growth', 'lnChains', 'control'];
    var z = (m.cat_offsets[row.category || ''] || 0) + (m.beta[0] || 0);
    var bi = 0;
    order.forEach(function (t) { if (m.terms.indexOf(t) >= 0) { bi += 1; z += (m.beta[bi] || 0) * feats[t]; } });
    var p = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
    return Math.min(0.99, Math.max(0.01, p));
  }
  function impliedOf(row) { return Math.max(1, Math.round(oddsOf(row) * valueIf(row))); }

  // Farm economics: the model's own arithmetic (econOf) at the reader's controls; the dossier
  // runs the same arithmetic with the deposit set to the reader's ticket.
  function econCalc(row, c, deposit) {
    var pool = c.drop_share * oddsOf(row) * valueIf(row);
    var share = deposit / (deposit + c.participation * row.tvl_usd);
    var drop = pool * share;
    var weeklyTxs = 1 + 0.25 * Math.min(3, Math.max(0, row.chains.length - 1));
    var gasFees = (3 + c.horizon_wk * weeklyTxs) * row.gas_tx;
    var swap = c.swap_pct * deposit;
    var capital = deposit * c.funding_apr * (c.horizon_wk / 52);
    var fees = gasFees + swap + capital;
    var hours = 1 + c.horizon_wk * 0.5 + 0.75;
    var net = drop - fees;
    var perHour = net / hours;
    var verdict = net <= 0 ? 'SKIP' : net >= c.bar_net && perHour >= c.bar_hour ? 'FARM' : 'MARGINAL';
    return { deposit: deposit, drop: drop, fees: fees, gasFees: gasFees, swap: swap, capital: capital, net: net, perHour: perHour, hours: hours, verdict: verdict };
  }
  function econOf(row, c) {
    var deposit = Math.min(c.dep_max, Math.max(c.dep_min, Math.round(c.plan_pct * row.tvl_usd)));
    return econCalc(row, c, deposit);
  }

  function fnv(text) {
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return ('0000000' + (h >>> 0).toString(16)).slice(-8);
  }
  function integrity() {
    var rows = DATA.rows;
    var recomputed = 0;
    rows.forEach(function (r) { if (impliedOf(r) === r.implied_value_usd) recomputed += 1; });
    var ordered = true;
    for (var i = 1; i < rows.length; i++) if (rows[i].implied_value_usd > rows[i - 1].implied_value_usd) ordered = false;
    var ranksOk = rows.every(function (r, i) { return r.rank === i + 1; });
    var totalImplied = rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
    var totalTvl = rows.reduce(function (s, r) { return s + r.tvl_usd; }, 0);
    var checksum = fnv(rows.map(function (r) { return r.slug + ':' + r.rank + ':' + r.implied_value_usd; }).join('|'));
    var watch = rows.filter(function (r) { return r.watchlist; }).length;
    var ledger = DATA.accounting.reduce(function (s, g) { return s + g.count; }, 0);
    return [
      { ok: recomputed === rows.length, text: 'this table = board.json: ' + recomputed + ' of ' + rows.length + ' rows recomputed here' },
      { ok: ordered && ranksOk, text: 'ranks 1–' + rows.length + ' in order, values never rise' },
      { ok: totalImplied === DATA.integrity.total_implied_usd, text: 'totals equal: ' + fmtFull(totalImplied) + ' implied · ' + fmtFull(totalTvl) + ' TVL' },
      { ok: checksum === DATA.integrity.checksum, text: 'checksum ' + checksum + ' = the board model.ts wrote' },
      { ok: watch === DATA.watchlist_size, text: 'watchlist ' + watch + ' of ' + DATA.watchlist_size + ' ranked' },
      { ok: ledger === DATA.accounting_total, text: 'ledger ' + ledger + ' of ' + DATA.accounting_total + ' protocols' },
    ];
  }

  var P = DATA.farm_params;
  var state = {
    view: 'board', verdict: 'all', tier: 'all', q: '', category: 'all', chain: 'all',
    sort: 'rank', dir: 1, selected: null, ticket: 5000, tshare: P.drop_share,
    plan_pct: P.plan_pct, drop_share: P.drop_share, horizon_wk: P.horizon_wk,
  };
  function controls() {
    return { plan_pct: state.plan_pct, dep_min: P.dep_min, dep_max: P.dep_max, drop_share: state.drop_share,
      horizon_wk: state.horizon_wk, participation: P.participation, funding_apr: P.funding_apr,
      swap_pct: P.swap_pct, bar_net: P.bar_net, bar_hour: P.bar_hour };
  }
  var FAMILY_LABEL = { cdp: 'Mint against collateral', lending: 'Lending loop', dex: 'Liquidity and swaps',
    perps: 'Hedged perps', curator: 'Curated vault', staking: 'Stake and hold', bridge: 'Bridge and use',
    rwa: 'Tokenised asset', stable: 'Mint and hold', prediction: 'Prediction markets', chain: 'Chain native',
    basis: 'Basis vault', yield: 'Yield vault', generic: 'Deposit and hold' };
  function familyLabel(r) { return FAMILY_LABEL[r.family] || 'Deposit and hold'; }

  function headEl() {
    return el('header', { 'class': 'top' },
      el('div', null,
        el('h1', { html: '<span class="dot">◉</span> Launch Radar' }),
        el('div', { 'class': 'sub', text: 'pre-token protocols, valued from their own record' })),
      el('div', { 'class': 'meta', html: 'DefiLlama snapshot <b>' + DATA.as_of + '</b> · model <b>' + DATA.model_version + '</b><br>fitted on this snapshot, in this browser' }));
  }
  function kpiCard(label, big, sub) {
    return el('div', { 'class': 'kpi' },
      el('div', { 'class': 'k-label', text: label }),
      el('div', { 'class': 'k-big', html: big }),
      el('div', { 'class': 'k-sub', text: sub }));
  }
  function cover() {
    var k = DATA.kpi;
    var co = DATA.evidence.cohorts;
    var horizon = ' Token odds are read at a 2-year horizon from the peers\u2019 record: ' +
      co[0].pct + '% of dated peers record a token in their first year, ' + co[3].pct + '% of those listed 3+ years (cohort table below).';
    var kpis = el('div', { 'class': 'kpis' },
      kpiCard('Out-of-sample miss', '×' + k.wf_miss + ' <span class="vs">vs ×' + k.flat_miss + '</span>', 'a flat cap/TVL multiple misses by more'),
      kpiCard('Range honesty', k.honesty50 + '% · ' + k.honesty80 + '%', 'of real caps inside P25–P75 · P10–P90'),
      kpiCard('Token odds Brier', String(k.brier) + ' <span class="vs">vs ' + k.base_brier + '</span>', 'walk-forward ' + k.wf_brier + ' · ' + k.called_right + '% called right'),
      kpiCard('Terms kept', k.terms_value + ' · ' + k.terms_odds, 'value · odds; the rest shown, not used'),
      kpiCard('Worth farming', k.farm_count + ' <span class="vs">of ' + k.board_size + '</span>', 'net ≥ $' + P.bar_net + ' and $' + P.bar_hour + '/h; ' + k.marginal_count + ' marginal, ' + k.skip_count + ' skip'),
      kpiCard('Watchlist ranked', k.watchlist_size + ' / ' + k.watchlist_size, 'plus ' + (k.board_size - k.watchlist_size) + ' more pre-token protocols'));
    var formula = el('div', { 'class': 'formula', html: '<b>Implied value</b> = ' + DATA.formula_line.split('. ').slice(1).join('. ') + horizon });
    var total = DATA.accounting_total;
    var bar = el('div', { 'class': 'bar' }, DATA.accounting.map(function (g) {
      return el('div', { style: 'width:' + (100 * g.count / total) + '%;background:' + g.color, title: g.label + ': ' + g.count });
    }));
    var legend = el('div', { 'class': 'legend' }, DATA.accounting.map(function (g) {
      return el('span', null, el('span', { 'class': 'sw', style: 'background:' + g.color }), g.label + ' ', el('b', { text: String(g.count) }));
    }));
    var aside = DATA.accounting.filter(function (g) { return g.key.indexOf('aside_') === 0; });
    var unpriced = DATA.accounting.filter(function (g) { return g.key === 'token_unpriced'; })[0];
    var asideLine = el('div', { 'class': 'aside-line', html: '<b>Never ranked, however large:</b> ' + DATA.set_aside_size +
      ' set aside by kind — ' + aside.map(function (g) { return g.label.replace(/^Out · /, '') + ' <b>' + g.count + '</b>'; }).join(' · ') +
      (unpriced ? ' — and <b>' + unpriced.count + '</b> with a token recorded but no usable cap. ' : '. ') +
      'Size alone never earns a rank: ranking them would price traded tokens as pre-token.' });
    var acct = el('section', { 'class': 'panel' },
      el('div', { 'class': 'p-head' },
        el('span', { 'class': 'p-title', text: 'PROTOCOL ACCOUNTING' }),
        el('span', { 'class': 'p-note', text: 'all ' + total + ' snapshot protocols in exactly one group' })),
      el('div', { 'class': 'acct' }, bar, legend, asideLine));
    var pills = el('div', { 'class': 'integrity' }, integrity().map(function (p) {
      return el('span', { 'class': 'pill' + (p.ok ? '' : ' bad'), text: (p.ok ? '✓ ' : '✗ ') + p.text });
    }));
    return [headEl(), kpis, formula, acct, pills];
  }

  function stampCell(s) {
    var cls = s === 'kept' ? 'kept' : s === 'baseline' ? 'base' : s === 'must not help' ? 'must' : 'not';
    var txt = s === 'kept' ? 'KEPT' : s === 'baseline' ? 'baseline' : s === 'must not help' ? 'MUST NOT HELP' : 'TESTED, NOT KEPT';
    return el('td', null, el('span', { 'class': 'stamp ' + cls, text: txt }));
  }
  function medianOf(xs) {
    if (!xs.length) return 0;
    var s = xs.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }
  // The picture of the model: every priced comp at its real cap, every board row at its
  // implied value, and the fitted size curve with its conformal P25–P75 band over both.
  function scatterSVG(w, h, highlight) {
    var comps = DATA.evidence.comps, rows = DATA.rows, conf = DATA.model.conformal;
    var medGrowth = medianOf(rows.map(function (r) { return r.change_7d || 0; }));
    var medAge = medianOf(rows.map(function (r) { return r.age_days === null ? DATA.model.value.median_years * 365.25 : r.age_days; }));
    var medChains = Math.max(1, Math.round(medianOf(rows.map(function (r) { return r.chains.length; }))));
    var synth = { tvl_usd: 0, change_7d: medGrowth, age_days: medAge, chains: new Array(medChains).fill(''), category: null };
    var allT = comps.map(function (c) { return c.tvl_usd; }).concat(rows.map(function (r) { return r.tvl_usd; }));
    var allV = comps.map(function (c) { return c.cap_usd; }).concat(rows.map(function (r) { return r.implied_value_usd; }));
    var x0 = Math.log10(Math.max(1e4, Math.min.apply(null, allT) * 0.7));
    var x1 = Math.log10(Math.max.apply(null, allT) * 1.4);
    var y0 = Math.log10(Math.max(1e3, Math.min.apply(null, allV) * 0.6));
    var y1 = Math.log10(Math.max.apply(null, allV) * 1.6);
    var L = 34, R = 6, T = 6, B = 16;
    function X(t) { return L + (Math.log10(Math.max(1, t)) - x0) / (x1 - x0) * (w - L - R); }
    function Y(v) { return T + (y1 - Math.log10(Math.max(1, v))) / (y1 - y0) * (h - T - B); }
    var s = '<svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" class="scatter" role="img" aria-label="Implied value against TVL">';
    [1e4, 1e6, 1e8, 1e10].forEach(function (t) {
      if (Math.log10(t) < x0 || Math.log10(t) > x1) return;
      s += '<line x1="' + X(t).toFixed(1) + '" y1="' + T + '" x2="' + X(t).toFixed(1) + '" y2="' + (h - B) + '" class="sg"/>' +
        '<text x="' + X(t).toFixed(1) + '" y="' + (h - 4) + '" class="st" text-anchor="middle">' + fmtUsd(t) + '</text>';
    });
    [1e5, 1e7, 1e9].forEach(function (v) {
      if (Math.log10(v) < y0 || Math.log10(v) > y1) return;
      s += '<text x="' + (L - 3) + '" y="' + (Y(v) + 3).toFixed(1) + '" class="st" text-anchor="end">' + fmtUsd(v) + '</text>';
    });
    var top = '', mid = '';
    for (var i = 0; i <= 24; i++) {
      var t = Math.pow(10, x0 + (x1 - x0) * i / 24);
      synth.tvl_usd = t;
      var v = valueIf(synth);
      mid += (i ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Y(v).toFixed(1) + ' ';
      top += (i ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Y(v * Math.exp(conf.q75)).toFixed(1) + ' ';
    }
    var bot = '';
    for (var j = 24; j >= 0; j--) {
      var t2 = Math.pow(10, x0 + (x1 - x0) * j / 24);
      synth.tvl_usd = t2;
      bot += 'L' + X(t2).toFixed(1) + ' ' + Y(valueIf(synth) * Math.exp(conf.q25)).toFixed(1) + ' ';
    }
    s += '<path d="' + top + bot + 'Z" class="sband"/>';
    s += '<path d="' + mid + '" class="sline"/>';
    comps.forEach(function (c) { s += '<circle cx="' + X(c.tvl_usd).toFixed(1) + '" cy="' + Y(c.cap_usd).toFixed(1) + '" r="2" class="sc"/>'; });
    rows.forEach(function (r) {
      if (r.slug === highlight) return;
      s += '<circle cx="' + X(r.tvl_usd).toFixed(1) + '" cy="' + Y(r.implied_value_usd).toFixed(1) + '" r="2.1" class="sr ' + r.verdict + '"/>';
    });
    if (highlight) {
      var hr = rows.filter(function (r) { return r.slug === highlight; })[0];
      if (hr) s += '<circle cx="' + X(hr.tvl_usd).toFixed(1) + '" cy="' + Y(hr.implied_value_usd).toFixed(1) + '" r="4.4" class="shl"/>';
    }
    s += '</svg>';
    return s;
  }
  function evidence() {
    var ev = DATA.evidence;
    function ladderTable(title, sub, terms, colA, colB, withAcc) {
      var rows = terms.map(function (t) {
        var cells = [el('td', { text: t.label }), el('td', { text: String(t.test_a) }), el('td', { text: String(t.test_b) })];
        if (withAcc) cells.splice(2, 0, el('td', { text: t.acc + '%' }));
        cells.push(stampCell(t.stamp));
        return el('tr', null, cells);
      });
      var heads = [el('th', { text: 'TERM, ADDED IN ORDER' }), el('th', { text: colA }), el('th', { text: colB })];
      if (withAcc) heads.splice(2, 0, el('th', { text: 'CALLED RIGHT' }));
      heads.push(el('th', { text: '' }));
      return el('div', { 'class': 'ev' },
        el('h3', null, title + ' ', el('span', { text: sub })),
        el('table', { 'class': 'mini' }, el('thead', null, el('tr', null, heads)), el('tbody', null, rows)));
    }
    var honRows = ev.honesty.map(function (h) {
      return el('tr', null,
        el('td', { text: h.label + (h.stated !== '—' ? ' · stated ' + h.stated : '') }),
        el('td', { text: h.loo + '%' }), el('td', { text: h.wf + '%' }));
    });
    function coefText(list) {
      function f(v) { return String(Math.round(v * 1000) / 1000); }
      return list.map(function (c) { return c.label + ' <b>' + f(c.est) + ' ± ' + f(c.se) + '</b>'; }).join('; ');
    }
    var cohortRows = ev.cohorts.map(function (c) {
      return el('tr', null,
        el('td', { text: c.label + ' yr' }), el('td', { text: String(c.peers) }),
        el('td', { text: String(c.token) }), el('td', { text: c.pct + '%' }));
    });
    var third = el('div', { 'class': 'ev' },
      el('h3', null, 'Is the printed range honest? ', el('span', { text: 'share of real caps inside it' })),
      el('table', { 'class': 'mini' },
        el('thead', null, el('tr', null, el('th', { text: 'RANGE' }), el('th', { text: 'LEAVE-ONE-OUT' }), el('th', { text: 'WALK-FORWARD' }))),
        el('tbody', null, honRows)),
      el('h3', { 'class': 'ev-gap' }, 'The record behind the odds ', el('span', { text: 'dated peers, by years listed' })),
      el('table', { 'class': 'mini' },
        el('thead', null, el('tr', null, el('th', { text: 'YEARS LISTED' }), el('th', { text: 'PEERS' }), el('th', { text: 'RECORD A TOKEN' }), el('th', { text: 'SHARE' }))),
        el('tbody', null, cohortRows)),
      el('div', { 'class': 'coefs', html: 'Coefficients ± bootstrap s.e. Value: ' + coefText(ev.value_coefs) + '.<br>Odds, in logits: ' + coefText(ev.odds_coefs) + '.' }),
      el('div', { 'class': 'coefs', html: 'Base rate: <b>' + ev.peers_token_n + ' of ' + ev.peers_n + ' peers (' + Math.round(100 * ev.peers_token_n / ev.peers_n) + '%)</b> record a token at all — the cohort table above is that record by years listed; the odds ladder is scored out-of-sample.' }));
    var panel = el('section', { 'class': 'panel' },
      el('div', { 'class': 'p-head' },
        el('span', { 'class': 'p-title', text: 'OUT-OF-SAMPLE EVIDENCE' }),
        el('span', { 'class': 'p-note', text: 'a term is kept only if it lowers the held-out miss in both tests' })),
      el('div', { 'class': 'evidence' },
        ladderTable('Value if a token launches', '· typical miss, ' + ev.fit_n + ' traded tokens', ev.value_terms, 'LEAVE-ONE-OUT', 'WALK-FORWARD', false),
        ladderTable('Token odds', '· Brier score, ' + ev.peers_n + ' peers', ev.odds_terms, 'TEN-FOLD', 'WALK-FORWARD', true),
        third),
      el('div', { 'class': 'scatwrap' },
        el('div', { html: scatterSVG(560, 116, null) }),
        el('div', { 'class': 'scatcap', text: 'Implied value against TVL — valueIf() curve and P25–P75 band · grey: ' + ev.fit_n + ' traded tokens at their cap · coloured: the board at implied value' })),
      el('div', { 'class': 'reading', html: '<b>Reading it:</b> ' + ev.reading.replace(/^Reading it: /, '') }));
    return panel;
  }

  var root = el('div');
  function econCache() {
    var c = controls();
    var map = {};
    DATA.rows.forEach(function (r) { map[r.slug] = econOf(r, c); });
    return map;
  }
  function visibleRows(econ) {
    var rows = DATA.rows.filter(function (r) {
      var e = econ[r.slug];
      if (state.verdict !== 'all' && e.verdict !== state.verdict) return false;
      if (state.tier !== 'all' && r.tier !== state.tier) return false;
      if (state.category !== 'all' && (r.category || '') !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        var hay = (r.name + ' ' + (r.category || '') + ' ' + r.chains.join(' ') + ' ' + r.slug).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    var key = state.sort;
    rows.sort(function (a, b) {
      var va, vb;
      if (key === 'rank') { va = a.rank; vb = b.rank; }
      else if (key === 'net') { va = econ[a.slug].net; vb = econ[b.slug].net; }
      else if (key === 'perhour') { va = econ[a.slug].perHour; vb = econ[b.slug].perHour; }
      else if (key === 'verdict') { va = econ[a.slug].net; vb = econ[b.slug].net; }
      else { va = a[key]; vb = b[key]; }
      return (va < vb ? -1 : va > vb ? 1 : 0) * state.dir;
    });
    return rows;
  }

  function tabBtn(label, count, active, cls, onclick) {
    return el('button', { 'class': (cls || '') + (active ? ' on' : ''), onclick: onclick },
      label + ' ', el('span', { 'class': 'n', text: String(count) }));
  }
  function renderControls(econ) {
    var counts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    DATA.rows.forEach(function (r) { counts[econ[r.slug].verdict] += 1; });
    var tiers = { watchlist: 0, early: 0, 'off-list': 0 };
    DATA.rows.forEach(function (r) { tiers[r.tier] += 1; });
    var verdictTabs = el('div', { 'class': 'tabs' },
      tabBtn('All', DATA.rows.length, state.verdict === 'all', '', function () { state.verdict = 'all'; renderDynamic(); }),
      tabBtn('Farm', counts.FARM, state.verdict === 'FARM', 'v-farm', function () { state.verdict = 'FARM'; renderDynamic(); }),
      tabBtn('Marginal', counts.MARGINAL, state.verdict === 'MARGINAL', 'v-marginal', function () { state.verdict = 'MARGINAL'; renderDynamic(); }),
      tabBtn('Skip', counts.SKIP, state.verdict === 'SKIP', 'v-skip', function () { state.verdict = 'SKIP'; renderDynamic(); }));
    var tierTabs = el('div', { 'class': 'tabs' },
      tabBtn('All tiers', DATA.rows.length, state.tier === 'all', '', function () { state.tier = 'all'; renderDynamic(); }),
      tabBtn('Watchlist', tiers.watchlist, state.tier === 'watchlist', '', function () { state.tier = 'watchlist'; renderDynamic(); }),
      tabBtn('Early (< ' + fmtUsd(DATA.floor_usd) + ')', tiers.early, state.tier === 'early', '', function () { state.tier = 'early'; renderDynamic(); }),
      tabBtn('Off-list', tiers['off-list'], state.tier === 'off-list', '', function () { state.tier = 'off-list'; renderDynamic(); }));
    var planSel = el('select', { onchange: function (ev) { state.plan_pct = parseFloat(ev.target.value); renderDynamic(); } },
      [0.0001, 0.0002, 0.0005].map(function (v) {
        var o = el('option', { value: String(v), text: 'plan ' + (v * 100).toFixed(2) + '% of TVL' });
        if (v === state.plan_pct) o.setAttribute('selected', '');
        return o;
      }));
    var dropSlider = el('input', { type: 'range', min: '1', max: '15', step: '0.5', value: String(state.drop_share * 100),
      oninput: function (ev) { state.drop_share = parseFloat(ev.target.value) / 100; ev.target.nextSibling.textContent = (state.drop_share * 100).toFixed(1) + '%'; renderTable(); },
      onchange: function () { renderDynamic(); } });
    var horSlider = el('input', { type: 'range', min: '4', max: '26', step: '1', value: String(state.horizon_wk),
      oninput: function (ev) { state.horizon_wk = parseInt(ev.target.value, 10); ev.target.nextSibling.textContent = state.horizon_wk + ' wk'; renderTable(); },
      onchange: function () { renderDynamic(); } });
    var search = el('input', { type: 'search', placeholder: 'Search…', value: state.q,
      oninput: function (ev) { state.q = ev.target.value; renderTable(); } });
    var cats = ['all'].concat(Array.from(new Set(DATA.rows.map(function (r) { return r.category || ''; }))).sort());
    var catSel = el('select', { onchange: function (ev) { state.category = ev.target.value; renderTable(); } },
      cats.map(function (c) {
        var o = el('option', { value: c, text: c === 'all' ? 'All categories' : (c || '(no category)') });
        if (c === state.category) o.setAttribute('selected', '');
        return o;
      }));
    var chains = ['all'].concat(Array.from(new Set(DATA.rows.flatMap(function (r) { return r.chains; }))).sort());
    var chainSel = el('select', { onchange: function (ev) { state.chain = ev.target.value; renderTable(); } },
      chains.map(function (c) {
        var o = el('option', { value: c, text: c === 'all' ? 'All chains' : c });
        if (c === state.chain) o.setAttribute('selected', '');
        return o;
      }));
    var vis = visibleRows(econ);
    var sumTvl = vis.reduce(function (s, r) { return s + r.tvl_usd; }, 0);
    var sumImp = vis.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
    var summary = vis.length + ' of ' + DATA.rows.length + ' rows · ' + fmtUsd(sumTvl) + ' TVL · ' + fmtUsd(sumImp) + ' implied';
    if (state.verdict === 'FARM' && state.sort === 'perhour') {
      summary = 'Filtered to FARM verdict · sorted by net / hour, high to low · ' + summary;
    }
    return el('div', null,
      el('div', { 'class': 'controls' },
        verdictTabs, tierTabs,
        el('label', { 'class': 'ctl' }, 'Deposit ', planSel),
        el('label', { 'class': 'ctl' }, 'Drop share ', dropSlider, el('span', { 'class': 'val', text: (state.drop_share * 100).toFixed(1) + '%' })),
        el('label', { 'class': 'ctl' }, 'Horizon ', horSlider, el('span', { 'class': 'val', text: state.horizon_wk + ' wk' }))),
      el('div', { 'class': 'controls' },
        el('label', { 'class': 'ctl' }, search),
        el('label', { 'class': 'ctl' }, catSel),
        el('label', { 'class': 'ctl' }, chainSel),
        el('button', { 'class': 'btn', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.verdict = 'all'; state.tier = 'all'; renderDynamic(); } }, 'Reset'),
        el('button', { 'class': 'btn', onclick: function () { exportRows('csv', econ); } }, 'CSV'),
        el('button', { 'class': 'btn', onclick: function () { exportRows('json', econ); } }, 'JSON'),
        el('button', { 'class': 'btn', onclick: function () { state.view = state.view === 'board' ? 'live' : 'board'; renderDynamic(); } }, state.view === 'board' ? 'Live tokens' : 'Back to board'),
        el('span', { 'class': 'spacer' }),
        el('span', { 'class': 'summary', text: summary })));
  }

  function exportRows(kind, econ) {
    var rows = visibleRows(econ).map(function (r) {
      var e = econ[r.slug];
      return { rank: r.rank, protocol: r.name, category: r.category, tvl_usd: r.tvl_usd, token_odds: r.odds,
        value_if_launches_usd: r.value_if_usd, implied_value_usd: r.implied_value_usd, verdict: e.verdict, net_usd: Math.round(e.net * 100) / 100 };
    });
    var text, name, type;
    if (kind === 'csv') {
      var keys = Object.keys(rows[0] || {});
      text = keys.join(',') + '\n' + rows.map(function (r) { return keys.map(function (k) { return JSON.stringify(r[k] === null ? '' : r[k]); }).join(','); }).join('\n');
      name = 'launch-radar.csv'; type = 'text/csv';
    } else { text = JSON.stringify(rows, null, 1); name = 'launch-radar.json'; type = 'application/json'; }
    var a = el('a', { href: URL.createObjectURL(new Blob([text], { type: type })), download: name });
    document.body.appendChild(a); a.click(); a.remove();
  }

  function sortHead(label, key, cls) {
    var arrow = state.sort === key ? (state.dir === 1 ? ' ↑' : ' ↓') : '';
    return el('th', { 'class': cls || '', onclick: function () {
      if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'rank' ? 1 : -1; }
      renderTable();
    } }, label + arrow);
  }
  function boardTable(econ) {
    var rows = visibleRows(econ);
    var body = rows.map(function (r) {
      var e = econ[r.slug];
      var tierChip = r.tier === 'watchlist' ? el('span', { 'class': 'chip watch', text: 'Watchlist' })
        : r.tier === 'off-list' ? el('span', { 'class': 'chip off', text: 'Off-List' }) : null;
      return el('tr', { onclick: function () { openDossier(r.slug); } },
        el('td', { 'class': 'rank', text: String(r.rank) }),
        el('td', { 'class': 'range', text: r.rank_lo + '–' + r.rank_hi }),
        el('td', { 'class': 'proto' },
          el('span', { 'class': 'nm', text: r.name }), tierChip,
          el('div', { 'class': 'meta2', text: (r.category || 'Uncategorised') + ' · ' + (r.chains.slice(0, 2).join(', ') || '—') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') })),
        el('td', { 'class': 'r num', text: fmtUsd(r.tvl_usd) }),
        el('td', { 'class': 'r num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { 'class': 'r', text: fmtAge(r.age_days) }),
        el('td', { 'class': 'r' },
          el('span', { 'class': 'oddsbar' }, el('i', { style: 'width:' + Math.round(r.odds * 100) + '%' })),
          el('span', { 'class': 'num', text: Math.round(r.odds * 100) + '%' })),
        el('td', { 'class': 'r num', text: fmtUsd(r.value_if_usd) }),
        el('td', { 'class': 'r' },
          el('span', { 'class': 'num', text: fmtUsd(r.implied_value_usd) }),
          el('div', { 'class': 'sub2', text: fmtUsd(r.p25_usd) + '–' + fmtUsd(r.p75_usd) })),
        el('td', { 'class': 'verd' },
          el('span', { 'class': 'verdict ' + e.verdict, text: e.verdict + ' $' + Math.round(e.net) }),
          el('span', { 'class': 'sub2', text: fmtUsd(e.drop) + ' − ' + fmtUsd(e.fees) + ' fees' })),
        el('td', { 'class': 'r num', text: '$' + e.perHour.toFixed(2) }),
        el('td', { 'class': 'plan' },
          el('div', { 'class': 'plan1', text: familyLabel(r) }),
          el('div', { 'class': 'sub2', text: r.farm_steps.length + ' steps · ' + e.hours.toFixed(1) + 'h · ' + r.hold_days + 'd' })));
    });
    return el('table', { 'class': 'board' },
      el('colgroup', null, [22, 36, 176, 66, 44, 60, 86, 70, 102, 124, 64, 142].map(function (w) { return el('col', { style: 'width:' + w + 'px' }); })),
      el('thead', null, el('tr', null,
        sortHead('#', 'rank'), el('th', { text: 'RANGE' }),
        el('th', { text: 'PROTOCOL' }),
        sortHead('TVL', 'tvl_usd', 'r'), sortHead('7D', 'change_7d', 'r'),
        el('th', { 'class': 'r', text: 'NO-TOKEN AGE' }),
        sortHead('TOKEN ODDS', 'odds', 'r'), sortHead('IF IT LAUNCHES', 'value_if_usd', 'r'),
        sortHead('IMPLIED VALUE', 'implied_value_usd', 'r'),
        sortHead('VERDICT · NET', 'verdict'), sortHead('NET/HOUR', 'perhour', 'r'),
        el('th', { text: 'FARM PLAN' }))),
      el('tbody', null, body));
  }

  function liveTable() {
    var body = DATA.live.map(function (r) {
      return el('tr', null,
        el('td', { 'class': 'proto' }, el('span', { 'class': 'nm', text: r.name }),
          el('div', { 'class': 'meta2', text: (r.category || 'Uncategorised') + ' · ' + r.chains.slice(0, 3).join(', ') })),
        el('td', { 'class': 'r num', text: fmtUsd(r.tvl_usd) }),
        el('td', { 'class': 'r num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { 'class': 'r num', text: fmtUsd(r.mcap_usd) }));
    });
    return el('table', { 'class': 'board' },
      el('thead', null, el('tr', null, el('th', { text: 'LIVE TOKEN — ALREADY TRADES' }), el('th', { 'class': 'r', text: 'TVL' }), el('th', { 'class': 'r', text: '7D' }), el('th', { 'class': 'r', text: 'MARKET CAP' }))),
      el('tbody', null, body));
  }

  // ---- the dossier: one protocol's full page ----
  function rowBySlug(slug) { return DATA.rows.filter(function (x) { return x.slug === slug; })[0] || null; }
  function openDossier(slug) { state.view = 'dossier'; state.selected = slug; render(); window.scrollTo(0, 0); }
  function closeDossier() { state.view = 'board'; state.selected = null; render(); window.scrollTo(0, 0); }
  function ticketControls() {
    return { plan_pct: P.plan_pct, dep_min: P.dep_min, dep_max: P.dep_max, drop_share: state.tshare,
      horizon_wk: state.horizon_wk, participation: P.participation, funding_apr: P.funding_apr,
      swap_pct: P.swap_pct, bar_net: P.bar_net, bar_hour: P.bar_hour };
  }
  function econTicket(r) { return econCalc(r, ticketControls(), state.ticket); }

  var TERM_LABEL = { growth: '7-day TVL growth', years: 'years listed', lnChains: 'chain count, ln', control: 'control (another row)', lnTvl: 'size curve, ln TVL' };
  function buildTable(r) {
    var m = DATA.model.value;
    var feats = featsOf(r, m.median_years);
    function trow(step, detail, value, cls) {
      return el('tr', { 'class': cls || '' }, el('td', { text: step }), el('td', { 'class': 'det', text: detail }), el('td', { 'class': 'r num', text: value }));
    }
    var body = [trow('TVL (snapshot)', 'DefiLlama, ' + DATA.as_of, fmtFull(r.tvl_usd))];
    var z = 0;
    if (!m.use_size) {
      body.push(trow('Flat multiple', 'median cap/TVL of ' + DATA.evidence.fit_n + ' traded tokens', fmtFull(m.flat * r.tvl_usd)));
    } else {
      z = m.beta[0] + m.beta[1] * Math.log(Math.max(1, r.tvl_usd));
      body.push(trow('Size curve', 'exp(' + m.beta[0].toFixed(2) + ' + ' + m.beta[1].toFixed(2) + ' × ln TVL) · walk-forward miss ×' + DATA.kpi.wf_miss, fmtFull(Math.exp(z))));
      m.terms.forEach(function (t, i) {
        if (t === 'lnTvl') return;
        var c = (m.beta[i + 1] || 0) * feats[t];
        z += c;
        body.push(trow('+ ' + (TERM_LABEL[t] || t), 'coefficient × its value = ' + (c >= 0 ? '+' : '') + c.toFixed(2) + ' in logs (×' + Math.exp(c).toFixed(2) + ')', fmtFull(Math.exp(z))));
      });
      var cat = m.cat_effects[r.category || ''] || 0;
      if (cat !== 0) {
        z += cat;
        body.push(trow('+ category effect', (r.category || 'uncategorised') + ', shrunk toward zero by peer count', fmtFull(Math.exp(z))));
      }
    }
    body.push(trow('= Value if a token launches', 'bootstrap range (P25–P75) ' + fmtFull(r.vif25_usd) + ' – ' + fmtFull(r.vif75_usd), fmtFull(r.value_if_usd), 'total'));
    var od = oddsOf(r);
    var yrs = yearsOf(r, DATA.model.odds.median_years);
    var bin = DATA.evidence.cohorts[yrs < 1 ? 0 : yrs < 2 ? 1 : yrs < 3 ? 2 : 3];
    body.push(trow('Token odds', 'peers listed ' + bin.label + ' years record a token ' + bin.pct + '% of the time (' + bin.token + ' of ' + bin.peers + '); the logistic fit over all ' + DATA.evidence.peers_n + ' peers, Brier ' + DATA.kpi.brier + ' vs ' + DATA.kpi.base_brier + ' base rate', '× ' + od.toFixed(2)));
    body.push(trow('= Implied value', 'odds × value if it launches · printed range ' + fmtFull(r.p25_usd) + ' – ' + fmtFull(r.p75_usd) + ' · rank #' + r.rank + ' of ' + DATA.board_size + ', ' + r.rank_lo + '–' + r.rank_hi + ' across bootstrap refits', fmtFull(r.implied_value_usd), 'total'));
    var notUsed = DATA.evidence.value_terms.filter(function (t) { return t.stamp === 'tested, not kept' || t.stamp === 'must not help'; })
      .map(function (t) { return t.label.replace(/^\+\s*/, ''); });
    return el('div', null,
      el('table', { 'class': 'build' }, el('tbody', null, body)),
      notUsed.length ? el('div', { 'class': 'notused', text: 'Tested, not used: ' + notUsed.join('; ') + ' — each failed to price a token better held-out.' }) : null);
  }

  function peersTable(r) {
    var body = r.peers.map(function (p) {
      return el('tr', null,
        el('td', null, el('span', { 'class': 'nm', text: p.name })),
        el('td', { text: p.category || '—' }),
        el('td', { 'class': 'r num', text: fmtFull(p.cap_usd) }),
        el('td', { 'class': 'r num', text: '×' + p.cap_tvl.toFixed(2) }),
        el('td', { 'class': 'r num', text: '×' + (p.cap_usd / p.est_usd).toFixed(2) }));
    });
    return el('table', { 'class': 'mini2' },
      el('thead', null, el('tr', null, el('th', { text: 'TOKEN' }), el('th', { text: 'CATEGORY' }), el('th', { 'class': 'r', text: 'MARKET CAP' }), el('th', { 'class': 'r', text: 'CAP / TVL' }), el('th', { 'class': 'r', text: 'CAP ÷ HELD-OUT MODEL' }))),
      el('tbody', null, body));
  }

  function strip6(items) {
    return el('div', { 'class': 'strip6' }, items.map(function (it) {
      return el('div', { 'class': 's6' }, el('div', { 'class': 's6-l', text: it[0] }), el('div', { 'class': 's6-v', text: it[1] }));
    }));
  }
  function sensGrid(r) {
    var shares = [0.035, 0.07, 0.105, 0.14];
    var tickets = [1000, 3000, 5000, 10000, 30000];
    var head = el('tr', null, [el('th', { text: 'SHARE' })].concat(tickets.map(function (t) {
      return el('th', { 'class': 'r' + (t === 5000 ? ' plan' : ''), text: (t === 5000 ? 'PLAN ' : '') + fmtFull(t) });
    })));
    var body = shares.map(function (sh) {
      var cells = [el('td', { text: (sh * 100).toFixed(1) + '%' })];
      tickets.forEach(function (t) {
        var c = ticketControls();
        c.drop_share = sh;
        var e = econCalc(r, c, t);
        var live = Math.abs(sh - state.tshare) < 1e-9 && t === state.ticket;
        cells.push(el('td', { 'class': 'r num cell ' + e.verdict + (live ? ' live' : ''),
          onclick: function () { state.tshare = sh; state.ticket = t; render(); } }, fmtFull(e.net)));
      });
      return el('tr', null, cells);
    });
    return el('table', { 'class': 'grid' }, el('thead', null, head), el('tbody', null, body));
  }
  function benchList(r) {
    var e = econTicket(r);
    var sharefrac = state.ticket / (state.ticket + P.participation * r.tvl_usd);
    var tbill = state.ticket * 0.04 * (state.horizon_wk / 52);
    var dropIf = state.tshare * valueIf(r) * sharefrac;
    var cover = e.fees / (oddsOf(r) * valueIf(r) * sharefrac);
    function brow(a, b) { return el('div', { 'class': 'line' }, el('span', { text: a }), el('span', { text: b })); }
    return el('div', { 'class': 'bench' },
      el('h4', { text: 'BENCHMARKS' }),
      brow('Same ' + fmtFull(state.ticket) + ' in a 4% T-bill, ' + state.horizon_wk + ' weeks', fmtFull(tbill)),
      brow('Drop if a token does launch (odds not applied)', fmtFull(dropIf)),
      brow('Fees covered above a drop share of', (cover * 100).toFixed(1) + '%'),
      brow('FARM bar, at any ticket', 'net ≥ $' + P.bar_net + ' and $' + P.bar_hour + '/h, ahead of the T-bill'),
      brow('Exit if TVL prints below', fmtFull(r.tvl_usd / 2) + ' (−50% from the snapshot)'));
  }
  function verdictPanel(r) {
    var e = econTicket(r);
    var board = econOf(r, controls());
    var tbill = state.ticket * 0.04 * (state.horizon_wk / 52);
    var sentence = '<b>' + e.verdict + '</b>: ' + fmtFull(state.ticket) + ' for ' + state.horizon_wk + ' weeks buys a modelled drop of <b>' +
      fmtFull(e.drop) + '</b> for <b>' + fmtFull(e.fees) + '</b> of fees and ' + e.hours.toFixed(1) + ' h of work, a net of <b>' + fmtFull(e.net) +
      '</b> (<b>$' + e.perHour.toFixed(2) + '</b> an hour), against <b>' + fmtFull(tbill) + '</b> from the same money in a 4% T-bill. ' +
      'The board\u2019s printed plan (deposit ' + fmtFull(board.deposit) + ') nets ' + fmtFull(board.net) + ' and reads ' + board.verdict + '.';
    return el('section', { 'class': 'panel' },
      el('div', { 'class': 'p-head' },
        el('span', { 'class': 'p-title', text: 'FARM VERDICT — econOf()' }),
        el('span', { 'class': 'p-note', text: 'at a ' + fmtFull(state.ticket) + ' ticket · ' + (state.tshare * 100).toFixed(1) + '% drop share · ' + state.horizon_wk + ' weeks' })),
      el('div', { 'class': 'd-pad' },
        el('div', { 'class': 'vsent', html: sentence }),
        strip6([['At risk', fmtFull(state.ticket)], ['Fees, ' + state.horizon_wk + ' weeks', fmtFull(e.fees)],
          ['Modelled drop', fmtFull(e.drop)], ['Net of fees', fmtFull(e.net)],
          ['Hands-on', e.hours.toFixed(1) + ' h'], ['Net per hour', '$' + e.perHour.toFixed(2)]]),
        el('div', { 'class': 'gridlab', text: 'Net by drop share × ticket — pick a cell to re-price the plan' }),
        sensGrid(r),
        benchList(r)));
  }

  var PHASES = ['SETUP', 'VERIFY', 'CORE', 'CADENCE', 'HOLD', 'RECORD', 'VERDICT'];
  function parseStep(s) {
    var ci = s.indexOf(' Cost: ');
    if (ci < 0) return { text: s, cost: '—', time: '—' };
    var rest = s.slice(ci + 7);
    var ti = rest.indexOf('. Time: ');
    if (ti < 0) return { text: s.slice(0, ci), cost: rest, time: '—' };
    return { text: s.slice(0, ci), cost: rest.slice(0, ti), time: rest.slice(ti + 8).replace(/\.$/, '') };
  }
  // The model's step texts are written at the board's printed deposit (dep_max, $250); the
  // dossier prices at the reader's ticket, so each step is re-priced from econOf()'s figures
  // at that ticket (capital, closing drop / fees / net / $/h / verdict, exact gas from
  // row.gas_tx in place of the texts' per-chain gas ranges). No figure is typed in.
  function usd0(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function swapAmt(s, from, to) {
    return s.replace(new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![0-9,])', 'g'), to);
  }
  function exactGas(r, s) {
    var weeklyTxs = 1 + 0.25 * Math.min(3, Math.max(0, r.chains.length - 1));
    s = s.replace(/(?:(?:under|about) )?\$[0-9.]+(?: to \$[0-9.]+)? of (?:gas|fees) per transaction/g, '$' + r.gas_tx.toFixed(2) + ' of gas per transaction');
    s = s.replace(/(?:(?:under|about) )?\$[0-9.]+ a week of (?:gas|fees)/g, '$' + (weeklyTxs * r.gas_tx).toFixed(2) + ' a week of gas (' + weeklyTxs + ' tx × $' + r.gas_tx.toFixed(2) + ')');
    return s;
  }
  function rescaleStep(r, s, e, isLast) {
    var out = swapAmt(s, usd0(r.deposit_usd), fmtFull(state.ticket));
    if (isLast) {
      out = swapAmt(out, usd0(r.drop_usd), fmtFull(e.drop));
      out = swapAmt(out, usd0(r.fees_usd), fmtFull(e.fees));
      out = swapAmt(out, usd0(r.net_usd), fmtFull(e.net));
      out = swapAmt(out, '$' + r.per_hour.toFixed(2), '$' + e.perHour.toFixed(2));
      out = out.replace('The board\'s arithmetic for this plan:', 'This plan\u2019s arithmetic at the ' + fmtFull(state.ticket) + ' ticket:');
      out = swapAmt(out, 'the verdict is ' + r.verdict, 'the verdict is ' + e.verdict);
      out = swapAmt(out, 'over ' + P.horizon_wk + ' weeks', 'over ' + state.horizon_wk + ' weeks');
    }
    return exactGas(r, out);
  }
  function planPanel(r) {
    var e = econTicket(r);
    var tbill = state.ticket * 0.04 * (state.horizon_wk / 52);
    var body = r.farm_steps.map(function (s, i) {
      var p = parseStep(rescaleStep(r, s, e, i === r.farm_steps.length - 1));
      return el('tr', null,
        el('td', { 'class': 'num', text: String(i + 1) }),
        el('td', null, el('span', { 'class': 'phase', text: PHASES[i] || 'STEP' })),
        el('td', { 'class': 'stext', text: p.text }),
        el('td', { 'class': 'cost', text: p.cost }),
        el('td', { 'class': 'time', text: p.time }));
    });
    body.push(el('tr', { 'class': 'exit' },
      el('td', { 'class': 'num', text: String(r.farm_steps.length + 1) }),
      el('td', null, el('span', { 'class': 'phase exit', text: 'EXIT' })),
      el('td', { 'class': 'stext', text: 'Withdraw if TVL closes under ' + fmtFull(r.tvl_usd / 2) + ' for a week (−50% from the snapshot\u2019s ' + fmtFull(r.tvl_usd) + '), if withdrawals pause, or if the net at your ticket turns negative. Claim only from a link the protocol itself publishes, never from a message or a search ad.' }),
      el('td', { 'class': 'cost', text: '$' + r.gas_tx.toFixed(2) + ' of gas to withdraw' }),
      el('td', { 'class': 'time', text: '20 min' })));
    var budget = 'BUDGET · at the ' + fmtFull(state.ticket) + ' ticket: expected drop ' + fmtFull(e.drop) + ' − gas ' + fmtFull(e.gasFees) +
      ' − swap ' + fmtFull(e.swap) + ' − capital charge ' + fmtFull(e.capital) + ' = net ' + fmtFull(e.net) + ' · $' + e.perHour.toFixed(2) +
      '/h over ' + e.hours.toFixed(1) + ' h · the same ticket in a 4% T-bill pays ' + fmtFull(tbill) + '.';
    return el('section', { 'class': 'panel' },
      el('div', { 'class': 'p-head' },
        el('span', { 'class': 'p-title', text: 'FARM PLAN — ' + r.farm_steps.length + ' STEPS · ' + familyLabel(r).toUpperCase() }),
        el('span', { 'class': 'p-note', text: 'cost and time on every step · hold ' + r.hold_days + ' days' })),
      el('div', { 'class': 'd-pad' },
        el('table', { 'class': 'steps2' },
          el('colgroup', null, [20, 64, 190, 92, 54].map(function (w) { return el('col', { style: 'width:' + w + 'px' }); })),
          el('thead', null, el('tr', null, el('th', { text: '#' }), el('th', { text: 'PHASE' }), el('th', { text: 'STEP' }), el('th', { text: 'COST' }), el('th', { text: 'TIME' }))),
          el('tbody', null, body)),
        el('div', { 'class': 'budget', text: budget })));
  }

  function dossierPage() {
    var r = rowBySlug(state.selected);
    if (!r) return el('div');
    var board = econOf(r, controls());
    var listed = r.age_days === null ? 'unrecorded'
      : new Date(Date.parse(DATA.as_of + 'T00:00:00Z') - r.age_days * 86400000).toISOString().slice(0, 10);
    function fig(label, value) {
      return el('div', { 'class': 'fig' }, el('div', { 'class': 'fig-l', text: label }), el('div', { 'class': 'fig-v', text: value }));
    }
    var top = el('div', null,
      el('div', { 'class': 'crumb' },
        el('button', { 'class': 'btn', onclick: closeDossier }, '← Board'),
        el('span', { 'class': 'crumb-name', text: ' / ' + r.name })),
      el('div', { 'class': 'd-top' },
        el('div', { 'class': 'd-main' },
          el('div', { 'class': 'd-rank', text: '#' + r.rank + ' of ' + DATA.board_size + ' by implied value · rank ' + r.rank_lo + '–' + r.rank_hi + ' across bootstrap refits' }),
          el('h2', { 'class': 'd-name' }, r.name + ' ',
            el('span', { 'class': 'chip ' + (r.tier === 'watchlist' ? 'watch' : 'off'), text: r.tier === 'watchlist' ? 'Watchlist' : r.tier === 'off-list' ? 'Off-List' : 'Early' }),
            ' ', el('span', { 'class': 'verdict ' + board.verdict, text: board.verdict })),
          el('div', { 'class': 'd-chips', text: (r.category || 'Uncategorised') + ' · ' + (r.chains.join(', ') || '—') }),
          el('div', { 'class': 'figs' },
            fig('TVL', fmtFull(r.tvl_usd)), fig('7-day change', fmtPct(r.change_7d)),
            fig('Listed since', listed), fig('No-token age', fmtAge(r.age_days)))),
        el('div', { 'class': 'd-box' },
          el('div', { 'class': 'fig-l', text: 'IMPLIED VALUE — A MODEL ESTIMATE' }),
          el('div', { 'class': 'd-big', text: fmtFull(r.implied_value_usd) }),
          el('div', { 'class': 'd-sub' },
            fig('If a token launches', fmtFull(r.value_if_usd)),
            fig('Token odds', Math.round(r.odds * 100) + '%'),
            fig('Printed range (P25–P75)', fmtUsd(r.p25_usd) + ' – ' + fmtUsd(r.p75_usd))),
          el('div', { 'class': 'd-agree', text: (impliedOf(r) === r.implied_value_usd ? '✓ ' : '✗ ') + 'Recomputed in this browser: ' + (impliedOf(r) === r.implied_value_usd ? 'equals board.json' : 'differs from board.json') }))));
    var left = el('div', { 'class': 'd-col2' },
      el('section', { 'class': 'panel' },
        el('div', { 'class': 'p-head' },
          el('span', { 'class': 'p-title', text: 'HOW THE FIGURE IS BUILT' }),
          el('span', { 'class': 'p-note', text: 'valueIf() · oddsOf() · econOf()' })),
        el('div', { 'class': 'd-pad' }, buildTable(r))),
      el('section', { 'class': 'panel' },
        el('div', { 'class': 'p-head' },
          el('span', { 'class': 'p-title', text: 'NEAREST PRICED PEERS' }),
          el('span', { 'class': 'p-note', text: 'their tokens trade' })),
        el('div', { 'class': 'd-pad' }, peersTable(r),
          el('div', { 'class': 'notused', text: 'Held-out model: the value model refit without that peer (leave-one-out), so every estimate here is out-of-sample.' }))),
      el('section', { 'class': 'panel' },
        el('div', { 'class': 'p-head' },
          el('span', { 'class': 'p-title', text: 'THE MODEL, PICTURED' }),
          el('span', { 'class': 'p-note', text: 'this protocol marked' })),
        el('div', { 'class': 'd-pad' },
          el('div', { html: scatterSVG(472, 196, r.slug) }),
          el('div', { 'class': 'scatcap', text: 'Implied value against TVL: valueIf() curve and P25–P75 band · grey: ' + DATA.evidence.fit_n + ' traded tokens at their cap · coloured: the board at implied value' }))));
    var right = el('div', { 'class': 'd-col2' }, verdictPanel(r));
    return el('div', null, top, el('div', { 'class': 'd-grid2' }, left, right), planPanel(r));
  }

  var tableHost = el('div');
  function renderDynamic() {
    var econ = econCache();
    root.replaceChildren.apply(root, [renderControls(econ)]);
    renderTable();
  }
  function renderTable() {
    var econ = econCache();
    tableHost.replaceChildren.apply(tableHost, [state.view === 'live' ? liveTable() : boardTable(econ)]);
  }
  function footerEl() {
    return el('footer', { 'class': 'note', text: 'Implied value is this entry\u2019s own fitted claim from the sealed snapshot\u2019s figures — odds × value if it launches — never a prediction that a token will launch. Farm verdicts are scenarios at the stated controls, not advice.' });
  }
  function render() {
    if (state.view === 'dossier') {
      app.replaceChildren.apply(app, [headEl(), dossierPage(), footerEl()]);
      return;
    }
    var parts = cover();
    parts.push(root);
    parts.push(tableHost);
    parts.push(evidence());
    parts.push(footerEl());
    app.replaceChildren.apply(app, parts);
    renderDynamic();
  }
  var hash = window.location.hash || '';
  if (hash.indexOf('#dossier=') === 0) {
    var slug = decodeURIComponent(hash.slice(9));
    if (rowBySlug(slug)) { state.view = 'dossier'; state.selected = slug; }
  } else if (hash === '#farm') {
    state.verdict = 'FARM'; state.sort = 'perhour'; state.dir = -1;
  }
  render();
})();
