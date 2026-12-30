# AGENTS.md — Control del Pan

## Project Overview
Express + Supabase inventory system for a burger bun distributor. Serves static frontend from `public/` and REST API under `/api/`.

## Current State (2026-12-17)
- Fresh start for real operation: **0 productos, 0 lotes, 0 movimientos, 0 pedidos, 0 facturas/detalles, 0 clientes y 0 categorías** (the first product auto-creates categoría `General`).
- Kept configuration: 1 active admin account (id 5, cargo `Administrador`) whose email was changed from the seed `admin@controlpan.com` to a personal address via the panel, and 2 cargos (`Administrador`, `Almacenista`). The admin still uses the seed password — change it before production.
- Products are created from `inventario.html` via the **Nuevo producto** modal dialog (stock starts at 0); stock only enters through `lote.html` and movements.
- Sales reports and CSV exports live in `reportes.html` (`GET /api/reportes`, `GET /api/exportar/*.csv`).
- Employees are managed from `empleado.html` (edit, change password, activate/deactivate, delete); `empleado.activo` exists in Supabase.
- Orders advance `pendiente → alistamiento → salida → entregado` (or `cancelado` from any non-final state, restoring stock); `pedido_estado_check` includes the five states and is applied in Supabase.
- Run `npm test` with `E2E_CORREO`/`E2E_CLAVE` set (or restore the seed admin email) because the suite logs in with the seed email by default.
- The previous demo state and the pre-reset documentation are preserved in Git tag `documentacion-2026-12-17` (commit `3749d49`) and in the delivery ZIP of 2026-12-17.
- See `docs/PROCESOS.md` §15 for the end-to-end walkthrough starting from an empty database (matches the current state).

## Pending / Roadmap
The full pending catalog is in `docs/PROCESOS.md` §12.3 and the phased roadmap in §12.4. Highlights:
- **Before production (P0):** deploy with HTTPS, `NODE_ENV=production` and `trust proxy`; set a real `SESSION_SECRET`; use `SESSION_SECURE=true` behind an HTTPS proxy without changing `NODE_ENV`; change the current admin password (seed password still active); configure and test Supabase backups before loading real data. If the admin email differs from seed, pass `E2E_CORREO`/`E2E_CLAVE` to `npm test`.
- **Security (P1):** role/permission checks by cargo (currently any authenticated employee can manage everything); persistent session store and login-attempt lockout (currently in-memory/MemoryStore); CSRF token; Helmet/CSP/HSTS; admin audit trail; password recovery flow.
- **Data integrity (P2):** move multi-step order/lote/movement operations to transactional Supabase RPC functions (currently manual compensation); retire the legacy `PATCH /api/productos/:id/stock`; version SQL migrations in the repo.
- **Product (P3):** invoice PDF/printable; report charts, period comparison and PDF export; notifications; pagination/server-side filters; category management; CSV of clients/employees.
- **Quality (P4):** unit/integration tests (Jest/Supertest or `node:test`), GitHub Actions CI, ESLint/Prettier, accessibility checks.

## Key Commands
```bash
npm install          # install deps (express, @supabase/supabase-js, dotenv)
npm start            # runs: node server.js → http://localhost:3000
npm test             # E2E suite (121 checks) against the running server (creates and cleans temp data)
                     # if admin email/password changed from seed, set E2E_CORREO and E2E_CLAVE first
npm run capturas     # screenshots of the procedures into docs/img/procedimientos/ (server must be running)
```

## Environment Setup (required before running)
Create `.env` in repo root (not committed — see `.gitignore`):
```env
SUPABASE_URL=https://<project>.supabase.co
SUPABASE_KEY=<anon_or_service_role_key>
SESSION_SECRET=<cadena_larga_aleatoria>   # requerido para sesiones
SESSION_SECURE=true                       # opcional: forzar cookie secure detrás de proxy HTTPS sin NODE_ENV=production
PORT=3000                                 # optional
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

-- Auth: columna de contraseña en empleado + semilla
ALTER TABLE empleado ADD COLUMN IF NOT EXISTS password_hash TEXT;
-- Gestión de empleados: activar/desactivar cuentas (opcional, migración manual)
ALTER TABLE empleado ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE;
INSERT INTO cargo (nombre) VALUES ('Administrador')
ON CONFLICT (nombre) DO NOTHING;
INSERT INTO empleado (nombres, apellidos, cedula, fecha_nacimiento, correo, id_cargo, password_hash)
SELECT 'Admin','Sistema','0000000000','1990-01-01','admin@controlpan.com', c.id_cargo,
       '$2b$10$uGByTiJZAt3Mo5lTd03KB..vgl2HFdmDpOftMu1zd5xjfaN2NwV/i'
FROM cargo c WHERE c.nombre = 'Administrador'
ON CONFLICT (correo) DO UPDATE SET password_hash = EXCLUDED.password_hash;
```
> Seed login: `admin@controlpan.com` / `Admin1234` (cambiar en producción).

### Pedidos schema (required by the orders module)
`cliente`, `pedido`, `detalle_pedido` and `factura` must exist (from the DB model). Key constraints:
- `cliente`: `documento` UNIQUE (`varchar(20)`), `telefono` NOT NULL (`varchar(20)`), `nombre` (`varchar(100)`).
- `pedido`: `estado ∈ {pendiente, alistamiento, salida, entregado, cancelado}` (default `pendiente`), FKs to `cliente` and `empleado`. Existing databases need the CHECK widened (already applied):
  ```sql
  ALTER TABLE pedido DROP CONSTRAINT IF EXISTS pedido_estado_check;
  ALTER TABLE pedido ADD CONSTRAINT pedido_estado_check
    CHECK (estado IN ('pendiente','alistamiento','salida','entregado','cancelado'));
  ```
- `detalle_pedido`: `cantidad > 0`, `precio_unitario >= 0`, UNIQUE `(id_pedido, id_producto)`.
- `factura`: `total >= 0`, `id_pedido` UNIQUE (1:1 with pedido).

## API Endpoints
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/salud` | público | Health check |
| POST | `/api/login` | público | Body `{correo, clave}` → valida con bcrypt, crea sesión |
| POST | `/api/logout` | público | Destruye sesión y limpia cookie |
| GET | `/api/me` | sesión | Usuario actual (401 si no hay) |
| GET | `/api/productos` | sesión | List all products |
| POST | `/api/productos` | sesión | Create product with stock (auto-resolves/creates categoria "General") |
| PATCH | `/api/productos/:id` | sesión | Edit product `{nombre?, descripcion?, precio?}`; validates lengths and `precio >= 0`; stock untouched |
| DELETE | `/api/productos/:id` | sesión | Delete product only if it has no `lote` and no `detalle_pedido` rows; `409` otherwise |
| PATCH | `/api/productos/:id/stock` | sesión | Update stock: `{cantidad, tipo}` where `tipo ∈ {entrada,salida,merma,ajuste}` |
| GET | `/api/lotes` | sesión | List lotes with product join (`nombre`, `stock`) + computed `disponible`, ordered by created_at desc |
| POST | `/api/lotes` | sesión | Register lote + entrada movement + update product stock. Body: `{numero_lote, id_producto, cantidad, fecha_produccion, fecha_vencimiento, observaciones}` |
| PATCH | `/api/lotes/:id` | sesión | Edit lote `{numero_lote?, cantidad?, fecha_produccion?, fecha_vencimiento?, observaciones?}`. `cantidad` is the new available balance: it inserts an `ajuste` movement (`Corrección del lote …`) and corrects stock by the delta. `404`/`409`/`400` |
| POST | `/api/lotes/:id/anular` | sesión | Void remaining units: inserts a `merma` (`Anulación del lote …`) and subtracts stock. `400` if nothing left, `409` if stock would go negative. Lote and history stay |
| DELETE | `/api/lotes/:id` | sesión | Delete a lote that was never consumed (only its production `entrada`): subtracts available from stock, removes movements and lote. `409` if it has history — void it instead |
| GET | `/api/movimientos` | sesión | Movement history with lote/product/empleado joins, ordered by fecha desc (max 200) |
| POST | `/api/movimientos` | sesión | Register movement. Body `{id_lote, tipo, cantidad, motivo}` where `tipo ∈ {entrada,salida,ajuste,merma}`. `id_empleado` from session |
| GET | `/api/clientes` | sesión | List clients ordered by name |
| POST | `/api/clientes` | sesión | Create client. Body `{nombre, documento, telefono, direccion}`. `documento` unique; `nombre` ≤ 100, `documento`/`telefono` ≤ 20 |
| PATCH | `/api/clientes/:id` | sesión | Edit client `{nombre?, documento?, telefono?, direccion?}`; `409` on duplicate documento |
| DELETE | `/api/clientes/:id` | sesión | Delete client only if it has no `pedido` rows; `409` otherwise |
| GET | `/api/pedidos` | sesión | Order history with cliente/empleado/detalle/producto/factura joins, ordered by fecha_pedido desc (max 200) |
| POST | `/api/pedidos` | sesión | Create order. Body `{id_cliente, fecha_entrega, items:[{id_producto, cantidad, precio_unitario}]}`. Discounts inventory FIFO from valid lots, creates salida movements + detalle + factura |
| PATCH | `/api/pedidos/:id` | sesión | Edit a `pendiente` order (same body as POST). Restores previous allocation, marks old salidas `(anulado)`, reallocates FIFO and updates detail/factura; compensates on failure |
| DELETE | `/api/pedidos/:id` | sesión | Delete a `pendiente` order: restores lot inventory and stock, removes factura/detalle/pedido. `409` for entregado/cancelado |
| PATCH | `/api/pedidos/:id/estado` | sesión | Advance order with `{estado}` following `TRANSICIONES`: `pendiente → alistamiento`, `alistamiento → salida`, `salida → entregado`; `cancelado` allowed from any non-final state. `400` missing estado, `404`, `409` invalid transition or final state. Cancelling restores lot inventory and product stock |
| GET | `/api/reportes` | sesión | Sales summary for `?desde=AAAA-MM-DD&hasta=AAAA-MM-DD` (defaults to current month): `resumen`, `porDia`, `porProducto`, `porCliente`. Cancelled orders counted but excluded from totals; invalid/inverted dates → `400` |
| GET | `/api/exportar/inventario.csv` | sesión | CSV of products: price, stock, valid lots and units in lots. UTF-8 BOM, `;` separator |
| GET | `/api/exportar/pedidos.csv` | sesión | CSV of orders in the date range: cliente, documento, entrega, estado, unidades, total |
| GET | `/api/exportar/movimientos.csv` | sesión | CSV of movements in the date range: lote, producto, motivo, empleado |
| GET | `/api/cargos` | sesión | Returns `{ cargos: [{id_cargo, nombre}] }` from the `cargo` table |
| GET | `/api/empleados` | sesión | List employees with cargo name; `activo` included when the column exists. Never exposes `password_hash` |
| POST | `/api/empleados` | sesión | Create employee with bcrypt password. Body `{nombres, apellidos, cedula, fecha_nacimiento, correo, cargo|id_cargo, clave}` |
| PATCH | `/api/empleados/:id` | sesión | Edit `{nombres?, apellidos?, cedula?, fecha_nacimiento?, correo?, cargo?|id_cargo?}`; validates lengths/email/cédula; `404`/`409` |
| PATCH | `/api/empleados/:id/clave` | sesión | Change password `{clave}` (min. 8, bcrypt); `400`/`404` |
| PATCH | `/api/empleados/:id/estado` | sesión | Activate/deactivate `{activo}`. `400` on self-deactivation, `409` if it would leave no active administrator or if `empleado.activo` is missing |
| DELETE | `/api/empleados/:id` | sesión | Delete an employee with no `movimiento`/`pedido` rows. `400` on self-delete, `409` with history or if it would leave zero active administrators (even if the one being deleted is already inactive) |

**Error format**: `{ "mensaje": "..." }` with status 400 (client), 401 (no auth), 404 (not found), 409 (conflict), 429 (too many login attempts), or 500 (server).

**Auth**: `express-session` + cookie `connect.sid` (httpOnly, sameSite=lax, `secure` con `NODE_ENV=production` o `SESSION_SECURE=true`, 1 h rolling). Login blocks for 15 min after 3 failed attempts (`429`). `requireAuth` guards API; page guard redirects protected `.html` to `/index.html`. Session user stored in `req.session.user`.

## Frontend (static, served from `public/`)
- `index.html` — **login real** → POST `/api/login` (redirects to `inventario.html` only on success)
- `inventario.html` — panel real: KPIs de lotes vigentes, alerta de vencimientos (≤ 3 días), aviso de desfase stock vs lotes, listado de lotes con estado, tabla de productos con filtros, **estado de vencimiento por producto** (Vigente / Por vencer / Vencido / Sin lotes), diálogo **Nuevo producto** (`POST /api/productos`, stock inicial 0) y diálogo **Editar producto** (`PATCH /api/productos/:id`)
- `lote.html` — **register lote with full traceability** → POST `/api/lotes` (loads products from GET `/api/productos`, auto-generates lote number, validates dates) + **list of registered lotes** with state and actions **Editar / Anular / Eliminar** (`PATCH`, `POST …/anular`, `DELETE`)
- `movimiento.html` — **real movements**: loads lotes from GET `/api/lotes`, posts to POST `/api/movimientos`, shows stock + lot available and the movement history
- `pedido.html` — **real orders**: loads clients/products/lotes, multi-line order, live summary card, FIFO lot discount, factura, edit/delete pending orders, history with phase badge (Pendiente / En alistamiento / En salida / Entregado / Cancelado) and phase actions (**A alistamiento**, **A salida**, **Entregar**, **Cancelar**)
- `reportes.html` — **reports and CSV**: date-range filter, sales KPIs, tables by product/client/day, downloads inventario/pedidos/movimientos CSV (blob fetch, redirects on 401)
- `empleado.html` — **register employee with password** → POST `/api/empleados` + **list of employees** with **Editar / Cambiar contraseña / Activar-Desactivar / Eliminar** (`PATCH`, `PATCH …/clave`, `PATCH …/estado`, `DELETE`). El `<select>` de cargo se carga dinámicamente desde `GET /api/cargos` (sin opciones hardcodeadas).
- `js/app.js` — shared: `window.api(path, opts)` helper (redirects to login on 401 except `/login`), form validation (`data-rules`), accessible menu, `[data-logout]` handler

## Architecture Notes
- **Procesos documentados**: `docs/PROCESOS.md` describe el flujo completo de auth, lotes (alta, edición, anulación, borrado), movimientos, clientes, pedidos, reportes, panel y empleados, con validaciones, compensaciones y deuda técnica.
- **Capturas**: `docs/CAPTURAS.md` indexa las 25 imágenes (19 de la app, 4 del repositorio y 2 de la configuración de Git), generadas con `npm run capturas` (puppeteer-core + Chrome del sistema; solo crea y borra un cliente `CAP-DEMO` y un empleado `cap-demo@controlpan.com`). La galería completa también está anexada en `docs/PROCESOS.md` (Anexo A).
- **Repositorio**: <https://github.com/marroquinandres26/control-del-pan> (rama `main`). El flujo de trabajo (ramas, convenciones de commits y regla de documentar cada cambio en Git + `CHANGELOG.md`) está en `docs/GIT.md`.
- **CommonJS** (`"type": "commonjs"` in package.json) — use `require`, not `import`
- **Express 5** — `app.use(express.json())` built-in body parser
- **Supabase client** singleton at module level
- **Auth**: `express-session` (cookie `connect.sid`) + `bcryptjs`. `requireAuth` guards API; page guard runs **before** `express.static`. Session in `req.session.user`.
- **Middleware order matters**: session → page guard → `express.json()` → `express.static()` → routes.
- **Stock logic**: `entrada` adds, `salida`/`merma` subtracts (blocks if negative), `ajuste` sets absolute.
- **Movements ledger**: `POST /api/movimientos` updates `producto.stock` **and** inserts into `movimiento` (with compensation if the insert fails). `POST /api/lotes` also inserts an `entrada` movement (`Producción del lote ...`). Lot availability is rebuilt from movements (`calcularDisponible`): entrada +, salida/merma −, ajuste = absolute. Legacy lotes without history fall back to `lote.cantidad`.
- **Orders**: `POST /api/pedidos` sells only from **valid lots** (`fecha_vencimiento >= today`) using FIFO by expiration. Each allocation creates a `salida` movement (`Pedido #<id> · <cliente>`), updates `producto.stock`, writes `detalle_pedido` and `factura`, and compensates on failure. `PATCH /api/pedidos/:id` edits a pending order by restoring its active salidas (entradas `Edición del pedido #<id>`), marking them `(anulado)` and reallocating; `DELETE /api/pedidos/:id` reverses and removes a pending order. `PATCH /api/pedidos/:id/estado` follows the `TRANSICIONES` map (`pendiente → alistamiento | cancelado`, `alistamiento → salida | cancelado`, `salida → entregado | cancelado`, final states closed) and returns `409` on invalid transitions; cancelling finds the order's active salida movements by motivo prefix and creates matching `entrada` movements to restore lot availability and stock. Inventory is discounted at order creation, not at delivery.
- **Legacy endpoint**: `PATCH /api/productos/:id/stock` still exists but does **not** write a movement. `movimiento.html` no longer uses it; prefer `POST /api/movimientos` for auditable changes.
- **Reports/CSV**: `rangoReporte()` validates `desde`/`hasta` (local-day boundaries `[desde, hasta+1)`), `agregarReportes()` aggregates in memory (cancelled orders excluded from totals), and `generarCSV()`/`enviarCSV()` produce UTF-8 BOM CSVs with `;`. Unit availability in the inventory CSV reuses `calcularDisponible()`.
- **Employees**: `GET /api/empleados` maps `id_cargo` to the cargo name in memory (no PostgREST join). `PATCH /api/empleados/:id` updates data only, `/clave` re-hashes with bcrypt, `/estado` toggles `empleado.activo` and refuses self-deactivation or leaving zero active administrators, and `DELETE` refuses employees with `movimiento`/`pedido` history or if it would leave zero active administrators (even if the one being deleted is already inactive). Login rejects `activo === false` with `403`. The `activo` column is optional: the server detects it once and degrades gracefully (`409` with the SQL to run) so the rest of the module keeps working before the migration.

## Common Gotchas
1. **Missing `stock` column** → PATCH returns 500 with SQL to fix
2. **Missing `password_hash` column** → `POST /api/login` returns 500 "column empleado.password_hash does not exist" (run the ALTER in schema)
3. **No `.env`** → Supabase client gets `undefined` credentials, fails silently until first query
4. **No `categoria` rows** → POST `/api/productos` auto-creates "General" (requires INSERT permission)
5. **No `cargo` rows** → POST `/api/empleados` auto-creates the cargo by name
6. **Movements fail** → `movimiento` needs `id_lote` and `id_empleado` (both NOT NULL, FK) and `tipo` CHECK `{entrada,salida,ajuste,merma}`; `cantidad > 0`. If the FK to `empleado` is missing, `POST /api/movimientos` returns 500.
7. **`movimiento.html` lot select empty** → there are no lotes yet; create one in `lote.html`. Movements are per lote, not per product.
8. **Orders fail** → `cliente`, `pedido`, `detalle_pedido` and `factura` must exist. `pedido` needs `id_cliente` + `id_empleado`; `detalle_pedido` has UNIQUE `(id_pedido, id_producto)`; `factura.id_pedido` is UNIQUE. `POST /api/pedidos` sells only from non-expired lotes, so a product can have stock but no sellable lots. If `pedido_estado_check` only allows `pendiente/entregado/cancelado`, transitions to `alistamiento`/`salida` return `500` until the CHECK is widened (SQL above).
9. **Stock vs lot availability mismatch** → `producto.stock` is a running total, while `GET /api/lotes` rebuilds `disponible` from movements. Direct edits or the legacy `PATCH /api/productos/:id/stock` can desync them. A single `POST /api/movimientos` `ajuste` cannot fix an existing offset (it also changes stock by the delta). Decide the real physical count, make a one-time correction, then use movements only.
10. **Frontend calls `/api/...`** — expects same-origin (served by same Express)
11. **Port 3000 already in use** → a second `node server.js` prints the startup message then exits; kill the stale `node` process first
12. **Missing `empleado.activo` column** → `PATCH /api/empleados/:id/estado` returns `409` with the `ALTER TABLE` to run. Listing, editing, password changes and deletes keep working; the page hides Activar/Desactivar until the column exists.

## Verification Steps
```bash
# 1. Server starts (port 3000 must be free)
npm start
# 2. Health check (public)
curl http://localhost:3000/api/salud
# 3. Products without session → 401
curl http://localhost:3000/api/productos
# 4. Protected page without session → 302 to /index.html
curl -i http://localhost:3000/inventario.html
# 5. Login (use seeded admin) → 200 + Set-Cookie
curl -i -X POST http://localhost:3000/api/login \
  -H "Content-Type: application/json" \
  -d '{"correo":"admin@controlpan.com","clave":"Admin1234"}'
# 6. Movements (with session cookie jar)
curl -b cookies.txt http://localhost:3000/api/lotes
curl -b cookies.txt http://localhost:3000/api/movimientos
curl -b cookies.txt -X POST http://localhost:3000/api/movimientos \
  -H "Content-Type: application/json" \
  -d '{"id_lote":3,"tipo":"salida","cantidad":1,"motivo":"Venta"}'
# 7. Orders (with session cookie jar)
curl -b cookies.txt http://localhost:3000/api/clientes
curl -b cookies.txt -X POST http://localhost:3000/api/clientes \
  -H "Content-Type: application/json" \
  -d '{"nombre":"Cliente Demo","documento":"900123456","telefono":"3001234567","direccion":"Calle 1 #2-3"}'
curl -b cookies.txt http://localhost:3000/api/pedidos
curl -b cookies.txt -X POST http://localhost:3000/api/pedidos \
  -H "Content-Type: application/json" \
  -d '{"id_cliente":1,"fecha_entrega":"2026-12-20","items":[{"id_producto":21,"cantidad":1,"precio_unitario":1000}]}'
curl -b cookies.txt -X PATCH http://localhost:3000/api/pedidos/1/estado \
  -H "Content-Type: application/json" \
  -d '{"estado":"cancelado"}'
```

## Changelog
See `CHANGELOG.md` for versioned history (v0.1.0 → v0.1.27) and pending checklist.