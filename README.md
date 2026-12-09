# Chess Analyzer

Full-stack Chess.com game visualizer, opening analyzer, and analysis board built with **FastAPI + `python-chess` + SQLite/PostgreSQL** and **React + TypeScript + Tailwind CSS**.

## VS Code One-Command Actions

Open the workspace in VS Code and use:
- **`Ctrl+Shift+B`** (Default Build Task) → **`Dev: Start Full Stack (Backend + Frontend)`** launches FastAPI (`:8000`) and Vite (`:5173`) side-by-side in one command.
- **`F5`** (Run & Debug → **`Run App (Start Full Stack + Open Browser)`**) starts both servers and opens `http://localhost:5173`.
- **`Tasks: Run Test Task`** → **`Test: Run All (Backend pytest + Frontend build)`** runs backend `pytest -v` followed by frontend `tsc -b && vite build` in one command.

## Running Manually (Terminal)

### Features Included
- **Chess.com Incremental Sync** with live SSE progress and ETag caching
- **Analytics Dashboard**: W/D/L split, White vs. Black performance, rating curve, termination breakdown, tilt detector, and clickable ECO opening stats
- **Interactive Analysis Board** (`/analysis` & `/game/:gameId`): Lichess `chessground` board, keyboard navigation, PGN import, variation exploration, per-move clocks, and live client-side **Stockfish WASM** (Multi-PV + eval bar + best-move arrow)
- **Opening Explorer** (`/player/:username/explorer`): Move-by-move repertoire tree synced with the board, highlighting strong weapons and low-winrate trouble spots

### 1. Backend (FastAPI)

```powershell
cd backend
.\.venv\Scripts\uvicorn app.main:app --reload --port 8000
```

API docs will be available at `http://127.0.0.1:8000/docs`.

### 2. Frontend (Vite + React)

```powershell
cd frontend
npm run dev
```

Open `http://localhost:5173`, enter any Chess.com username, and click **Analyze & Sync**.

## Running Tests & Build

```powershell
# Backend tests
cd backend
.\.venv\Scripts\pytest -v

# Frontend type-check & production build
cd frontend
npm run build
```

## Desktop (Tauri 2.0) & Mobile (Capacitor Android / iOS)

- **Desktop (Windows / macOS / Linux):**
  ```powershell
  cd frontend
  npm run tauri dev      # Launch native desktop window
  npm run tauri build    # Build native installer
  ```
- **Android (Capacitor):**
  ```powershell
  cd frontend
  npm run cap:sync       # Build web bundle & sync into frontend/android
  npm run cap:android    # Open in Android Studio to run or build APK/AAB
  ```
- **iOS (Capacitor — on macOS with Xcode):**
  ```bash
  cd frontend
  npx cap add ios
  npm run cap:sync
  npx cap open ios
  ```
- **Backend URL on Mobile/Desktop:** Click **Server URL** on the home screen to point the app to your local LAN IP (e.g. `http://192.168.1.50:8000/api`) or a hosted FastAPI server. Previously synced dashboards are cached locally for offline viewing.
