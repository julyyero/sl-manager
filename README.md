# SL Manager — Manage your stop losses from your glasses

**Even Realities "Heads Up" Hackathon · Track 03 — Exchanges & Stocks**

SL Manager connects Even Realities G2 glasses to **Interactive Brokers (paper trading)** so a trader can watch open positions and move stop losses with a swipe, without going back to the desk.

![Positions list](docs/list.png)

## The problem

Active traders are tied to their screens. Step away and a fast move can blow through a stop that should have been tightened, or leave a position with no stop at all. Phone apps help, but pulling out a phone mid-conversation, unlocking it and navigating a broker app is slow and conspicuous.

## The solution

SL Manager puts the one thing that matters during a session, your risk, in your line of sight:

- See every open position, its P&L and whether it has a stop.
- Get warned when price comes within 1.5% of a stop.
- Open a position, see its intraday chart with the stop line drawn on it.
- Swipe the stop up or down, tap once, and the order is placed or modified at IBKR.

## Features

| | |
|---|---|
| **Live positions** | Positions, current price, average cost, P&L and existing stop orders pulled from IBKR. Positions refresh every 30 s, prices every 15 s. |
| **Intraday chart** | 5-minute bars of the current session rendered on-device as a 288×144 greyscale image, with the stop loss as a dashed line and the entry as a dotted line. Bars come from IBKR; if the account has no market-data subscription, the backend falls back to delayed Yahoo Finance bars. |
| **Swipe-to-adjust** | Each swipe moves the stop by 0.25% of price (rounded to the cent). The chart scale locks while adjusting so the line visibly travels. |
| **Long and short** | Stops are `SELL STP` for longs and `BUY STP` for shorts, with quantity matched to the position, `GTC`. |
| **Safe by construction** | A stop can never be placed through the current price or more than 50% away. The client clamps (and flashes `LIMIT`), and the server validates again before any order is sent. |
| **No duplicate orders** | If a position already has stops, the tightest one is modified in place; a new order is only created when none exists. |
| **Proximity alerts** | Positions within 1.5% of their stop blink `!! NEAR SL` and an alert banner pulls you back to the list. |
| **Robust errors** | Clear screens for backend offline, gateway unreachable, expired session, no account, timeouts (10 s) and rejected orders, with auto-retry and tap-to-retry. Stale data is kept and flagged instead of blanking the display. |
| **IBKR plumbing** | Self-signed cert handled server-side, automatic replies to IBKR order confirmation prompts, session keepalive (`/tickle` every 55 s), double-call market-data snapshots. |
| **Demo mode** | `--mock` backend with realistic random-walk prices, in-memory orders and a configurable rejection rate. |

| Detail | Adjusting | Confirmed |
|---|---|---|
| ![Detail](docs/detail.png) | ![Adjust](docs/adjust.png) | ![Success](docs/success.png) |

| Order rejected | Backend offline |
|---|---|
| ![Failure](docs/failure.png) | ![Offline](docs/offline.png) |

## Controls

| Screen | Swipe up / down | Tap | Double tap |
|---|---|---|---|
| Positions | Move selection | Open position (or *Refresh now* row) | Exit app |
| Detail | Previous / next position | Adjust stop (creates one if none) | Back to list |
| Adjust | Raise / lower stop | Send order to IBKR | Cancel |
| Result | — | Back (success) / Retry (error) | Back to list |

Works the same with the temple touchpad or the R1 ring.

## Architecture

```
Even G2 display
   ▲  Even Hub SDK (text + image containers, touch events)
Glasses app — Vite + TypeScript (runs in the Even app WebView / simulator)
   ▲  HTTP /api/*
Backend — Express + TypeScript (normalises data, validates, talks to IBKR)
   ▲  HTTPS, self-signed
IBKR Client Portal Gateway (https://localhost:5000) → IBKR paper account
```

```
src/main.ts      state machine: screens, gestures, polling, alerts, order flow
src/screens.ts   text layout for every screen
src/chart.ts     canvas chart → PNG bytes for updateImageRawData
src/display.ts   page create/rebuild, text diffing, serial latest-wins image queue
src/api.ts       backend client with 10 s timeout and typed errors
shared/          types + stop validation used by both client and server
server/index.ts  REST API, market-hours flag, keepalive
server/ibkr.ts   Client Portal API client (positions, orders, snapshot, history, place/modify)
server/mock.ts   demo data source
```

Backend endpoints: `GET /api/status`, `GET /api/positions`, `GET /api/prices?conids=`, `GET /api/history/:conid`, `POST /api/stop-loss {conid, price}`.

## How to run

Requires Node 20+.

```bash
npm install
```

### Demo mode (no IBKR account needed)

```bash
npm run start:mock     # backend (mock) on :3001 + Vite on :5173
npm run simulate       # opens the Even Hub simulator on http://localhost:5173
```

Set `MOCK_REJECT_RATE=0` to disable the simulated 10% order rejections.

### With IBKR paper trading

1. Download the **Client Portal Gateway** from IBKR's Client Portal API page, unzip it and run `bin/run.sh root/conf.yaml`.
2. Open https://localhost:5000 in a browser and log in with your **paper trading** credentials.
3. `cp .env.example .env` (defaults point at `https://localhost:5000`), then:

```bash
npm start              # backend (IBKR) + Vite
npm run simulate
```

> **macOS note:** AirPlay Receiver listens on port 5000. Turn it off in *System Settings → General → AirDrop & Handoff*, or change `listenPort` in the gateway's `root/conf.yaml` and update `IBKR_HOST` in `.env`.

### On real glasses

```bash
npx evenhub qr --url http://<your-lan-ip>:5173
```

Scan with the Even app. The Vite dev server proxies `/api` to the backend.

### Package

```bash
npm run pack           # → sl-manager.ehpk
```

For a packaged build, set `VITE_API_BASE` to the backend URL at build time and add it to the `network` whitelist in `app.json`.

## Design notes

- The SDK has no long-press event, so **tap** on the detail screen enters adjust mode. Double tap on the home list exits the app (platform convention); manual refresh is the last row of the list.
- Text containers have no brightness control, so alerts blink by toggling a `!! NEAR SL` marker instead.
- Image pushes over BLE take ~0.5–2 s, so chart updates go through a serial queue that drops stale frames: fast swipes converge on the latest stop.
- The market-open indicator follows the regular session of each position's market (US 09:30–16:00 ET, Euronext Paris 09:00–17:30 CET). Exchange holidays are not modelled. Prices show in the position's currency.
- Voice input (ASR) is not included. The SDK provides microphone PCM only, so it needs a third-party speech-to-text service.

## Pre-existing work

- Project scaffold from the official [`evenhub-templates/minimal`](https://github.com/even-realities/evenhub-templates) template. The tap-event envelope handling follows the official templates.
- Fallback intraday chart data from Yahoo Finance's public chart endpoint (delayed, used only when IBKR returns none).
- Libraries: `@evenrealities/even_hub_sdk`, `@evenrealities/evenhub-cli`, `@evenrealities/evenhub-simulator`, Express, cors, Vite, TypeScript.

Everything else was written for this hackathon.

## Disclaimer

Paper trading only. This project is a hackathon prototype and not financial advice.

## Tech stack

Even Hub SDK · TypeScript · Vite · Express · IBKR Client Portal Web API
