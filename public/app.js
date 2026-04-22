const state = {
  universe: [],
  themes: {},
  currentTicker: null,
  data: null,
  chart: null,
  notes: JSON.parse(localStorage.getItem('dxlNotes') || '{}'),
  portfolio: {}
};

const fmtUSD = (n) => (Number.isFinite(n) ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(n) : 'N/A');
const pct = (n) => (Number.isFinite(n) ? `${n.toFixed(2)}%` : 'N/A');
const mean = (arr) => arr.reduce((a, b) => a + b, 0) / (arr.length || 1);

function rolling(values, period, calc) {
  const out = Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i += 1) {
    const window = values.slice(i - period + 1, i + 1);
    out[i] = calc(window);
  }
  return out;
}

function stdev(arr) {
  const m = mean(arr);
  return Math.sqrt(mean(arr.map((x) => (x - m) ** 2)));
}

function sma(values, period) { return rolling(values, period, mean); }

function bollinger(closes, period = 20) {
  const mid = sma(closes, period);
  const upper = Array(closes.length).fill(null);
  const lower = Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i += 1) {
    const win = closes.slice(i - period + 1, i + 1);
    const s = stdev(win);
    upper[i] = mid[i] + 2 * s;
    lower[i] = mid[i] - 2 * s;
  }
  return { mid, upper, lower };
}

function atr(rows, period = 14) {
  const tr = rows.map((r, i) => {
    if (i === 0) return r.high - r.low;
    const prevClose = rows[i - 1].close;
    return Math.max(r.high - r.low, Math.abs(r.high - prevClose), Math.abs(r.low - prevClose));
  });
  return sma(tr, period);
}

function anchorIndex(rows, mode, manualDate) {
  if (mode === 'manual' && manualDate) {
    const idx = rows.findIndex((r) => r.date >= manualDate);
    return idx >= 0 ? idx : 0;
  }
  if (mode === 'high') return rows.findIndex((r) => r.high === Math.max(...rows.map((x) => x.high)));
  if (mode === 'earnings') return Math.max(0, rows.length - 63);
  return rows.findIndex((r) => r.low === Math.min(...rows.map((x) => x.low)));
}

function anchoredVWAP(rows, idx) {
  const out = Array(rows.length).fill(null);
  let pv = 0;
  let vv = 0;
  for (let i = idx; i < rows.length; i += 1) {
    const tp = (rows[i].high + rows[i].low + rows[i].close) / 3;
    pv += tp * rows[i].volume;
    vv += rows[i].volume;
    out[i] = vv ? pv / vv : null;
  }
  return out;
}

function weeklySma(rows, weeks = 10) {
  const weekly = [];
  for (let i = 4; i < rows.length; i += 5) weekly.push(rows[i].close);
  const w = sma(weekly, weeks);
  return w[w.length - 1] || null;
}

function computeSignal(last, indicators) {
  const isLowVol = indicators.atrPct < 4;
  const nearLowerBB = last.close <= indicators.bb.lower.at(-1) * 1.015;
  const vwapConfluence = Math.abs(last.close - indicators.vwap.at(-1)) / last.close < 0.015;
  const reclaim = last.close > indicators.vwap.at(-1) && last.close > indicators.sma20.at(-1);
  const extended = last.close > indicators.bb.upper.at(-1) * 1.02;

  if (nearLowerBB && vwapConfluence && isLowVol) return 'A+';
  if (reclaim) return 'A';
  if (extended) return 'C';
  return 'B';
}

function scenarioAnalysis(price, atrPct) {
  const volAdj = Math.max(0.08, atrPct / 100);
  const bear = price * (1 - (0.25 + volAdj));
  const base = price * (1 + 0.12);
  const bull = price * (1 + (0.65 - volAdj));
  const probs = { bear: 0.25, base: 0.5, bull: 0.25 };
  const asymmetry = ((bull - price) * probs.bull) / ((price - bear) * probs.bear);
  return {
    bear: { price: bear, p: probs.bear, ret: (bear / price - 1) * 100 },
    base: { price: base, p: probs.base, ret: (base / price - 1) * 100 },
    bull: { price: bull, p: probs.bull, ret: (bull / price - 1) * 100 },
    asymmetry
  };
}

function randn() {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function monteCarlo(currentPrice, n = 1200) {
  let loss30 = 0, x2 = 0, x5 = 0;
  for (let i = 0; i < n; i += 1) {
    const growth = 0.14 + randn() * 0.18;
    const margin = 0.15 + randn() * 0.09;
    const multiple = 1 + randn() * 0.35;
    const future = currentPrice * (1 + growth) * (1 + margin) * multiple;
    const ret = future / currentPrice - 1;
    if (ret <= -0.3) loss30 += 1;
    if (ret >= 1.0) x2 += 1;
    if (ret >= 4.0) x5 += 1;
  }
  return {
    loss30: (loss30 / n) * 100,
    x2: (x2 / n) * 100,
    x5: (x5 / n) * 100,
    n
  };
}

function reverseDcf(price, marketCap) {
  const fcfYield = marketCap ? (price / (marketCap / 1e9)) : 0.8;
  const impliedGrowth = Math.max(-5, Math.min(55, (fcfYield - 1.5) * 8));
  const impliedMargin = Math.max(3, Math.min(45, 10 + impliedGrowth * 0.45));
  let interpretation = 'Market pricing moderate growth.';
  if (impliedGrowth < 4) interpretation = 'Market pricing near-zero growth.';
  if (impliedGrowth > 30) interpretation = 'Market pricing aggressive growth assumptions.';
  return { impliedGrowth, impliedMargin, interpretation };
}

function multibaggerFlags(dataset, quote) {
  const revProxy = dataset.rows.at(-1).close / dataset.rows[Math.max(0, dataset.rows.length - 252)]?.close;
  const opLev = revProxy > 1.2 && (quote.trailingPE || 0) > (quote.forwardPE || 0);
  const rerating = revProxy > 1.15 && (quote.trailingPE || 0) < 25;
  const hiddenMonopoly = (quote.trailingPE || 0) > 0 && (quote.trailingPE || 0) < 30 && revProxy > 1.1;
  const insider = 'Data pending (manual check required)';
  return { opLev, rerating, hiddenMonopoly, insider };
}

function valueTrap(quote, indicators) {
  const debtProxy = (quote.marketCap || 0) < 1e9 ? 'Elevated funding risk' : 'Normal';
  const marginTrend = quote.forwardPE && quote.trailingPE ? (quote.forwardPE > quote.trailingPE ? 'Declining margin expectation' : 'Stable/Improving') : 'Unknown';
  const hype = indicators.signal === 'C' && indicators.atrPct > 7 ? 'High hype/volatility risk' : 'Contained';
  return { debtProxy, marginTrend, hype };
}

function decisionTest(indicators, scenario, trap) {
  const buy = indicators.signal === 'A+' || (indicators.signal === 'A' && scenario.asymmetry > 1.6 && trap.hype === 'Contained');
  return buy
    ? 'YES — setup passes discipline filters (signal + asymmetry + risk controls).'
    : 'NO — wait for better entry or invalidated risk/reward; avoid narrative bias.';
}

function setTabs() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(btn.dataset.tab).classList.add('active');
    });
  });
}

async function loadUniverse() {
  const res = await fetch('/api/universe');
  const json = await res.json();
  state.universe = json.universe;
  state.themes = json.themes;
  const sel = document.getElementById('tickerSelect');
  sel.innerHTML = state.universe.map((t) => `<option value="${t}">${t}</option>`).join('');
  state.currentTicker = state.universe[0];
  sel.value = state.currentTicker;
}

function populateThemeBoard() {
  const board = document.getElementById('themeBoard');
  board.innerHTML = Object.entries(state.themes).map(([theme, list]) => {
    const stage = theme === 'ai' ? 'Early-Mid acceleration' : theme === 'space' ? 'Early adoption' : 'Mid adoption';
    return `<div class="card"><h3>${theme.toUpperCase()}</h3><div class="small">Adoption stage: ${stage}</div><div class="small">Second-order plays: ${list.slice(0,4).join(', ')}</div></div>`;
  }).join('');
}

function drawChart(rows, indicators) {
  const ctx = document.getElementById('priceChart');
  const labels = rows.map((r) => r.date);
  const datasets = [
    { type: 'candlestick', label: 'Price', data: rows.map((r) => ({ x: r.date, o: r.open, h: r.high, l: r.low, c: r.close })) }
  ];
  if (document.getElementById('showBB').checked) {
    datasets.push({ type: 'line', label: 'BB Upper', data: labels.map((x, i) => ({ x, y: indicators.bb.upper[i] })), borderColor: '#f59e0b', pointRadius: 0 });
    datasets.push({ type: 'line', label: 'BB Lower', data: labels.map((x, i) => ({ x, y: indicators.bb.lower[i] })), borderColor: '#f59e0b', pointRadius: 0 });
  }
  if (document.getElementById('showSMA20').checked) datasets.push({ type: 'line', label: 'SMA20', data: labels.map((x, i) => ({ x, y: indicators.sma20[i] })), borderColor: '#06b6d4', pointRadius: 0 });
  if (document.getElementById('showSMA50').checked) datasets.push({ type: 'line', label: 'SMA50', data: labels.map((x, i) => ({ x, y: indicators.sma50[i] })), borderColor: '#22c55e', pointRadius: 0 });
  if (document.getElementById('showSMA200').checked) datasets.push({ type: 'line', label: 'SMA200', data: labels.map((x, i) => ({ x, y: indicators.sma200[i] })), borderColor: '#a78bfa', pointRadius: 0 });
  if (document.getElementById('showVWAP').checked) datasets.push({ type: 'line', label: 'Anchored VWAP', data: labels.map((x, i) => ({ x, y: indicators.vwap[i] })), borderColor: '#fb7185', pointRadius: 0 });

  if (state.chart) state.chart.destroy();
  state.chart = new Chart(ctx, {
    data: { datasets },
    options: {
      parsing: false,
      animation: false,
      plugins: { legend: { labels: { color: '#fff' } } },
      scales: {
        x: { type: 'time', ticks: { color: '#9aa4bf' }, grid: { color: '#22304b' } },
        y: { ticks: { color: '#9aa4bf' }, grid: { color: '#22304b' } }
      }
    }
  });
}

function renderCard(dataset, indicators, scenario, trap, multi, dcf) {
  const last = dataset.rows.at(-1);
  const ath = Math.max(...dataset.rows.map((r) => r.high));
  const fromAth = ((last.close / ath) - 1) * 100;
  const stop = last.close - (indicators.atr.at(-1) || 0) * 1.5;
  const risk = indicators.atrPct > 7 ? 'High' : indicators.atrPct > 4 ? 'Medium' : 'Low';
  const signalClass = indicators.signal === 'A+' ? 'good' : indicators.signal === 'A' || indicators.signal === 'B' ? 'warn' : 'bad';

  document.getElementById('stockCard').innerHTML = `
    <div class="metric-row"><span>Ticker</span><span>${dataset.ticker}</span></div>
    <div class="metric-row"><span>Current price</span><span>${fmtUSD(last.close)}</span></div>
    <div class="metric-row"><span>% from ATH</span><span>${pct(fromAth)}</span></div>
    <div class="metric-row"><span>Technical signal</span><span class="tag ${signalClass}">${indicators.signal}</span></div>
    <div class="metric-row"><span>Entry zone</span><span>${fmtUSD(indicators.entryLow)} - ${fmtUSD(indicators.entryHigh)}</span></div>
    <div class="metric-row"><span>Stop loss</span><span>${fmtUSD(stop)}</span></div>
    <div class="metric-row"><span>Risk level</span><span>${risk}</span></div>
    <details>
      <summary>Full technical breakdown</summary>
      <div class="metric-row"><span>SMA20 / 50 / 200</span><span>${fmtUSD(indicators.sma20.at(-1))} / ${fmtUSD(indicators.sma50.at(-1))} / ${fmtUSD(indicators.sma200.at(-1))}</span></div>
      <div class="metric-row"><span>Weekly SMA(10w)</span><span>${fmtUSD(indicators.weekly)}</span></div>
      <div class="metric-row"><span>ATR%</span><span>${pct(indicators.atrPct)}</span></div>
      <div class="metric-row"><span>Anchored VWAP</span><span>${fmtUSD(indicators.vwap.at(-1))}</span></div>
      <div class="metric-row"><span>Asymmetry score</span><span>${scenario.asymmetry.toFixed(2)}</span></div>
      <div class="metric-row"><span>Reverse DCF</span><span>${dcf.interpretation}</span></div>
      <div class="metric-row"><span>Trap Check</span><span>${trap.hype}</span></div>
      <div class="metric-row"><span>Multi-Bagger</span><span>${multi.opLev || multi.rerating || multi.hiddenMonopoly ? 'Potential' : 'Unclear'}</span></div>
    </details>
    <label class="small">Analyst notes</label>
    <textarea id="stockNotes">${state.notes[dataset.ticker] || ''}</textarea>
  `;

  document.getElementById('stockNotes').addEventListener('input', (e) => {
    state.notes[dataset.ticker] = e.target.value;
    localStorage.setItem('dxlNotes', JSON.stringify(state.notes));
  });
}

function renderScenario(scenario) {
  document.getElementById('scenarioTable').innerHTML = `
    <table>
      <thead><tr><th>Case</th><th>Price</th><th>Probability</th><th>Return</th></tr></thead>
      <tbody>
        <tr><td>Bear</td><td>${fmtUSD(scenario.bear.price)}</td><td>${pct(scenario.bear.p * 100)}</td><td>${pct(scenario.bear.ret)}</td></tr>
        <tr><td>Base</td><td>${fmtUSD(scenario.base.price)}</td><td>${pct(scenario.base.p * 100)}</td><td>${pct(scenario.base.ret)}</td></tr>
        <tr><td>Bull</td><td>${fmtUSD(scenario.bull.price)}</td><td>${pct(scenario.bull.p * 100)}</td><td>${pct(scenario.bull.ret)}</td></tr>
      </tbody>
    </table>
    <div class="small">Asymmetry Score: ${scenario.asymmetry.toFixed(2)}</div>
  `;
}

function renderMonte(m) {
  document.getElementById('monteCarloOutput').innerHTML = `
    <div class="metric-row"><span>Simulations</span><span>${m.n}</span></div>
    <div class="metric-row"><span>Probability loss >30%</span><span>${pct(m.loss30)}</span></div>
    <div class="metric-row"><span>Probability 2x return</span><span>${pct(m.x2)}</span></div>
    <div class="metric-row"><span>Probability 5x return</span><span>${pct(m.x5)}</span></div>
  `;
}

function renderDcf(d) {
  document.getElementById('reverseDcf').innerHTML = `
    <div class="metric-row"><span>Implied growth</span><span>${pct(d.impliedGrowth)}</span></div>
    <div class="metric-row"><span>Implied margin</span><span>${pct(d.impliedMargin)}</span></div>
    <div class="small">${d.interpretation}</div>
  `;
}

function renderMultibagger(m) {
  document.getElementById('multibagger').innerHTML = `
    <div class="metric-row"><span>Operating leverage (J-curve)</span><span>${m.opLev ? 'Yes' : 'No'}</span></div>
    <div class="metric-row"><span>Re-rating potential</span><span>${m.rerating ? 'Yes' : 'No'}</span></div>
    <div class="metric-row"><span>Hidden monopoly proxy</span><span>${m.hiddenMonopoly ? 'Yes' : 'No'}</span></div>
    <div class="metric-row"><span>Insider signal</span><span>${m.insider}</span></div>
  `;
}

function renderValueTrap(v) {
  document.getElementById('valueTrap').innerHTML = `
    <div class="metric-row"><span>Debt levels</span><span>${v.debtProxy}</span></div>
    <div class="metric-row"><span>Margins</span><span>${v.marginTrend}</span></div>
    <div class="metric-row"><span>Hype vs fundamentals</span><span>${v.hype}</span></div>
  `;
}

function renderDecision(text) {
  document.getElementById('decisionTest').innerHTML = `<p>${text}</p>`;
}

function renderSignalsTable(indicators, scenario) {
  const signalTable = document.getElementById('signalsTable');
  const rows = Object.entries(state.portfolio).map(([ticker, alloc]) => {
    const sig = ticker === state.currentTicker ? indicators.signal : 'N/A';
    return `<tr><td>${ticker}</td><td>${alloc.toFixed(1)}%</td><td>${sig}</td><td>${ticker === state.currentTicker ? scenario.asymmetry.toFixed(2) : 'N/A'}</td></tr>`;
  }).join('');
  signalTable.innerHTML = `<thead><tr><th>Ticker</th><th>Allocation</th><th>Signal</th><th>Asymmetry</th></tr></thead><tbody>${rows}</tbody>`;
}

function renderPortfolio(indicators) {
  const tbl = document.getElementById('portfolioTable');
  if (!Object.keys(state.portfolio).length) {
    state.portfolio = { [state.currentTicker]: 100 };
  }
  tbl.innerHTML = `<thead><tr><th>Ticker</th><th>Allocation</th><th>Theme</th><th>Risk Concentration</th></tr></thead><tbody>${Object.entries(state.portfolio).map(([t,a]) => {
  const theme = Object.entries(state.themes).find(([, list]) => list.includes(t))?.[0] || 'core';
  const risk = indicators.signal === 'C' && t === state.currentTicker ? 'Elevated' : 'Normal';
  return `<tr><td>${t}</td><td>${a.toFixed(1)}%</td><td>${theme}</td><td>${risk}</td></tr>`;
}).join('')}</tbody>`;
}

function recomputeAndRender() {
  const rows = state.data.rows;
  const closes = rows.map((r) => r.close);
  const sma20 = sma(closes, 20);
  const sma50 = sma(closes, 50);
  const sma200 = sma(closes, 200);
  const bb = bollinger(closes, 20);
  const a = atr(rows, 14);
  const idx = anchorIndex(rows, document.getElementById('anchorMode').value, document.getElementById('manualAnchorDate').value);
  const vwap = anchoredVWAP(rows, idx);

  const last = rows.at(-1);
  const atrLast = a.at(-1) || 0;
  const atrPct = atrLast / last.close * 100;
  const indicators = {
    sma20, sma50, sma200, bb, atr: a, atrPct,
    vwap, weekly: weeklySma(rows, 10),
    entryLow: Math.min(bb.lower.at(-1) || last.close, vwap.at(-1) || last.close),
    entryHigh: Math.max(bb.lower.at(-1) || last.close, vwap.at(-1) || last.close) * 1.02
  };
  indicators.signal = computeSignal(last, indicators);

  const scenario = scenarioAnalysis(last.close, atrPct);
  const monte = monteCarlo(last.close);
  const dcf = reverseDcf(last.close, state.data.marketCap);
  const multi = multibaggerFlags(state.data, state.data);
  const trap = valueTrap(state.data, indicators);
  const decision = decisionTest(indicators, scenario, trap);

  drawChart(rows, indicators);
  renderCard(state.data, indicators, scenario, trap, multi, dcf);
  renderScenario(scenario);
  renderMonte(monte);
  renderDcf(dcf);
  renderMultibagger(multi);
  renderValueTrap(trap);
  renderDecision(decision);
  renderPortfolio(indicators);
  renderSignalsTable(indicators, scenario);
}

async function loadTicker(ticker) {
  const tfMap = { '6mo': '6mo', '1y': '1y', '2y': '2y', '5y': '5y' };
  const range = tfMap[document.getElementById('timeframeSelect').value] || '1y';
  const res = await fetch(`/api/stocks/${ticker}?range=${range}&interval=1d`);
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  state.currentTicker = ticker;
  state.data = data;
  recomputeAndRender();
}

function setupEvents() {
  document.getElementById('tickerSelect').addEventListener('change', (e) => loadTicker(e.target.value));
  document.getElementById('timeframeSelect').addEventListener('change', () => loadTicker(state.currentTicker));
  document.querySelectorAll('#showBB,#showSMA20,#showSMA50,#showSMA200,#showVWAP,#anchorMode,#manualAnchorDate').forEach((el) => {
    el.addEventListener('change', () => recomputeAndRender());
  });
  document.getElementById('addTickerBtn').addEventListener('click', () => {
    const t = document.getElementById('newTickerInput').value.toUpperCase().trim();
    if (!t) return;
    if (!state.universe.includes(t)) {
      state.universe.push(t);
      const opt = document.createElement('option');
      opt.value = t;
      opt.textContent = t;
      document.getElementById('tickerSelect').appendChild(opt);
    }
    document.getElementById('tickerSelect').value = t;
    loadTicker(t);
  });
  document.getElementById('rebalanceBtn').addEventListener('click', () => {
    const keys = Object.keys(state.portfolio);
    if (!keys.includes(state.currentTicker)) keys.push(state.currentTicker);
    const w = 100 / keys.length;
    state.portfolio = Object.fromEntries(keys.map((k) => [k, w]));
    recomputeAndRender();
  });
}

async function init() {
  setTabs();
  await loadUniverse();
  populateThemeBoard();
  setupEvents();
  await loadTicker(state.currentTicker);
}

init().catch((e) => {
  document.body.innerHTML = `<pre style="color:#f87171;padding:1rem;">Fatal error: ${e.message}</pre>`;
});
