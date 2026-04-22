# DXL Equity Decision Engine

A modular web app for structured stock research and risk-aware allocation decisions.

## Run

```bash
npm install
npm start
```

Open http://localhost:3000.

## Modules implemented

- Live data engine (Yahoo Finance chart + quote proxy)
- Technical engine (BB, SMA 20/50/200, weekly SMA, ATR, anchored VWAP)
- Entry signal engine (A+/A/B/C)
- Stock analysis card with editable notes
- Interactive chart with toggles + timeframe
- Scenario analysis (bear/base/bull + asymmetry score)
- Monte Carlo simulation (1,000+ scenarios)
- Reverse DCF heuristics
- Multi-bagger detector
- Theme engine
- Value trap detector
- Decision test
- Portfolio allocation and signal matrix

## Notes

- The platform is data-first and avoids narrative-driven outputs.
- Dynamic ticker additions are supported from the UI.
