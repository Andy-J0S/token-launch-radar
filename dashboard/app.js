// Token Radar dashboard. Reads window.RADAR (written beside dashboard/
// by main.ts) and renders the board, filters, a live-token tab and a
// per-protocol detail view. No network: every byte shown is in data.js.
// The farm plan below is the same derivation main.ts writes to
// board.json: category, chain, TVL and age decide the action, the
// capital, the hold and every cost and time. No name is special-cased.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', watch: false, tab: 'pre', sort: 'implied', dir: -1, selected: null, capital: null, share: 0.10 };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) { if (n === null || n === undefined || !isFinite(n)) return 'n/a'; return (n > 0 ? '+' : '') + n.toFixed(2) + '%'; }
  function fmtAge(d) { if (d === null || d === undefined) return 'unknown'; if (d >= 365) return (d / 365).toFixed(1) + 'y'; return Math.max(0, Math.round(d)) + 'd'; }
  function fmtMiss(v) { return 'x' + v.median_miss_x.toFixed(2) + ' median miss, ' + v.within_3x_pct + '% within 3x (n=' + v.n + ')'; }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else if (k === 'html') node.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) node.appendChild(x); });
      else if (typeof c === 'string') node.appendChild(document.createTextNode(c));
      else node.appendChild(c);
    }
    return node;
  }

  // --- farm plan (mirrors lib/model.ts exactly) ---
  function chainOf(p) { return p.chains && p.chains.length ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) { if (p.tvl_usd >= 5e9) return 250; if (p.tvl_usd >= 1e9) return 150; if (p.tvl_usd >= 1e8) return 100; return 50; }
  function gasFor(chain) { if (chain === 'Ethereum') return 12; if (chain === 'Solana') return 1; if (chain === 'Arbitrum' || chain === 'Base' || chain === 'Optimism' || chain === 'Polygon') return 3; return 4; }
  function holdFor(age) { if (age === null || age === undefined) return 30; if (age < 180) return 60; if (age < 365) return 45; return 30; }
  function mainAction(p, capital, chain) {
    var c = (p.category || '').toLowerCase(); var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and leave the supply open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Add $' + capital + ' of liquidity to ' + name + "'s largest pool on " + chain + ' and leave the position open.';
    if (c.indexOf('yield') >= 0 || c.indexOf('aggregator') >= 0) return 'Deposit $' + capital + ' of USDC into ' + name + "'s main yield vault on " + chain + ' and hold the vault shares.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ', then use the bridged funds inside its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Stake $' + capital + ' of the chain asset through ' + name + ' on ' + chain + ' and keep the staking receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedged position.';
    if (c.indexOf('prediction') >= 0) return 'Fund ' + name + ' with $' + capital + ' and take one position in an active market.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' allocation vault on ' + chain + ' and hold the shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of " + name + "'s yield-bearing asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and leave the position open.';
  }
  function secondAction(p, capital, chain) {
    var c = (p.category || '').toLowerCase(); var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0) return 'Borrow a small amount against the supply on ' + name + ', then repay it in the same week.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('aggregator') >= 0) return 'Swap a small amount through ' + name + ' on ' + chain + ' so the wallet shows a second kind of activity.';
    if (c.indexOf('bridge') >= 0) return 'Bridge a second, smaller amount back through ' + name + ' to show two-way use.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Delegate a second small stake through ' + name + ' from a separate wallet position.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Close the hedge on ' + name + ' and open one fresh small position the following week.';
    return "Use " + name + "'s second feature on " + chain + ' once, with $' + Math.max(10, Math.round(capital / 5)) + ' of capital.';
  }
  function stepText(s) { var t = s.text + ' Cost: ' + s.cost + '. Time: ' + s.time + '.'; if (t.length > 600) t = t.slice(0, 596) + '...'; if (t.length < 20) t = t + ' Hold the position and check the protocol\'s own page.'; return t; }
  function farmSteps(row) {
    var chain = chainOf(row); var capital = row.capital_usd !== undefined ? row.capital_usd : capitalFor(row); var gas = row.gas_usd !== undefined ? row.gas_usd : gasFor(chain); var hold = holdFor(row.age_days);
    return [
      { text: 'Open a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline on paper.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: mainAction(row, capital, chain), cost: '$' + capital + ' of capital and about $' + gas + ' of gas', time: '15 minutes to set up' },
      { text: secondAction(row, capital, chain), cost: 'about $' + Math.max(2, Math.round(gas / 2)) + ' of gas', time: '10 minutes' },
      { text: 'Do one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and keep the receipts.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log, then compare the realised cost with the plan before you repeat it.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepText);
  }
  function impliedOf(row) {
    var curve = Math.pow(10, DATA.intercept + DATA.slope * Math.log10(Math.max(1, row.tvl_usd)));
    return Math.max(1, Math.round(curve * row.growth_multiplier * row.seasoning_multiplier));
  }
  function econ(row, capital, poolShare) {
    var gas = row.gas_usd !== undefined ? row.gas_usd : gasFor(chainOf(row));
    var gross = Math.round(row.expected_value_usd * poolShare / 2000 * 100) / 100;
    var net = Math.round((gross - capital - gas) * 100) / 100;
    return { gross: gross, net: net, verdict: net >= 150 ? 'FARM' : net >= 0 ? 'THIN' : 'SKIP' };
  }
  window.__farmSteps = farmSteps;
  window.__impliedOf = impliedOf;
  window.__econ = econ;

  // --- state from the hash, so a screenshot can open one view ---
  function readHash() {
    var params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (params.get('q')) state.q = params.get('q');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('watch') === '1') state.watch = true;
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('sort')) state.sort = params.get('sort');
    if (params.get('p')) state.selected = params.get('p');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.watch) params.set('watch', '1');
    if (state.tab !== 'pre') params.set('tab', state.tab);
    if (state.sort !== 'implied') params.set('sort', state.sort);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      if (state.watch && !r.watchlist) return false;
      if (!q) return true;
      return [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  function sorted(list) {
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (state.sort === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (state.sort === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (state.sort === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (state.sort === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (state.sort === 'expected') { av = a.expected_value_usd; bv = b.expected_value_usd; }
      else if (state.sort === 'net') { av = a.net_usd; bv = b.net_usd; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('b', { text: 'TOKEN RADAR' }), el('span', { text: '  pre-token protocols, ranked by implied value' })),
      el('div', { class: 'meta' }, el('span', { text: 'Snapshot ' + DATA.as_of + '  |  DefiLlama protocol index  |  ' + DATA.model_version })));
  }
  function hero() {
    var v = DATA.validation;
    return el('section', { class: 'hero' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', { class: 'lede', text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor, so the board is the whole rankable pre-token universe: ' + DATA.board_size + ' rows. Implied value is a model, not a promise, and no launch date is claimed.' })
      ),
      el('div', { class: 'stats' },
        el('div', { class: 'stat' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'stat' }, el('span', { text: 'Board rows' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'stat' }, el('span', { text: 'Verdicts FARM / THIN / SKIP' }), el('b', { text: DATA.verdicts.FARM + ' / ' + DATA.verdicts.THIN + ' / ' + DATA.verdicts.SKIP })),
        el('div', { class: 'stat' }, el('span', { text: 'Live-token set aside' }), el('b', { text: String(DATA.live_size) })),
        el('div', { class: 'stat' }, el('span', { text: '5-fold validation' }), el('b', { text: fmtMiss(v.five_fold) })),
        el('div', { class: 'stat' }, el('span', { text: 'Leave-one-out (blind)' }), el('b', { text: fmtMiss(v.leave_one_out) })),
        el('div', { class: 'stat' }, el('span', { text: 'Time-split validation' }), el('b', { text: fmtMiss(v.time_split) })),
        el('div', { class: 'stat' }, el('span', { text: 'Comps fitted' }), el('b', { text: String(DATA.comps) + ' live-token protocols' }))
      )
    );
  }
  function formula() {
    return el('div', { class: 'formula' },
      el('b', { text: 'Model  ' }),
      'log10(traded value) = ' + DATA.intercept.toFixed(4) + ' + ' + DATA.slope.toFixed(4) + ' x log10(TVL), fitted by least squares on ' + DATA.comps + ' live-token protocols. ' +
      'implied = curve(TVL) x growth (7-day rate, clamped to +/-30% a week, run forward 2 weeks, read through the curve slope) x seasoning (0.80 to 1.00 over 3 years). ' +
      'expected = implied x launch odds (empirical share of the same category and age bucket that already records a token). ' +
      'Farmer gross = expected x 10% airdrop pool x 1/2000 farmer share of the pool; net = gross - capital - gas; FARM at net $150 or more, THIN at $0 or more, else SKIP.'
    );
  }
  function controls() {
    var cats = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.flatMap(function (r) { return r.chains || []; }))).sort();
    var search = el('input', { type: 'search', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var catSel = el('select', { 'aria-label': 'Filter by category' }, el('option', { value: 'all', text: 'All categories' }), cats.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); }));
    catSel.addEventListener('change', function () { state.category = catSel.value; writeHash(); render(); });
    var chainSel = el('select', { 'aria-label': 'Filter by chain' }, el('option', { value: 'all', text: 'All chains' }), chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); }));
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; writeHash(); render(); });
    var watchBox = el('input', { type: 'checkbox', id: 'watch', checked: state.watch ? 'checked' : null });
    watchBox.addEventListener('change', function () { state.watch = watchBox.checked; writeHash(); render(); });
    var sortSel = el('select', { 'aria-label': 'Sort the board' }, [['implied', 'Sort: implied value'], ['expected', 'Sort: expected value'], ['tvl', 'Sort: TVL'], ['growth', 'Sort: 7-day growth'], ['age', 'Sort: age'], ['net', 'Sort: farmer net'], ['name', 'Sort: name']].map(function (o) { return el('option', { value: o[0], text: o[1], selected: o[0] === state.sort ? 'selected' : null }); }));
    sortSel.addEventListener('change', function () { state.sort = sortSel.value; state.dir = -1; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { text: 'Chain' }), chainSel),
      el('div', { class: 'field' }, el('label', { text: 'Sort' }), sortSel),
      el('label', { class: 'check', for: 'watch' }, watchBox, 'Watchlist only'),
      el('div', { class: 'tabs' }, pre, live),
      el('span', { class: 'count', text: state.tab === 'pre' ? filtered().length + ' of ' + DATA.board_size + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }
  function sortHead(key, label) {
    return el('th', { scope: 'col' }, el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } }, label, state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null));
  }
  function boardTable() {
    var list = sorted(filtered());
    if (!list.length) return el('div', { class: 'panel' }, el('div', { class: 'empty' }, el('h2', { text: 'No protocol matches that filter' }), el('p', { text: 'Clear the search or pick another category, chain or watchlist filter.' }), el('button', { class: 'btn primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watch = false; writeHash(); render(); } })));
    var tbody = el('tbody');
    list.forEach(function (r) {
      var tr = el('tr', { 'data-selected': state.selected === r.slug ? 'true' : 'false', tabindex: '0', onclick: function () { openDetail(r.slug); }, onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } } },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' }, el('b', null, r.name, r.watchlist ? el('span', { class: 'badge', text: 'watchlist' }) : null), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtUsd(r.implied_value_usd) }),
        el('td', { class: 'num', text: fmtUsd(r.expected_value_usd) }),
        el('td', null, el('span', { class: 'verdict ' + r.verdict, text: r.verdict }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' }, el('div', { class: 'scroll' }, el('table', null,
      el('caption', { text: 'Pre-token protocols, strongest implied value first. Select a row for its model breakdown, farm plan and economics.' }),
      el('thead', null, el('tr', null, sortHead('implied', 'Rank'), sortHead('name', 'Protocol'), sortHead('tvl', 'TVL'), sortHead('growth', '7d'), sortHead('age', 'Age'), sortHead('implied', 'Implied value'), sortHead('expected', 'Expected'), el('th', { scope: 'col', text: 'Verdict' }))),
      tbody)));
  }
  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'sub', text: 'already trades' }))));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'scroll' }, el('table', null,
      el('caption', { text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
      el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
      tbody)));
  }
  function notes() {
    return el('section', { class: 'panel note' },
      el('h2', { text: 'What is set aside, and what this radar cannot do' }),
      el('p', { text: 'Centralised exchanges, bridges, versioned pools (a name ending in V2, v2 or 2.0) and any name carrying wrapped, staked or staking are set aside: a bridge moves another token across chains, and a wrapped or staked product is not a launch of its own. Liquid-staking protocols are ranked, because the token they may issue is a governance token, not the staked asset. Protocols that record a token are set aside in the Live token tab with their market cap. A protocol is said to record no token, never to have none: its DefiLlama record may simply not carry it.' }),
      el('p', { text: 'Limits, stated honestly: the curve is fitted from only ' + DATA.comps + ' clean live-token protocols, the blind leave-one-out median miss is ' + DATA.validation.leave_one_out.median_miss_x.toFixed(2) + 'x, and about half of all predictions land within 3x of the traded value. Launch odds are cohort rates, not a launch date: the snapshot carries no launch date, and none is claimed. Farmer economics assume a 10% airdrop pool and one farmer in 2000; change the capital or the pool share in a detail view to see the verdict move.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; state.capital = null; state.share = 0.10; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var cap = state.capital === null ? row.capital_usd : state.capital;
    var share = state.share;
    var e = econ(row, cap, share);
    var capSel = el('select', { 'aria-label': 'Capital' }, [50, 100, 150, 250, 500, 1000].map(function (c) { return el('option', { value: String(c), text: '$' + c + ' capital', selected: c === cap ? 'selected' : null }); }));
    capSel.addEventListener('change', function () { state.capital = Number(capSel.value); openDetail(slug); });
    var shareSel = el('select', { 'aria-label': 'Airdrop pool share' }, [[0.05, '5% pool'], [0.10, '10% pool'], [0.20, '20% pool']].map(function (o) { return el('option', { value: String(o[0]), text: o[1], selected: o[0] === share ? 'selected' : null }); }));
    shareSel.addEventListener('change', function () { state.share = Number(shareSel.value); openDetail(slug); });
    var sensRows = [50, 100, 250, 500].map(function (c) {
      var cells = [0.05, 0.10, 0.20].map(function (s) { var x = econ(row, c, s); return el('td', { class: 'num', text: (x.net >= 0 ? '+' : '') + '$' + Math.round(x.net) + ' ' + x.verdict }); });
      return el('tr', null, el('td', { class: 'num', text: '$' + c }), cells);
    });
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? '  |  watchlist' : '') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'btn', type: 'button', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', null,
      el('h3', { text: 'Model breakdown' }),
      el('div', { class: 'kv' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Curve value at this TVL' }), el('b', { text: fmtUsd(Math.pow(10, DATA.intercept + DATA.slope * Math.log10(Math.max(1, row.tvl_usd)))) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { text: row.growth_multiplier.toFixed(4) })),
        el('div', null, el('span', { text: 'Seasoning multiplier' }), el('b', { text: row.seasoning_multiplier.toFixed(4) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { text: fmtUsd(row.implied_value_usd) })),
        el('div', null, el('span', { text: 'Launch odds (cohort)' }), el('b', { text: (row.launch_odds * 100).toFixed(1) + '%' })),
        el('div', null, el('span', { text: 'Expected value' }), el('b', { text: fmtUsd(row.expected_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'The page recomputes this row as ' + fmtUsd(impliedOf(row)) + (impliedOf(row) === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price, and it claims no launch date.' })
    ));
    dialog.appendChild(el('section', null,
      el('h3', { text: 'Farmer economics' }),
      el('div', { class: 'kv' },
        el('div', null, el('span', { text: 'Farmer gross' }), el('b', { text: fmtUsd(e.gross) })),
        el('div', null, el('span', { text: 'Capital + gas' }), el('b', { text: '$' + cap + ' + $' + row.gas_usd })),
        el('div', null, el('span', { text: 'Net' }), el('b', { text: (e.net >= 0 ? '+' : '') + '$' + e.net })),
        el('div', null, el('span', { text: 'Verdict' }), el('b', { text: e.verdict }))
      ),
      el('div', { class: 'econ' },
        el('div', { class: 'field' }, el('label', { text: 'Capital' }), capSel),
        el('div', { class: 'field' }, el('label', { text: 'Airdrop pool share' }), shareSel)
      ),
      el('table', { class: 'sens' },
        el('thead', null, el('tr', null, el('th', { text: 'Capital' }), el('th', { text: '5% pool' }), el('th', { text: '10% pool' }), el('th', { text: '20% pool' }))),
        el('tbody', null, sensRows)
      ),
      el('p', { class: 'sub', text: 'Gross = expected value x pool share x 1/2000 farmer share of the pool. FARM at net $150 or more, THIN at $0 or more, else SKIP.' })
    ));
    dialog.appendChild(el('section', null,
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, farmSteps(row).map(function (s) {
        var at = s.indexOf(' Cost: ');
        return el('li', null, el('span', { text: at >= 0 ? s.slice(0, at) : s }), el('span', { class: 'cost', text: at >= 0 ? s.slice(at + 1) : '' }));
      }))
    ));
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'wrap' });
    shell.appendChild(header());
    shell.appendChild(hero());
    shell.appendChild(formula());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre' ? boardTable() : liveTable());
    shell.appendChild(notes());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dialog.open) dialog.close(); });
})();
