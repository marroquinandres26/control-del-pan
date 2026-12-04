# AGENTS.md — Control del Pan

## Project Overview
Express + Supabase inventory system for a burger bun distributor. Serves static frontend from `public/` and REST API under `/api/`.

## Key Commands
```bash
npm install          # install deps (express, @supabase/supabase-js, dotenv)
npm start            # runs: node server.js → http://localhost:3000
```

## Environment Setup (required before running)
Create `.env` in repo root (not committed — see `.gitignore`):
```env
SUPABASE_URL=https://<project>.supabase.co
SUPABASE_KEY=<anon_or_service_role_key>
PORT=3000            # optional
```
`dotenv.config()` loads this at `server.js:1` before Supabase client init.

## Supabase Schema (must exist before API works)
Run in Supabase SQL Editor:
```sql
CREATE TABLE categoria (
  id_categoria SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL UNIQUE
);
CREATE TABLE producto (
  id_producto SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  descripcion TEXT,
  precio NUMERIC(10,2) DEFAULT 0,
  id_categoria INT REFERENCES categoria(id_categoria),
  stock INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE lote (
  id_lote SERIAL PRIMARY KEY,
  numero_lote TEXT NOT NULL UNIQUE,
  id_producto INT NOT NULL REFERENCES producto(id_producto),
  cantidad INT NOT NULL CHECK (cantidad > 0),
  fecha_produccion DATE NOT NULL,
  fecha_vencimiento DATE NOT NULL,
  observaciones TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX idx_producto_nombre ON producto(nombre);
CREATE INDEX idx_lote_producto ON lote(id_producto);
CREATE INDEX idx_lote_fecha ON lote(fecha_produccion);
```

## API Endpoints
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/salud` | Health check |
| GET | `/api/productos` | List all products |
| POST | `/api/productos` | Create product with stock (auto-resolves/creates categoria "General") |
| PATCH | `/api/productos/:id/stock` | Update stock: `{cantidad, tipo}` where `tipo ∈ {entrada,salida,merma,ajuste}` |
| GET | `/api/lotes` | List lotes with product join (nombre), ordered by created_at desc |
| POST | `/api/lotes` | Register lote + update product stock (entrada). Body: `{numero_lote, id_producto, cantidad, fecha_produccion, fecha_vencimiento, observaciones}` |

**Error format**: `{ "mensaje": "..." }` with status 400 (client), 404 (not found), 409 (conflict), or 500 (server).

## Frontend (static, served from `public/`)
- `index.html` — login
- `inventario.html` — KPIs + product table + filters (consumes GET/POST/PATCH)
- `lote.html` — **register lote with full traceability** → POST `/api/lotes` (loads products from GET `/api/productos`, auto-generates lote number, validates dates)
- `movimiento.html` — stock movement → PATCH `/api/productos/:id/stock`
- `pedido.html`, `empleado.html` — forms not yet wired to API
- `js/app.js` — shared: `window.api(path, opts)` helper, form validation (`data-rules`), accessible menu

## Architecture Notes
- **CommonJS** (`"type": "commonjs"` in package.json) — use `require`, not `import`
- **Express 5** — `app.use(express.json())` built-in body parser
- **Supabase client** singleton at module level (lines 9-12)
- **No auth middleware yet** — all `/api/*` open
- **Stock logic**: `entrada` adds, `salida`/`merma` subtracts (blocks if negative), `ajuste` sets absolute

## Common Gotchas
1. **Missing `stock` column** → PATCH returns 500 with SQL to fix (see `server.js:117-120`)
2. **No `.env`** → Supabase client gets `undefined` credentials, fails silently until first query
3. **No `categoria` rows** → POST `/api/productos` auto-creates "General" (requires INSERT permission)
4. **Frontend calls `/api/...`** — expects same-origin (served by same Express)

## Verification Steps
```bash
# 1. Server starts
npm start
# 2. Health check
curl http://localhost:3000/api/salud
# 3. Products (empty array if table exists, 500 if not)
curl http://localhost:3000/api/productos
```

## Changelog
See `CHANGELOG.md` for versioned history (v0.1.0 → v0.1.4) and pending checklist.