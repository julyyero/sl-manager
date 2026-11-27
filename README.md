# SL Manager

**Watch your positions and move your stop losses from your Even G2 glasses: one swipe, one tap, order sent to Interactive Brokers.**

*Even Realities "Heads Up" Hackathon · Track 03 — Exchanges & Stocks*

▶️ **[Watch the 3-minute demo](https://youtu.be/badfvvGU8_g)**

![Positions list on the G2, with a live proximity alert](docs/list.png)

> Tested end to end against a real IBKR paper account, on US and Euronext stocks. Every screenshot comes from that account, except the two error screens (demo mode): the order numbers shown are real IBKR orders, created and modified from the glasses.

## Why

A stop loss is the one order that should never wait. Yet adjusting one means getting back to the desk, or pulling out a phone, unlocking it and digging through a broker app. In a meeting, in the street or away from the screen, traders let their stops go stale.

SL Manager puts your risk in your line of sight:

- **See** every open position, its live price, P&L and whether it is protected.
- **Get warned** when price comes within 1.5% of a stop.
- **Act** with the touchpad or R1 ring: swipe the stop to the level you want, tap, and the order is placed or modified at IBKR.

## How it works

| 1 · Position detail | 2 · Swipe to adjust | 3 · Confirmed by IBKR |
|---|---|---|
| ![Detail](docs/us-detail.png) | ![Adjust](docs/us-adjust.png) | ![Confirmed](docs/us-updated.png) |
| Entry, live price, P&L and the current stop, with an intraday chart. The dashed line is the stop. | Each swipe moves the stop by about 0.25% of price. The line moves on the chart as you swipe. | One tap sends the order. Existing stops are modified in place; new ones are created as `GTC` stop orders. |

| Screen | Swipe up / down | Tap | Double tap |
|---|---|---|---|
| Positions | Select a position | Open it (or *Refresh now*) | Exit app |
| Detail | Previous / next position | Adjust the stop (or create one) | Back |
| Adjust | Raise / lower the stop | **Send to IBKR** | Cancel |
| Result | — | Back (success) / Retry (error) | Back |

## Features

**Trading**
- Live positions with current price, average cost, P&L and existing stop orders, refreshed every 15–30 s.
- Long and short support: `SELL STP` closes a long, `BUY STP` closes a short, and the order quantity always matches the position.
- **Never duplicates orders.** When a position has several stops, the tightest one is modified in place. A new order is created only when none exists.
- **Exchange-aware prices.** Stop levels follow each contract's real tick size, read from IBKR (for example €0.05 steps for LVMH, €0.10 for Safran), so orders are never rejected for an invalid price.
- Multi-market: US and Euronext stocks, with prices shown in the position's currency (`$`, `€`) and a market-open indicator for each exchange.

**Safety**
- A stop can never be placed through the current price, nor more than 50% away. The glasses clamp it and flash `LIMIT`, and the backend checks again before anything reaches IBKR.
- Proximity alerts: positions within 1.5% of their stop blink `!! NEAR SL`, and a banner brings you back to the list.

**Reliability**
- Clear screens for every failure: backend offline, gateway unreachable, session expired, no account, 10 s timeout, rejected order. Each one retries on its own or with a tap.
- If a refresh fails, the last data stays on screen marked `(stale)` instead of blanking the display.
- IBKR details handled for you: self-signed certificate, automatic replies to IBKR's order-confirmation prompts, session keepalive, two-step market-data snapshots.

**Built for the G2**
- The chart is drawn on-device as a 288×144, 4-bit greyscale image. Image updates are slow over Bluetooth, so they go through a queue that keeps only the latest frame: fast swipes always end on the final stop level.
- Gestures are captured by an invisible full-screen layer, so the firmware's scroll bounce never shakes the text.
- Works with the temple touchpad or the R1 ring.

| Stop created on an unprotected position | Proximity alert fires |
|---|---|
| ![Created](docs/us-created.png) | ![Alert](docs/us-alert.png) |

| Order rejected (demo mode) | Backend offline |
|---|---|
| ![Failure](docs/failure.png) | ![Offline](docs/offline.png) |

## Architecture

```
┌──────────────┐  Even Hub SDK   ┌────────────────────┐  HTTP /api  ┌─────────────────┐  HTTPS  ┌──────────────────────┐
│ Even G2      │◀───────────────│ Glasses app        │────────────▶│ Backend         │────────▶│ IBKR Client Portal   │
│ 576×288      │  text + image  │ Vite + TypeScript  │             │ Express + TS    │         │ Gateway → paper acct │
│ touch / ring │───────────────▶│ (Even app WebView) │             │ validate, retry │         └──────────────────────┘
└──────────────┘    gestures    └────────────────────┘             │ normalise       │──▶ Yahoo Finance (chart
                                                                   └─────────────────┘    fallback, see below)
```

| Path | Role |
|---|---|
| `src/main.ts` | State machine: screens, gestures, polling, alerts, order flow |
| `src/screens.ts` | Text layout of every screen |
| `src/chart.ts` | Canvas chart → PNG bytes for `updateImageRawData` |
| `src/display.ts` | Page build/rebuild, text diffing, event layer, latest-frame image queue |
| `src/api.ts` | Backend client with timeout and typed errors |
| `shared/` | Types and stop validation (tick sizes, bounds), shared by app and backend |
| `server/ibkr.ts` | IBKR Client Portal API: positions, orders, snapshots, history, place/modify |
| `server/index.ts` | REST API, market hours, keepalive |
| `server/mock.ts` | Demo data source |
| `server/fallback.ts` | Delayed chart data when the IBKR account has no market-data subscription |

Backend API: `GET /api/status` · `GET /api/positions` · `GET /api/prices?conids=` · `GET /api/history/:conid` · `POST /api/stop-loss {conid, price}`

## Run it

Requires Node 20+.

```bash
npm install
```

### Demo mode — no IBKR account needed

```bash
npm run start:mock   # mock backend on :3001 + app on :5173
npm run simulate     # Even Hub simulator
```

Four sample positions with random-walk prices. One mock order in ten is rejected on purpose to show error handling; set `MOCK_REJECT_RATE=0` to turn that off.

### With an IBKR paper account

1. Download IBKR's **Client Portal Gateway** (`clientportal.gw.zip`, from the Client Portal API page), unzip it and start it:
   ```bash
   bin/run.sh root/conf.yaml
   ```
2. Open `https://localhost:5000`, accept the self-signed certificate and log in with your **paper trading** username.
3. Configure and start:
   ```bash
   cp .env.example .env
   npm start            # backend (IBKR mode) + app
   npm run simulate
   ```

Notes:
- **macOS:** AirPlay Receiver already uses port 5000. Either turn it off (*System Settings → General → AirDrop & Handoff*), or set `listenPort: 5055` in the gateway's `root/conf.yaml` and `IBKR_HOST=https://localhost:5055` in `.env`.
- IBKR allows one session per username. Logging into the IBKR website or mobile app ends the gateway session: log in again at the gateway URL afterwards.

### On real glasses

```bash
npx evenhub qr --url http://<your-lan-ip>:5173
```

Scan the QR code with the Even app. The dev server forwards `/api` to the backend.

### Package

```bash
npm run pack         # → sl-manager.ehpk
```

For a packaged build, set `VITE_API_BASE` to the backend URL at build time and add it to the `network` whitelist in `app.json`.

## Design decisions

- **Tap, not long-press, to adjust.** The Even Hub SDK exposes tap, double tap and scroll events, but no long-press. Double tap is consistently "back", and on the home list it exits, as in the official templates.
- **Confirmation handled server-side.** IBKR sometimes asks to confirm an order ("You are about to submit a stop order…"). The backend accepts these prompts automatically instead of asking on the glasses, which would be slow and fiddly. The order has already been checked on both sides.
- **Chart data fallback.** Intraday bars come from IBKR. Paper accounts without a market-data subscription get none, so the backend then uses Yahoo Finance's public chart endpoint (delayed). Positions, prices and orders always come from IBKR.
- **No voice input.** The SDK gives raw microphone audio but no speech recognition. Adding it would need a paid third-party speech-to-text service, so the app sticks to gestures, which also stay silent in a meeting.
- Market hours ignore exchange holidays.

## Roadmap: from hackathon to everyday use

Today the backend and IBKR's Client Portal Gateway run on the trader's computer, which is the standard setup for IBKR's Web API. Making SL Manager usable anywhere, with the computer off, is a deployment change, not a redesign:

1. **Hosted backend.** Run the backend and the gateway on a small always-on server. The glasses app reaches it over the phone's connection, from anywhere. IBKR asks for a fresh login about once a day; open-source tools such as IBeam keep the session alive.
2. **No gateway at all, with IBKR OAuth.** IBKR's Web API supports OAuth for third-party apps. Users would link their account once, like "Sign in with Google", and the backend would call IBKR's servers directly. This requires registering SL Manager with IBKR.
3. **More brokers.** The backend already isolates the broker behind one data-source module (`server/ibkr.ts`, with `server/mock.ts` as a drop-in replacement). Brokers with plain API keys (Alpaca for US stocks; Binance, Bybit and OKX for crypto) can be added as new modules without touching the glasses app.

Also planned: voice input to dictate a stop price (needs a speech-to-text provider), trailing stops, and take-profit orders using the same swipe-to-adjust flow.

## Pre-existing work and third parties

- Project scaffold from the official [`evenhub-templates/minimal`](https://github.com/even-realities/evenhub-templates) template; the tap-event handling follows the official templates.
- Yahoo Finance public chart endpoint, as the chart fallback described above.
- Libraries: `@evenrealities/even_hub_sdk`, `@evenrealities/evenhub-cli`, `@evenrealities/evenhub-simulator`, Express, cors, Vite, TypeScript, tsx, concurrently.

Everything else was written during the hackathon.

## Disclaimer

Built and tested with **paper trading only**. This is a hackathon prototype, not financial advice.

---

**Tech stack:** Even Hub SDK · TypeScript · Vite · Express · IBKR Client Portal Web API
