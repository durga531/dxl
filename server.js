const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;

const UNIVERSE = [
  'NVO','NKE','SE','TEAM','CELH','NOW','CRM','ADBE','ELF',
  'CRDO','COHR','AAOI','AEHR','SMTC','POET','SIVE','IQE','SOI','ALRIB','LPK','AXTI','LWLG',
  'FLNC','OKLO','SMR','NVTS','BE','CEG',
  'PLTR','BBAI','AVAV','KTOS','ONDS','OSS','HII','MP',
  'RKLB','ASTS','SATL','SPIR','BKSY','LUNR','RDW','SIDU',
  'QS','SOUN','VLN','KULR','KITT','LAES',
  'HIMS','ZETA','NBIS','OSCR','RDDT','NFLX'
];

const THEME_MAP = {
  ai: ['CRDO','SMTC','PLTR','BBAI','NOW','CRM','ADBE','SOUN','ZETA'],
  energy: ['FLNC','OKLO','SMR','NVTS','BE','CEG'],
  photonics: ['COHR','AAOI','POET','IQE','AXTI','LWLG'],
  space: ['RKLB','ASTS','SATL','SPIR','BKSY','LUNR','RDW','SIDU']
};

function sendJson(res, code, payload) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0',
      Accept: 'application/json'
    }
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function normalizeRows(timestamps = [], quotes = {}) {
  const rows = [];
  const open = quotes.open || [];
  const high = quotes.high || [];
  const low = quotes.low || [];
  const close = quotes.close || [];
  const volume = quotes.volume || [];

  for (let i = 0; i < timestamps.length; i += 1) {
    if ([open[i], high[i], low[i], close[i], volume[i]].some((v) => v == null)) continue;
    rows.push({
      date: new Date(timestamps[i] * 1000).toISOString().slice(0, 10),
      open: open[i],
      high: high[i],
      low: low[i],
      close: close[i],
      volume: volume[i]
    });
  }
  return rows;
}


function syntheticRows(ticker, points = 520) {
  const seed = [...ticker].reduce((a, c) => a + c.charCodeAt(0), 100);
  let price = 20 + (seed % 180);
  const rows = [];
  for (let i = points; i >= 1; i -= 1) {
    const date = new Date(Date.now() - i * 24 * 3600 * 1000);
    const drift = (Math.sin((points - i) / 19 + seed) + 0.3) * 0.006;
    const shock = (((seed * i) % 17) - 8) * 0.0018;
    const ret = drift + shock;
    const open = price;
    price = Math.max(2, price * (1 + ret));
    const close = price;
    const high = Math.max(open, close) * (1 + 0.012 + (seed % 5) * 0.001);
    const low = Math.min(open, close) * (1 - 0.012 - (seed % 3) * 0.001);
    const volume = Math.floor(500000 + ((seed + i) % 2500000));
    rows.push({
      date: date.toISOString().slice(0, 10),
      open,
      high,
      low,
      close,
      volume
    });
  }
  return rows;
}

function serveStatic(filePath, res) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml'
  };

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': map[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);

    if (requestUrl.pathname === '/api/universe') {
      return sendJson(res, 200, { universe: UNIVERSE, themes: THEME_MAP });
    }

    if (requestUrl.pathname.startsWith('/api/stocks/')) {
      const ticker = requestUrl.pathname.split('/').pop().toUpperCase();
      const range = requestUrl.searchParams.get('range') || '2y';
      const interval = requestUrl.searchParams.get('interval') || '1d';
      try {
        const chartUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${range}&interval=${interval}&events=div%2Csplit`;
        const quoteUrl = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(ticker)}`;
        const [chartData, quoteData] = await Promise.all([fetchJson(chartUrl), fetchJson(quoteUrl)]);

        const result = chartData?.chart?.result?.[0];
        if (!result) throw new Error('No chart result for ticker');

        const quote = quoteData?.quoteResponse?.result?.[0] || {};
        const rows = normalizeRows(result.timestamp, result.indicators?.quote?.[0]);
        if (!rows.length) throw new Error('No OHLC rows for ticker');

        return sendJson(res, 200, {
          ticker,
          currency: quote.currency || result.meta?.currency || 'USD',
          exchange: quote.fullExchangeName || result.meta?.exchangeName || 'N/A',
          shortName: quote.shortName || ticker,
          marketCap: quote.marketCap || null,
          regularMarketPrice: quote.regularMarketPrice || result.meta?.regularMarketPrice || rows.at(-1).close,
          regularMarketVolume: quote.regularMarketVolume || rows.at(-1).volume,
          fiftyTwoWeekHigh: quote.fiftyTwoWeekHigh || null,
          fiftyTwoWeekLow: quote.fiftyTwoWeekLow || null,
          avgVolume: quote.averageDailyVolume3Month || null,
          trailingPE: quote.trailingPE || null,
          forwardPE: quote.forwardPE || null,
          dataSource: 'yahoo_finance',
          rows
        });
      } catch (_err) {
        const rows = syntheticRows(ticker);
        return sendJson(res, 200, {
          ticker,
          currency: 'USD',
          exchange: 'SYNTHETIC',
          shortName: `${ticker} (Synthetic Fallback)`,
          marketCap: Math.round(rows.at(-1).close * 1e8),
          regularMarketPrice: rows.at(-1).close,
          regularMarketVolume: rows.at(-1).volume,
          fiftyTwoWeekHigh: Math.max(...rows.slice(-252).map((r) => r.high)),
          fiftyTwoWeekLow: Math.min(...rows.slice(-252).map((r) => r.low)),
          avgVolume: Math.round(rows.slice(-60).reduce((a, r) => a + r.volume, 0) / 60),
          trailingPE: 18,
          forwardPE: 16,
          dataSource: 'synthetic_fallback',
          rows
        });
      }
    }

    const safePath = path.normalize(requestUrl.pathname).replace(/^\/+/g, '');
    let filePath = path.join(__dirname, 'public', safePath || 'index.html');
    if (!filePath.startsWith(path.join(__dirname, 'public'))) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(__dirname, 'public', 'index.html');
    }
    serveStatic(filePath, res);
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
});

server.listen(PORT, () => {
  console.log(`Decision engine running at http://localhost:${PORT}`);
});
