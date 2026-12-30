# Registro de Cambios — Control del Pan

Todos los cambios notables del proyecto se documentarán aquí.

El formato está basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.0.0/).

## Tipos de entrada

- **[Agregado]** — Nuevas funcionalidades.
- **[Modificado]** — Cambios en funcionalidades existentes.
- **[Corregido]** — Corrección de errores.
- **[Eliminado]** — Funcionalidades removidas.
- **[Pendiente]** — Tareas por hacer.

---

## [v0.1.0] — 2026-12-03 — Inicialización del proyecto (día 1)

### [Agregado]
- **package.json** — Configuración base del proyecto Node.js:
  - Nombre: `control-del-pan`, versión `1.0.0`
  - Entry point: `server.js`
  - Script `start`: `node server.js`
  - Dependencias iniciales:
    - `express@^5.3.0` — Framework web para API REST y servir estáticos
    - `@supabase/supabase-js@^2.120.0` — Cliente oficial Supabase (PostgreSQL + Auth + Realtime)
    - `dotenv@^18.0.10` — Carga de variables de entorno desde `.env`
  - Tipo de módulo: `commonjs` (require/exports)
  - Autor: Andres Marroquin, licencia ISC

- **server.js** — Servidor Express básico (versión inicial):
  - Puerto configurable via `process.env.PORT || 3000`
  - Middleware: `express.json()`, `express.static(public/)`
  - Endpoint `GET /api/salud` — health check simple
  - `app.listen()` con log de arranque

- **Estructura `public/`** — Frontend estático completo (6 páginas HTML + CSS + JS):
  - `index.html` — Login (usuario/contraseña, validación, toggle password)
  - `inventario.html` — Panel principal: KPIs (total productos, stock bajo, sin stock, valor inventario), tabla con filtros (buscar, categoría, stock), botones acción (editar, movimiento, eliminar)
  - `lote.html` — Registro de lote de producción (nombre, descripción, precio, categoría, cantidad, fechas producción/vencimiento) → POST a `/api/productos`
  - `movimiento.html` — Registro de movimientos (tipo: entrada/salida/merma/ajuste, cantidad, motivo) → PATCH a `/api/productos/:id/stock`
  - `pedido.html` — Formulario pedido cliente (nombre, email, teléfono, dirección, productos, cantidades, observaciones) — *sin API conectada*
  - `empleado.html` — Formulario registro empleado (nombre, cédula, email, teléfono, cargo, fecha nacimiento, contraseña) — *sin API conectada*
  - `error.html` — Página de error genérica
  - `css/styles.css` — Estilos compartidos (variables CSS, grid, tablas, formularios, KPIs, responsive)
  - `js/app.js` — Lógica compartida:
    - Menú hamburguesa accesible (ARIA)
    - Validación declarativa por `data-rules` (req, email, cedula, adult, pos, min8)
    - Helper `window.api(path, opts)` — fetch con JSON, manejo de errores, base `/api`

- **Carpeta `documentos/`** — Entregables académicos del curso (PDF/DOCX):
  - BD, modelo de datos, informe de entregables, maquetas HTML, usabilidad/accesibilidad, POO, prototipos, etc.

### [Pendiente] (detectados al revisar código inicial)
- No había `.gitignore` → credenciales y `node_modules` podían subirse a repo
- No había `.env` ni carga de `dotenv` en `server.js` → Supabase client sin credenciales reales
- Endpoints `/api/productos` (GET, POST, PATCH stock) **no existían** en versión inicial
- Tablas Supabase (`producto`, `categoria`, `lote`, `movimiento`, `pedido`, `empleado`) pendientes de crear

---

## [v0.1.1] — 2026-12-03 — Seguridad y configuración: .gitignore + .env + dotenv

### [Agregado]
- **`.gitignore`** — Exclusiones críticas para repositorio Git:
  - `node_modules/` — dependencias (se regeneran con `npm install`)
  - `.env`, `.env.local`, `.env.*.local` — **credenciales Supabase (NUNCA commitear)**
  - Logs, builds, IDE, OS, temporales

- **`.env`** (archivo local, no versionado) — Variables de entorno requeridas:
  ```env
  SUPABASE_URL=https://<proyecto>.supabase.co
  SUPABASE_KEY=<anon_o_service_role_key>
  PORT=3000
  ```
  **Por qué**: Separar configuración/secrets del código. Permite distinto `.env` por entorno (dev/staging/prod) sin tocar `server.js`.

- **`require('dotenv').config()`** en `server.js` (línea 1) — Carga automática de `.env` a `process.env` **antes** de cualquier `process.env.*`.

### [Modificado]
- **`server.js`** — Reorganización de imports (orden correcto):
  ```js
  require('dotenv').config();        // 1º: carga .env
  const express = require("express");
  const path = require("path");
  const { createClient } = require("@supabase/supabase-js"); // 2º: import supabase
  ```
  - Cliente Supabase instanciado con variables de entorno:
    ```js
    const supabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_KEY
    );
    ```
  - **Por qué**: Sin esto, `SUPABASE_URL/KEY` eran `undefined` → cliente fallaba silenciosamente.

### [Detalle técnico]
- **Archivos creados**: `.gitignore`, `.env` (local)
- **Archivos modificados**: `server.js` (líneas 1-12)
- **Cómo se ajustó**: Edit manual de `server.js` moviendo `dotenv.config()` al tope y agregando `createClient` con `process.env.*`
- **Validación**: `console.log(process.env.SUPABASE_URL)` tras `dotenv.config()` confirma carga correcta

---

## [v0.1.2] — 2026-12-03 — API Productos: GET / POST / PATCH stock

### [Agregado]
- **`GET /api/productos`** (líneas 25-33 `server.js`):
  ```js
  app.get("/api/productos", async (req, res) => {
    try {
      const { data, error } = await supabase.from("producto").select("*");
      if (error) throw error;
      res.json(data);
    } catch (err) {
      res.status(500).json({ mensaje: err.message });
    }
  });
  ```
  - Lee tabla `producto` completa (`SELECT *`)
  - Respuesta: array de objetos (o `[]` si vacío)
  - Error 500 con `{ mensaje: "..." }` si falla Supabase (tabla inexistente, red, permisos)

- **`POST /api/productos`** (líneas 36-70) — Crear producto con stock inicial:
  - Body: `{ nombre, descripcion, precio, id_categoria, stock }`
  - Validación: `nombre` obligatorio (400 si falta)
  - Resolución categoría automática:
    1. Si viene `id_categoria` → úsalo
    2. Si no, busca primera categoría existente
    3. Si no hay ninguna, crea categoría "General" y usa su ID
  - Defaults: `precio=0`, `stock=0`
  - Inserta en `producto` y devuelve fila creada (201)

- **`PATCH /api/productos/:id/stock`** (líneas 73-124) — Actualizar stock por tipo:
  - Params: `id` (id_producto)
  - Body: `{ cantidad, tipo }` donde `tipo ∈ {entrada, salida, merma, ajuste}`
  - Validaciones: `cantidad` número > 0 (400 si no)
  - Lógica de stock:
    - `entrada` → `nuevo = actual + cantidad`
    - `salida` / `merma` → `nuevo = actual - cantidad` (bloquea si `< 0` → 400)
    - `ajuste` → `nuevo = cantidad` (set absoluto)
  - Actualiza BD y devuelve `{ producto, stock_anterior, stock_nuevo }`
  - **Manejo especial**: Si error menciona "stock" (columna inexistente) → 500 con instrucción SQL exacta para agregarla

### [Por qué se agregaron estos endpoints]
- **GET**: `inventario.html` necesita listar productos para tabla + KPIs
- **POST**: `lote.html` registra producción → crea producto con stock inicial
- **PATCH stock**: `movimiento.html` registra entradas/salidas/merma/ajuste → actualiza stock atómico
- **Diseño**: Separar "crear producto" (POST) de "mover stock" (PATCH) permite trazabilidad futura (tabla `movimiento` aparte)

### [Detalle técnico]
- **Archivo modificado**: `server.js` (líneas 25-124 agregadas)
- **Patrón usado**: `try/catch` + `supabase.from().select/insert/update` + `res.status().json()`
- **Validación temprana**: 400 para errores de cliente (faltan datos, stock insuficiente)
- **Error 500 genérico**: Captura cualquier fallo de BD/red y devuelve mensaje legible

---

## [v0.1.3] — 2026-12-04 — Ajuste confirmación endpoint GET /api/productos + dotenv

### [Modificado]
- **`server.js`** — Confirmación y limpieza:
  - `require('dotenv').config()` ya estaba en línea 1 (v0.1.1)
  - Cliente Supabase ya instanciado con `process.env.*` (v0.1.1)
  - `GET /api/productos` ya existía con try/catch y 500 (v0.1.2)
  - **Acción**: Revisión completa — no se requirieron cambios de lógica, solo verificación de que el flujo `.env → dotenv → supabase client → endpoints` funciona encadenado correctamente.

### [Validación manual realizada]
- `node server.js` → levanta en puerto 3000
- `curl http://localhost:3000/api/salud` → `{ "estado": "ok", ... }`
- `curl http://localhost:3000/api/productos` → `[]` (o datos si tabla existe) / 500 si tabla `producto` no existe en Supabase

---

## [v0.1.4] — 2026-12-04 — Lotes reales: tabla, API y frontend con trazabilidad

### [Agregado]
- **Tabla `lote` en Supabase** (SQL para migración):
  ```sql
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
  CREATE INDEX idx_lote_producto ON lote(id_producto);
  CREATE INDEX idx_lote_fecha ON lote(fecha_produccion);
  ```
  **Por qué**: Trazabilidad completa de cada producción (qué, cuánto, cuándo, vencimiento, lote único).

- **Endpoints API para lotes** (`server.js`):
  - `GET /api/lotes` — lista lotes con join a `producto` (nombre), orden descendente por fecha
  - `POST /api/lotes` — registra lote **y** actualiza stock del producto (entrada) en transacción lógica:
    - Body: `{ numero_lote, id_producto, cantidad, fecha_produccion, fecha_vencimiento, observaciones }`
    - Validaciones: lote único, producto existe, cantidad > 0, vencimiento > producción
    - Respuesta 201: `{ lote, producto: { ..., stock_anterior, stock_nuevo } }`
    - Errores: 400 (validación), 404 (producto), 409 (lote duplicado), 500 (BD)

- **`lote.html` reescrito completamente** para consumir API real:
  - Carga productos en `<select>` desde `GET /api/productos` al iniciar
  - Genera nº lote sugerido automático (`L-YYYYMMDD-XXX`)
  - Fechas por defecto: hoy y hoy (usuario ajusta)
  - Validación cliente: requeridos, cantidad positiva, `fecha_vencimiento > fecha_produccion`
  - Envía todos los campos a `POST /api/lotes`
  - Muestra feedback con nº lote y cambio de stock

### [Modificado]
- **`lote.html`** — Antes: maqueta que hacía `POST /api/productos` perdiendo datos de lote. Ahora: formulario completo con trazabilidad real.
- **`server.js`** — Agregados endpoints `/api/lotes` (GET/POST) al final del archivo.

### [Detalle técnico]
- **Archivos creados/modificados**: `server.js` (endpoints), `public/lote.html` (reescrito)
- **Patrón**: Transacción lógica en dos pasos (INSERT lote → UPDATE producto.stock) — si falla el 2º, el lote queda creado (se podría compensar con DELETE en catch, pero se deja para simplicidad MVP)
- **Unicidad**: `numero_lote UNIQUE` en BD + check en API (409)
- **FK**: `id_producto REFERENCES producto(id_producto)` — integridad referencial

---

## [v0.1.5] — 2026-12-04 — Autenticación real: login, sesión y protección de rutas

### [Agregado]
- **Dependencias**: `bcryptjs` (hash de contraseñas) y `express-session` (sesiones server-side).
- **Columna `password_hash` en `empleado`** (SQL, ver más abajo). El modelo original no tenía contraseña.
- **Backend (`server.js`)**:
  - `POST /api/login` — valida `correo` + `clave` contra `empleado`, compara con `bcrypt.compare`. Respuesta genérica 401 "Correo o contraseña incorrectos." (no revela si el correo existe).
  - `POST /api/logout` — destruye la sesión y limpia cookie `connect.sid`.
  - `GET /api/me` — devuelve el usuario en sesión (401 si no hay).
  - `POST /api/empleados` — registra empleado con contraseña cifrada (requiere sesión). Resuelve `cargo` por nombre (lo crea si no existe) y evita duplicados (409).
  - Middleware `requireAuth` aplicado a `/api/productos` (GET/POST/PATCH), `/api/lotes` (GET/POST) y `/api/empleados`.
  - Middleware de protección de páginas (`/inventario.html`, `/lote.html`, `/movimiento.html`, `/pedido.html`, `/empleado.html`, `/error.html`) **antes** de `express.static`: redirige a `/index.html` sin sesión.
  - Sesión con cookie `httpOnly`, `sameSite=lax`, 8 h, `secure` en producción, secreto `SESSION_SECRET`.
- **Frontend**:
  - `index.html` ahora envía a `POST /api/login` (`data-api="true"`), muestra errores reales y redirige a `inventario.html` solo si las credenciales son válidas.
  - `empleado.html` incluye campo **Contraseña** y envía a `POST /api/empleados`.
  - `js/app.js`: enlaces `[data-logout]` cierran sesión vía `POST /api/logout`; `window.api()` redirige a `/index.html` ante 401 (salvo en `/login`).
  - Enlaces "Cerrar sesión" de las 6 páginas marcados con `data-logout`.

### [Modificado]
- `server.js`: se añadió `express-session` + `bcryptjs`, `requireAuth`, guard de páginas y rutas de auth.
- `package.json`: nuevas dependencias `bcryptjs@^3.0.3`, `express-session@^1.19.0`.
- `index.html`: ya no redirige con `data-next`; el acceso depende del backend.
- `empleado.html`: formulario conectado a API con contraseña.

### [Seguridad]
- Contraseñas **nunca** en texto plano (bcrypt, 10 rondas).
- Mensaje de login genérico para evitar enumeración de correos.
- API y páginas internas bloqueadas sin sesión.
- `.env` debe incluir `SESSION_SECRET` (además de `SUPABASE_URL` y `SUPABASE_KEY`).

### [SQL requerido]
```sql
-- 1) Columna de contraseña
ALTER TABLE empleado ADD COLUMN IF NOT EXISTS password_hash TEXT;

-- 2) Cargo base
INSERT INTO cargo (nombre) VALUES ('Administrador')
ON CONFLICT (nombre) DO NOTHING;

-- 3) Empleado semilla (correo: admin@controlpan.com / contraseña: Admin1234)
INSERT INTO empleado (nombres, apellidos, cedula, fecha_nacimiento, correo, id_cargo, password_hash)
SELECT 'Admin','Sistema','0000000000','1990-01-01','admin@controlpan.com', c.id_cargo,
       '$2b$10$uGByTiJZAt3Mo5lTd03KB..vgl2HFdmDpOftMu1zd5xjfaN2NwV/i'
FROM cargo c
WHERE c.nombre = 'Administrador'
ON CONFLICT (correo) DO UPDATE SET password_hash = EXCLUDED.password_hash;
```

### [Validación realizada]
- `/api/salud` → 200 (público).
- `/api/productos` sin sesión → 401.
- `/api/me` sin sesión → 401.
- `/inventario.html` sin sesión → 302 a `/index.html`.
- `/api/login` sin datos → 400.
- Esquema confirmado en Supabase: columna `password_hash` OK, cargo "Administrador" OK, empleado semilla OK.
- Se restableció el hash del admin semilla a `Admin1234` y se verificó el flujo completo: login 200, `/api/me` 200, `/api/productos` 200 con sesión, `/inventario.html` 200 con sesión, logout 200 y 401 tras logout.
- `SESSION_SECRET` agregado a `.env` (64 caracteres, valor no expuesto). El servidor arranca con 4 variables y el login sigue respondiendo 200 con la cookie firmada.

---

## [v0.1.6] — 2026-12-04 — Datos semilla de productos (desplegable de lotes)

### [Agregado]
- Productos en Supabase `producto`:
  - `Hamburguesa Artesanal` (id 21)
  - `Hamburguesa Brioche` (id 22)
  - Ambos con categoría `General` (id 5), `precio = 0`, `stock = 0`.

### [Corregido]
- El desplegable **Producto** de `lote.html` salía vacío porque la tabla `producto` no tenía registros. Ahora carga los dos productos desde `GET /api/productos`.

### [Detalle técnico]
- Inserción directa vía cliente Supabase (script temporal eliminado). No se modificó código de la aplicación.
- `lote.html` ya cargaba productos desde la API; el problema era ausencia de datos, no un bug de código.

### [Validación]
- `GET /api/productos` con sesión devuelve ambos productos (id 21 y 22).

---

## [v0.1.7] — 2026-12-04 — Módulo de movimientos real (historial + trazabilidad lote)

### [Agregado]
- **`GET /api/movimientos`** (sesión): historial con joins a `lote`, `producto` y `empleado`, ordenado por fecha descendente (máx. 200).
- **`POST /api/movimientos`** (sesión): registra `{id_lote, tipo, cantidad, motivo}`.
  - `id_empleado` se toma de `req.session.user`.
  - Valida lote existente, tipo (`entrada|salida|ajuste|merma`), cantidad entera > 0 y motivo obligatorio.
  - `salida`/`merma`: valida disponible del lote **y** stock del producto; bloquea negativos.
  - `ajuste`: fija el disponible del lote en `cantidad` y ajusta el stock del producto por la diferencia.
  - Actualiza `producto.stock` y guarda el movimiento; si el registro falla, **revierte el stock** (compensación).
- **`GET /api/lotes`** ahora devuelve `producto.stock` y `disponible` (unidades restantes del lote calculadas desde el historial).
- **Cálculo de disponible por lote** (`calcularDisponible`): relee los movimientos en orden (`entrada` suma, `salida`/`merma` resta, `ajuste` fija). Soporta lotes antiguos sin historial usando `lote.cantidad` como saldo base.

### [Modificado]
- **`POST /api/lotes`**: además de crear el lote y sumar stock, registra un movimiento de **entrada** con motivo `Producción del lote <numero>`. Si el movimiento o el stock fallan, se revierte el lote (compensación).
- **`public/movimiento.html`** reescrito:
  - El selector **Lote** carga lotes reales desde `GET /api/lotes` (antes mostraba productos).
  - Envía a `POST /api/movimientos` con `id_lote`, `tipo`, `cantidad` y `motivo` (antes el motivo se descartaba).
  - Muestra stock del producto y disponible del lote al seleccionar.
  - Nueva sección **Últimos movimientos** (tabla en escritorio, tarjetas en móvil) con fecha, tipo, lote, producto, cantidad, motivo y empleado.
  - Mensaje de éxito con `stock anterior → nuevo` y `disponible anterior → nuevo`.

### [Corregido]
- El módulo de movimientos ya **no es una maqueta**: guarda historial real en `movimiento` y respeta el modelo de BD (`id_lote` + `id_empleado`).
- Se eliminó la inconsistencia de usar `id_producto` como si fuera `id_lote`.
- El `motivo` ya se persiste.

### [Datos]
- Se limpiaron movimientos/lote de prueba generados durante la verificación.
- Se hizo **backfill** de la entrada de producción del lote existente `L-20261204-428` (10 und), para que su historial y disponible sean coherentes.

### [Validación realizada]
- Login admin → 200.
- `GET /api/lotes` → lote 3 con `disponible: 10` y `producto.stock: 10`.
- `GET /api/movimientos` → historial con joins correctos (lote, producto, empleado).
- `POST /api/movimientos`:
  - entrada 5 → stock 10→15, disponible 10→15 (201).
  - salida 2 → stock 15→13, disponible 15→13 (201).
  - merma 1 → stock 13→12, disponible 13→12 (201).
  - ajuste a 10 → stock 12→10, disponible 12→10 (201).
  - salida 9999 → 400 "solo tiene 10 unidades disponibles".
  - tipo inválido → 400.
  - sin motivo → 400.
- `POST /api/lotes` de prueba → crea lote y movimiento `Producción del lote ...` (201).
- `movimiento.html` con sesión → 200; sin sesión → 302 a `/index.html`.
- Sintaxis `server.js` y script inline de `movimiento.html` → OK.

---

## [v0.1.8] — 2026-12-04 — Módulo de pedidos real (clientes, detalle, factura e inventario FIFO)

### [Auditoría previa]
- `public/pedido.html` era una **maqueta estática**: clientes y productos escritos a mano, sin llamada a la API, sin resumen dinámico y sin persistencia.
- Las tablas `cliente`, `pedido`, `detalle_pedido` y `factura` **ya existían** en Supabase, pero no había endpoints que las usaran.
- El inventario real vive en los **lotes** (`movimiento`), no solo en `producto.stock`. Un pedido que solo reste `producto.stock` dejaría los lotes inconsistentes.

### [Agregado]
- **`GET /api/clientes`** (sesión): lista clientes ordenados por nombre.
- **`POST /api/clientes`** (sesión): registra `{nombre, documento, telefono, direccion}`.
  - Valida obligatorios y longitudes (`nombre` ≤ 100, `documento` y `telefono` ≤ 20).
  - Documento duplicado → `409`.
- **`GET /api/pedidos`** (sesión): historial con joins a `cliente`, `empleado`, `detalle_pedido` (con `producto`) y `factura`, ordenado por `fecha_pedido` desc (máx. 200).
- **`POST /api/pedidos`** (sesión): registra un pedido con varias líneas.
  - Body: `{id_cliente, fecha_entrega, items:[{id_producto, cantidad, precio_unitario}]}`.
  - Crea `pedido` en estado `pendiente`, su `detalle_pedido` y su `factura`.
  - **Descuenta inventario al crear**: asigna primero los lotes que vencen antes (FIFO por `fecha_vencimiento`) y solo lotes vigentes (`fecha_vencimiento >= hoy`).
  - Cada asignación crea un movimiento `salida` en `movimiento` con motivo `Pedido #<id> · <cliente>`, y actualiza `producto.stock`.
  - Valida cliente existente, fecha no anterior a hoy, al menos una línea, cantidades enteras > 0, producto no repetido, precio ≥ 0 y existencias suficientes.
  - **Compensación**: si falla cualquier paso, revierte stock, movimientos, detalle, factura y pedido.
- **`PATCH /api/pedidos/:id/estado`** (sesión): cambia un pedido `pendiente` a `entregado` o `cancelado`.
  - `entregado`: solo cambia el estado (el inventario ya se descontó al crear).
  - `cancelado`: busca las salidas del pedido por el prefijo de motivo, crea movimientos de `entrada` en los mismos lotes y repone `producto.stock`.
  - Estados finales no se pueden volver a cambiar (`409`).

### [Modificado]
- **`public/pedido.html`** reescrito por completo:
  - **Clientes reales** desde `GET /api/clientes` (antes eran opciones fijas).
  - **Productos reales** desde `GET /api/productos` + disponibilidad desde `GET /api/lotes`.
  - **Varias líneas por pedido** (producto, cantidad y precio unitario) con subtotal, agregar/quitar y validación de producto repetido.
  - **Recuadro Resumen a la derecha con actualización en vivo** (cliente, entrega, productos, unidades y total) como recordatorio mientras se llena el formulario.
  - Formulario **Registrar cliente** en la misma página; al guardar, el cliente aparece y queda seleccionado.
  - Sección **Últimos pedidos** (tabla en escritorio, tarjetas en móvil) con estado, unidades, total y acciones **Entregado / Cancelar**.
  - Mensajes de éxito con número de pedido, unidades, total y lotes descontados.
  - Fecha de entrega con mínimo en hoy; cantidades y precios con campos numéricos.
- **`public/css/styles.css`**: estilos para líneas de pedido (`.linea`, `.lineas`, `.acciones-pedido`) y badge de estado entregado (`.badge.ok`).

### [Corregido]
- El módulo de pedidos ya **no es una maqueta**: persiste en `pedido`, `detalle_pedido` y `factura`, y descuenta inventario de forma auditable.
- Se eliminó la inconsistencia de descontar solo `producto.stock` sin tocar los lotes.
- El resumen ya no queda fijo: se actualiza con cada cambio del formulario.

### [Validación realizada]
- Login admin → 200.
- `POST /api/clientes` → 201; documento > 20 → 400; documento duplicado → 409; sin teléfono → 400.
- `POST /api/pedidos` con 1 und → 201; `detalle_pedido` y `factura` (total 1000) creados; `salida` registrada; stock 50→49 y lote 3→2.
- `GET /api/pedidos` → pedido con cliente, empleado, detalle, producto y factura.
- `PATCH .../estado` a `entregado` → 200; intento de cancelarlo después → 409.
- Pedido de 2 und → lote 2→0; `cancelado` → lote 0→2 y stock repuesto (47→49).
- Cantidad excesiva → 400 "Disponible: 2 und".
- Producto repetido → 400.
- Cliente inexistente → 404.
- Estado inválido → 400.
- Fecha anterior a hoy → 400.
- `pedido.html` con sesión → 200; sin sesión → 302 a `/index.html`.
- Sintaxis de `server.js` y script inline de `pedido.html` → OK.
- Datos de prueba eliminados; se conservaron los 3 movimientos originales, `stock: 50`, lote con `disponible: 3`, sin pedidos y con el cliente existente.

### [Observación de datos]
- El producto 21 tiene `stock: 50` pero sus lotes solo suman `disponible: 3`. Esa diferencia viene de cambios directos de stock (endpoint antiguo `PATCH` o edición manual) que no generan movimientos. El módulo de pedidos vende correctamente solo las 3 unidades de lotes vigentes.
- Para reconciliar: definir el conteo físico real y hacer una corrección única. Un solo `ajuste` no corrige el desfase porque también mueve el stock por la diferencia. Después de reconciliar, usar solo `POST /api/movimientos` para que stock y lotes se mantengan alineados.

---

## [v0.1.9] — 2026-12-11 — Panel real: alertas de vencimiento y lotes en existencia (RF-02/RF-03)

### [Agregado]
- **`public/inventario.html`** — el panel dejó de ser estático:
  - **KPIs reales** calculados desde los lotes: unidades en lotes vigentes, lotes vigentes y lotes por vencer (≤ 3 días).
  - **Alerta dinámica de vencimientos** (`#alerta-venc`): avisa cuántos lotes vencen en 3 días o menos y cuántos ya vencieron con unidades. Si no hay ninguno, la alerta se oculta.
  - **Listado “Lotes en existencia”** con lote, producto, disponible, fecha de vencimiento e insignia de estado (`Vigente`, `Por vencer`, `Vencido`). Tabla en escritorio y tarjetas en móvil.
  - **Aviso de desfase** (`#alerta-desfase`): compara `producto.stock` con la suma de sus lotes y avisa cuando no coinciden, para no vender sobre datos inconsistentes.
  - **Fecha real** en el texto de bienvenida (`al DD/MM/AAAA`) y total de unidades en lotes vigentes.

### [Modificado]
- **`public/inventario.html`** — carga `GET /api/productos` y `GET /api/lotes` en paralelo con `Promise.all`; se eliminaron la fecha fija “20/10/2026” y la alerta fija “2 lotes vencen en menos de 3 días”.
- **`public/css/styles.css`** — nueva insignia `.badge.bad` para lotes vencidos.

### [Corregido]
- RF-03 (alertar lotes próximos a vencer) ya se calcula con datos reales y no con texto de maqueta.
- El panel muestra el inventario por lote (RF-02) además del total por producto.

### [Validación realizada]
- `POST /api/login` → 200; `GET /api/lotes` → 200; `GET /inventario.html` con sesión → 200.
- El HTML servido ya no contiene la fecha ni la alerta fijas.
- Datos al momento de la prueba: lote `L-20261204-428` con `disponible: 0` y producto con `stock: 47`; el panel muestra “sin unidades en lotes” y el aviso de desfase.

### [Observación de datos]
- El lote 3 llegó a 0 unidades por los movimientos registrados (10 de producción − 5 salida − 2 merma − 3 del pedido #3). El desfase `stock: 47` vs `lotes: 0` sigue pendiente de reconciliación con el conteo físico real.

---

## [v0.1.10] — 2026-12-11 — Documentación de procesos

### [Agregado]
- **`docs/PROCESOS.md`** — manual de procesos del sistema, basado en el código real:
  - Arquitectura por capas, orden del middleware y formato de errores.
  - Proceso de autenticación y sesión (flujo, validaciones, seguridad y deuda).
  - Registro de lotes (transacción lógica y compensaciones).
  - Movimientos de inventario (fórmula de `disponible`, efecto por tipo y reversión).
  - Registro de clientes.
  - Registro de pedidos (validaciones, FIFO por vencimiento, factura, compensación y máquina de estados).
  - Cancelación de pedidos (reposición por prefijo de motivo).
  - Panel de inventario (KPIs, clasificación por vencimiento, alertas y aviso de desfase).
  - Registro de empleados.
  - Matriz completa de endpoints, estado actual de datos, deuda técnica y verificación rápida.

### [Modificado]
- **`AGENTS.md`** — se agregó la referencia al manual de procesos.

### [Detalle técnico]
- La documentación se elaboró leyendo `server.js` y `public/*.html`; no se modificó lógica de la aplicación.
- Se dejaron explícitas las dependencias frágiles: prefijo `Pedido #<id> · ` para cancelar, entrada `Producción del lote ...` para calcular el disponible y el endpoint legado que no genera movimiento.

### [Validación]
- Contraste de cada proceso con su endpoint y sus validaciones en `server.js`.
- Datos de ejemplo tomados del estado real: producto 21 con `stock: 47` y lote `L-20261204-428` con `disponible: 0`.

---

## [v0.1.11] — 2026-12-11 — Reinicio de datos y recarga del catálogo

### [Datos]
- Se vació el inventario: 0 lotes y 0 movimientos, y todos los productos quedaron con `stock: 0`.
- Se eliminó también el historial restante: pedidos, `detalle_pedido`, facturas y clientes.
- Se recargó el catálogo con tres productos (categoría `General`, precio 0, stock 0):
  - `Hamburguesa Artesanal` (id 23)
  - `Hamburguesa Brioche` (id 24)
  - `Hamburguesa Ajonjolí Negro` (id 25)

### [Validación]
- `POST /api/productos` → `201` para los tres productos.
- `GET /api/productos` → 3 registros con `stock: 0`.
- `GET /api/lotes`, `GET /api/movimientos`, `GET /api/pedidos` y `GET /api/clientes` → `200` con 0 registros.
- Login admin → `200`; páginas internas → `200`.

### [Pendiente]
- No existe pantalla para crear productos: `POST /api/productos` solo se puede usar por API. Con el catálogo vacío, `lote.html` no permite registrar el primer lote hasta que exista al menos un producto.

---

## [v0.1.12] — 2026-12-11 — Alta de productos desde el panel

### [Agregado]
- **`public/inventario.html`** — sección **“Nuevo producto”**:
  - Campos: nombre (obligatorio, ≤ 100), precio unitario (≥ 0) y descripción opcional.
  - Envía a `POST /api/productos` con `stock: 0`; el inventario entra después por lotes para no crear desfases.
  - Mensajes de éxito y error en la misma sección, y refresco automático de la tabla y del filtro.
  - El botón “Nuevo producto” de las acciones lleva a la sección.
- **`public/lote.html`** — aviso cuando no hay productos, con enlace a `inventario.html#nuevo-producto`.

### [Corregido]
- **`public/lote.html`** — el `<h1>` cerraba con `</p>`.
- **`public/inventario.html`** — el selector de producto se reconstruye al recargar, evitando opciones duplicadas.

### [Validación]
- `POST /api/productos` → `201` (ya probado con los tres productos del catálogo).
- Páginas servidas con el nuevo formulario y el aviso (verificado por HTTP).
- Prueba interactiva en navegador pendiente por el bloqueo del shell.

---

## [v0.1.13] — 2026-12-11 — Estado de vencimiento por producto

### [Agregado]
- **`public/inventario.html`** — la tabla de productos ahora muestra **Vence** y **Estado** (`Vigente`, `Por vencer`, `Vencido`, `Sin lotes`), calculados con el lote más urgente de cada producto, igual que en “Lotes en existencia”.
- **`public/inventario.html`** — tarjetas de producto para móvil y tableta (antes la tabla de productos solo se veía desde 1024 px). Los filtros de búsqueda y producto también ocultan las tarjetas.

### [Modificado]
- **`public/inventario.html`** — se retiró la columna “Categoría”, que mostraba el `id_categoria` (5) en lugar del nombre.

### [Validación]
- Página servida con las nuevas columnas, la lista móvil y la sección “Nuevo producto” (verificado por HTTP).
- Prueba interactiva pendiente por el bloqueo del shell.

---

## [v0.1.14] — 2026-12-11 — Edición de productos y precios en pesos

### [Agregado]
- **`PATCH /api/productos/:id`** — edita `nombre`, `descripcion` y `precio` de un producto (el stock no se toca: sigue entrando por lotes y movimientos).
  - Valida nombre no vacío y ≤ 100 caracteres, descripción ≤ 200 y precio numérico ≥ 0.
  - Responde `400` sin campos o con datos inválidos, `404` si el producto no existe.
- **`public/inventario.html`** — columna **Acciones** con botón **Editar** (también en las tarjetas móviles) que abre un diálogo con nombre, precio y descripción. Al guardar refresca la tabla y el filtro.

### [Modificado]
- **`public/inventario.html`** — el precio se muestra formateado en pesos (`$ 7.200`) con `toLocaleString('es-CO')`, igual que en pedidos.
- **`public/css/styles.css`** — estilos del `dialog` y su fondo.

### [Datos]
- Los tres productos quedaron con **precio 7200 COP**: `Hamburguesa Artesanal` (23), `Hamburguesa Brioche` (24) y `Hamburguesa Ajonjolí Negro` (25).

### [Validación realizada]
- `node --check server.js` → sin errores; scripts inline de `inventario`, `lote`, `pedido` y `movimiento` compilan.
- `PATCH /api/productos/23|24|25 {precio:7200}` → `200`; `GET /api/productos` devuelve 7200 en los tres.
- Casos de error: precio negativo o no numérico → `400`; nombre vacío → `400`; nombre de 101 caracteres → `400`; cuerpo vacío → `400`; producto inexistente → `404`.
- Sin sesión, `GET /api/productos` y `PATCH /api/productos/:id` → `401`.
- Resto de módulos intacto: 0 lotes, 0 movimientos, 0 pedidos, 0 clientes; `/inventario.html` → `200` con diálogo, botón Editar y columna Acciones.

---

## [v0.1.15] — 2026-12-11 — Documentación de cierre y estado del proyecto

### [Agregado]
- **`docs/PROCESOS.md`** — nueva sección **14 “Recorrido completo desde cero”**: orden mínimo para operar sobre una base vacía (producto → lote → movimiento → cliente → pedido → estado), reglas que se deben recordar y límites actuales de la app.
- **`public/README.md`** — tabla de acciones por página, estado inicial y orden de arranque, y enlaces a la documentación del proyecto.

### [Modificado]
- **`CHANGELOG.md`**:
  - La sección `v0.2.0` dejó de ser una plantilla: ahora resume el estado real del sistema y los próximos pasos priorizados.
  - Bitácora actualizada con las entradas de v0.1.9 a v0.1.15 (panel, manual, reinicio, catálogo, alta y edición de productos).
  - Checklist de entrega al día: endpoints y pantallas verificadas marcadas; quedan pruebas automatizadas, límite de intentos y el commit.

### [Validación realizada]
- Lo documentado se contrastó contra `server.js` y las páginas reales.
- Estado de datos verificado por API: 3 productos a 7200 COP, 0 lotes, 0 movimientos, 0 pedidos y 0 clientes.
- Las 6 páginas responden `200` con sesión.

---

## [v0.1.16] — 2026-12-11 — Suite de pruebas E2E

### [Agregado]
- **`tests/e2e.js`** — suite de extremo a extremo contra el servidor y la base reales, sin dependencias nuevas:
  - **Salud, sesión y guard**: `/api/salud`, login sin datos (`400`), clave incorrecta (`401`), login válido (`200` + cookie), `/api/me`, redirección de páginas protegidas y `401` en API sin sesión.
  - **Catálogo**: alta (`201`), validación de nombre, edición de precio (`200`), precio negativo (`400`), producto inexistente (`404`).
  - **Lotes**: fechas invertidas (`400`), registro con entrada y stock (`201`), número duplicado (`409`), `disponible` calculado.
  - **Movimientos**: motivo obligatorio, tipo inválido, salida, merma, exceso (`400`), ajuste absoluto e historial completo del lote.
  - **Clientes**: teléfono obligatorio (`400`), alta (`201`) y documento duplicado (`409`).
  - **Pedidos**: fecha pasada, sin líneas, producto repetido, cliente inexistente, cantidad excesiva; creación con FIFO, descuento de stock y factura; estado inválido, entrega (`200`), bloqueo tras entregar (`409`); cancelación con reposición y movimientos auditables.
  - **Empleados**: contraseña corta (`400`), alta (`201`) sin exponer `password_hash` y correo duplicado (`409`).
- **`package.json`** — script `npm test` → `node tests/e2e.js`.

### [Detalles de implementación]
- Cada ejecución usa datos temporales con la marca `E2E-<timestamp>`.
- Al terminar, la suite elimina con el cliente de Supabase todo lo creado (factura → detalle → pedido → movimiento → lote → cliente → producto → empleado) y compara los conteos iniciales y finales.
- No imprime credenciales ni valores de `.env`.

### [Validación realizada]
- `npm test` → **46/46 pruebas correctas**.
- Conteos iniciales y finales idénticos: 3 productos, 0 lotes, 0 movimientos, 0 pedidos, 0 clientes.
- La limpieza reportó `ok` en las ocho tablas afectadas.

---

## [v0.1.17] — 2026-12-11 — Eliminación segura de productos

### [Agregado]
- **`DELETE /api/productos/:id`** — elimina un producto solo si no tiene historial:
  - `404` si no existe.
  - `409` si tiene lotes registrados o aparece en `detalle_pedido`, para no romper trazabilidad ni facturas.
  - `200` con el producto eliminado cuando no hay dependencias.
- **`public/inventario.html`** — botón **Eliminar** en la columna Acciones (tabla y tarjetas móviles) con confirmación que muestra el nombre del producto.
- **`public/css/styles.css`** — estilo `.btn.danger` para acciones destructivas.

### [Modificado]
- **`tests/e2e.js`** — cuatro pruebas nuevas: `DELETE` sin sesión (`401`), producto inexistente (`404`), eliminación de producto sin historial (`200`) y bloqueo de producto con lotes (`409`).
- **`docs/PROCESOS.md`** — sección 9.4 “Eliminación”, matriz de endpoints y límites actualizados.
- **`AGENTS.md`** — endpoint `DELETE` documentado.

### [Validación realizada]
- `npm test` → **50/50 pruebas correctas**; conteos iniciales y finales idénticos (3 productos, 0 lotes, 0 movimientos, 0 pedidos, 0 clientes).
- `/inventario.html` → `200` con botón Eliminar, confirmación y estilos.
- Scripts inline de las cuatro páginas compilan sin errores.

---

## [v0.1.18] — 2026-12-12 — Edición y eliminación de clientes

### [Agregado]
- **`PATCH /api/clientes/:id`** — edita `nombre`, `documento`, `telefono` y `direccion` con las mismas validaciones del alta (documento único incluido); `404` si no existe.
- **`DELETE /api/clientes/:id`** — elimina clientes **sin pedidos**; responde `409` si tiene pedidos registrados, `404` si no existe.
- **`public/pedido.html`** — lista **Clientes registrados** con **Editar** y **Eliminar**:
  - Editar carga los datos en el formulario y cambia el botón a “Guardar cambios”, con “Cancelar edición”.
  - Eliminar pide confirmación con el nombre del cliente.
- **`public/css/styles.css`** — estilos de la lista de clientes.

### [Modificado]
- **`tests/e2e.js`** — nueve pruebas nuevas de clientes: `PATCH` sin sesión, actualización, documento vacío, inexistente, documento duplicado; `DELETE` sin sesión, inexistente, sin pedidos y bloqueo con pedidos.

### [Validación realizada]
- `npm test` → **59/59 pruebas correctas**; la base queda con los mismos conteos (3 productos, 0 lotes, 0 movimientos, 0 pedidos, 0 clientes).
- `/pedido.html` → `200` con lista de clientes, botones Editar/Eliminar y estilos cargados.
- Scripts inline de las cuatro páginas compilan sin errores.

---

## [v0.1.19] — 2026-12-12 — Edición/eliminación de pedidos, sesión de 1 h y bloqueo de login

### [Agregado]
- **`PATCH /api/pedidos/:id`** — edita un pedido **pendiente** (cliente, fecha de entrega y líneas):
  - Repone el inventario de la versión anterior con movimientos de entrada.
  - Marca las salidas anteriores como `Pedido #<id> (anulado) · …` para que no se cuenten dos veces.
  - Descuenta la nueva versión con FIFO, actualiza detalle, factura y stock.
  - `404` si no existe, `409` si no está pendiente, `400` con las mismas validaciones del alta.
  - Si falla a mitad de camino, compensa y deja el pedido como estaba.
- **`DELETE /api/pedidos/:id`** — elimina un pedido **pendiente**, repone el inventario en sus lotes con movimientos de entrada y borra factura, detalle y pedido. `409` para entregados o cancelados (se conservan como historial).
- **`public/pedido.html`** — en cada pedido pendiente: **Editar** (carga cliente, fecha y productos en el formulario, muestra “Editando pedido”, botón “Guardar cambios” y “Cancelar edición”) y **Eliminar** (con confirmación). El formulario distingue alta (`POST`) de edición (`PATCH`).
- **Límite de intentos de login** — tras **3 intentos fallidos** para el mismo correo desde la misma IP, el acceso se bloquea **15 minutos** y responde `429` con los minutos restantes. El contador se limpia al iniciar sesión correctamente. Se guarda en memoria del proceso (no requiere tabla).
- **Sesión de 1 hora por inactividad** — `maxAge` pasa de 8 h a 1 h con `rolling: true`: cada petición renueva la cookie y una sesión sin actividad vuelve al inicio de sesión.

### [Modificado]
- **`server.js`** — validación de pedidos y planificación FIFO extraídas a `validarPedido()` y `planificarPedido()` para que alta y edición compartan reglas.
- **`tests/e2e.js`** — 15 pruebas nuevas: bloqueo tras 3 intentos (`429`), cookie de 1 h, edición de pedido (sin sesión, inexistente, no pendiente, cambio de cantidad/precio/fecha, auditoría, compensación, cliente inexistente) y eliminación (sin sesión, inexistente, entregado, pendiente con reposición, cancelación tras edición).

### [Corregido]
- **Compensación de la edición** — al restaurar el detalle anterior se quita `id_detalle` para que la base asigne un id nuevo (la columna es identidad); antes la reinserción fallaba en silencio y el pedido quedaba sin líneas. Se agregó una prueba que verifica que un error posterior no toca detalle ni factura.

### [Validación realizada]
- `npm test` → **74/74 pruebas correctas**; la base queda con los mismos conteos (3 productos, 0 lotes, 0 movimientos, 0 pedidos, 0 clientes).
- `/pedido.html` → `200` con aviso de edición, botón “Cancelar edición” y acciones Editar/Eliminar en el historial.
- Scripts inline de las cinco páginas compilan sin errores.

---

## [v0.1.20] — 2026-12-12 — Reportes por período y exportación CSV

### [Agregado]
- **`GET /api/reportes?desde&hasta`** — resume las ventas del período:
  - `resumen`: pedidos, vendidos, pendientes, entregados, cancelados, unidades, total y ticket promedio.
  - `porProducto`: unidades y valor facturado por producto (pedidos distintos, no líneas).
  - `porCliente`: pedidos, unidades y total por cliente.
  - `porDia`: ventas agrupadas por la fecha local del servidor.
  - Sin parámetros usa el mes en curso; fechas inválidas o un rango invertido responden `400`.
  - Los pedidos **cancelados** se informan aparte y no suman a las ventas.
- **`GET /api/exportar/inventario.csv`** — producto, descripción, precio, stock, lotes vigentes y unidades en lotes.
- **`GET /api/exportar/pedidos.csv?desde&hasta`** — pedidos del período con cliente, documento, entrega, estado, unidades y total.
- **`GET /api/exportar/movimientos.csv?desde&hasta`** — movimientos con lote, producto, motivo y empleado.
  - Los tres CSV usan separador `;`, BOM UTF-8 (tildes y eñes en Excel), saltos CRLF y `Content-Disposition: attachment` con nombre fechado.
- **`public/reportes.html`** — filtro de fechas, tarjetas de resumen, tablas de consumo por producto, ventas por cliente y por día, y botones de descarga CSV. Incluye tarjetas equivalentes para móvil y redirige al login si la sesión expiró durante la descarga.
- **Navegación** — enlace **Reportes** en todas las páginas internas.

### [Modificado]
- **`server.js`** — helpers reutilizables `rangoReporte()`, `fechaISOValida()`, `fechaLocalDe()`, `redondear()`, `generarCSV()` y `enviarCSV()`; la página `reportes.html` se suma al guard de sesión.
- **`tests/e2e.js`** — 10 pruebas nuevas: reportes sin sesión, fechas inválidas, rango invertido, agregación con deltas verificables, CSV sin sesión, cabeceras y BOM, pedido y lote presentes en los CSV, y protección de la página.
- **`public/README.md`**, **`docs/PROCESOS.md`** y **`AGENTS.md`** — sección de reportes, matriz de endpoints y documentación del formato CSV.

### [Validación realizada]
- `npm test` → **84/84 pruebas correctas**; los conteos iniciales y finales coinciden y los datos temporales se eliminan.
- Los cuatro endpoints responden `401` sin sesión y `400` con fechas inválidas.
- Los CSV verificados: content-type `text/csv`, BOM `EF BB BF`, cabecera en español y datos del período.
- Scripts inline de las seis páginas compilan sin errores.

---

## [v0.1.21] — 2026-12-12 — Gestión de lotes y capturas de pantalla

### [Agregado]
- **`PATCH /api/lotes/:id`** — corrige un lote sin borrar su historial:
  - Número (único, ≤ 50 caracteres), fechas (vencimiento posterior) y observaciones (≤ 500).
  - `cantidad` se interpreta como el **nuevo disponible**: inserta un movimiento `ajuste` (`Corrección del lote …`) y corrige el stock por la diferencia.
  - `400` si el stock quedaría negativo, `404` si el lote no existe, `409` si el número ya está usado.
  - Si falla la actualización, elimina el ajuste y repone el stock.
- **`POST /api/lotes/:id/anular`** — da de baja las unidades que quedan:
  - Registra una `merma` (`Anulación del lote …`) y resta el disponible del stock.
  - El lote y su historial se conservan; `400` si ya está en 0 y `409` si el stock no alcanza.
- **`DELETE /api/lotes/:id`** — elimina un lote **nunca usado** (solo tiene su entrada de producción): descuenta el disponible, borra movimientos y lote, con compensación si algo falla. `409` si ya tiene historial (hay que anularlo).
- **`public/lote.html`** — sección **Lotes registrados** con producto, producida, disponible, vencimiento, estado y botones **Editar / Anular / Eliminar** (estos dos solo cuando aplican), más tarjetas equivalentes en móvil. El botón **Editar** abre un diálogo con número, unidades disponibles, fechas y observaciones.
- **Publicación en GitHub** — repositorio público <https://github.com/marroquinandres26/control-del-pan>, rama `main` con el proyecto, la documentación y las capturas.
- **`scripts/capturas.js`** — genera 24 capturas reales: 18 de la aplicación (escritorio 1440×900 y móvil 390×844) en `docs/img/procedimientos/`, 4 del repositorio en GitHub y 2 de la configuración de Git (`git --version` y `git config --global --list`) en `docs/img/publicacion/`, con `puppeteer-core` y el Chrome del sistema. Crea un cliente temporal `CAP-DEMO` y lo elimina al terminar; no registra lotes, pedidos ni movimientos. Se ejecuta con `npm run capturas`.
- **`docs/CAPTURAS.md`** — índice de las imágenes, qué muestra cada una y a qué proceso corresponde, con instrucciones para regenerarlas y galería visual.
- **Anexo A en `docs/PROCESOS.md`** — las 24 capturas quedan anexadas al documento de procesos, agrupadas por flujo, más la publicación en GitHub (A.10) y la configuración de Git (A.11).

### [Modificado]
- **`server.js`** — `class ErrorNegocio` se movió junto a los helpers (antes de las rutas); helpers reutilizados `disponibleLote()` y `calcularDisponible()`.
- **`public/css/styles.css`** — `.acciones-lote` comparte estilo con `.acciones-pedido`.
- **`tests/e2e.js`** — 14 pruebas nuevas: preparación de producto y lote, `PATCH` sin sesión/inexistente/fechas invertidas/número duplicado, edición de datos, ajuste de unidades con movimiento y stock, anulación (sin sesión, con unidades, sin unidades), borrado (sin sesión, inexistente, con historial y lote virgen). La limpieza ahora reintenta con un cliente de Supabase nuevo y repite el proceso completo si hubo `fetch failed`.

### [Validación realizada]
- `npm test` → **98/98 pruebas correctas**; conteos iniciales y finales iguales (3 productos, 1 lote real, 1 movimiento, 0 pedidos, 0 clientes).
- Las 24 capturas se generaron con `npm run capturas` sin dejar datos temporales en la base.
- `node --check` limpio en `server.js`, `tests/e2e.js` y `scripts/capturas.js`.

---

## [v0.1.22] — 2026-12-14 — Gestión de empleados

### [Agregado]
- **`GET /api/empleados`** — lista las cuentas con el nombre del cargo resuelto en memoria. Nunca devuelve `password_hash`. Incluye `activo` cuando la columna existe.
- **`PATCH /api/empleados/:id`** — edita nombres, apellidos, cédula, fecha de nacimiento, correo y cargo:
  - Nombres y apellidos de 1 a 100 caracteres; cédula de 6 a 10 dígitos; correo válido.
  - `409` si el correo o la cédula ya pertenecen a otra cuenta; `404` si no existe; `400` si no hay cambios.
- **`PATCH /api/empleados/:id/clave`** — cambia la contraseña (mínimo 8 caracteres) y la vuelve a cifrar con bcrypt; nunca se devuelve.
- **`PATCH /api/empleados/:id/estado`** — activa o desactiva la cuenta con `{activo}`:
  - No permite desactivar la propia cuenta (`400`).
  - `409` si dejaría la empresa sin administradores activos.
  - Si falta la columna `empleado.activo`, responde `409` con el `ALTER TABLE` pendiente.
- **`DELETE /api/empleados/:id`** — elimina una cuenta solo si no tiene movimientos ni pedidos; no permite eliminarse a sí mismo y conserva al menos un administrador activo. Con historial, la alternativa es **desactivar**.
- **Login de cuentas desactivadas** — con la contraseña correcta responde `403` («El usuario está desactivado») y no crea sesión; una contraseña incorrecta sigue siendo `401` genérico.
- **`public/empleado.html`** — sección **Empleados registrados** con tabla en escritorio y tarjetas en móvil: estado (Activo/Inactivo) y acciones **Editar**, **Cambiar contraseña**, **Activar / Desactivar** y **Eliminar**. Diálogos con validación y mensajes de resultado. Si la columna `activo` no existe, oculta los botones de estado y explica la migración.
- **Migración opcional documentada** — `ALTER TABLE empleado ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE;` en `AGENTS.md`, `docs/PROCESOS.md` y el propio panel.

### [Modificado]
- **`server.js`** — el login lee la fila con `select("*")` para tolerar la ausencia de `activo`; la resolución de cargo del alta se extrajo a `resolverCargoId()` y se reutiliza en la edición. Helpers nuevos: `soportaActivoEmpleado()`, `listarEmpleados()`, `empleadoConCargo()` y `activosDelCargo()`.
- **`public/css/styles.css`** — `.acciones-empleado` comparte el estilo compacto de `.acciones-lote` y `.acciones-pedido`.
- **`scripts/capturas.js`** — nueva captura `15b-empleados-gestion.png` (25 en total: 19 de la app, 4 de GitHub y 2 de Git). Crea y elimina el empleado temporal `cap-demo@controlpan.com`.
- **`tests/e2e.js`** — 15 pruebas nuevas: listado sin sesión y con cargo, edición (sin sesión, inexistente, cédula inválida, datos válidos, correo duplicado), cambio de contraseña (corta y login con la nueva), estado (sin sesión, valor no booleano, propia cuenta) y borrado (sin sesión y cuenta sin historial). Si existe `activo`, comprueba que desactivar bloquea el login y reactivar lo habilita; si no, comprueba el `409` con el SQL.
- **Documentación** — `AGENTS.md` (esquema, endpoints, gotcha 12, capturas), `docs/PROCESOS.md` (§10 reescrito con la gestión, matriz de endpoints, estado y pendientes, Anexo A.8), `docs/CAPTURAS.md` (25 filas) y `public/README.md`.

### [Validación realizada]
- `npm test` → **113/113 pruebas correctas**; conteos iniciales y finales iguales (3 productos, 1 lote real, 1 movimiento, 0 pedidos, 0 clientes).
- Con la columna `activo` aún sin crear, la suite verifica el camino alternativo (`409` con el SQL) y el resto de la gestión queda cubierto.
- `node --check` limpio en `server.js`, `tests/e2e.js` y `scripts/capturas.js`.
- `npm run capturas` → **25 imágenes** (incluye `15b-empleados-gestion.png`); el cliente y el empleado temporales se eliminan al terminar y la base queda con 3 productos, 1 lote, 1 movimiento, 0 pedidos, 0 clientes y 1 empleado.

---

## [v0.1.23] — 2026-12-16 — Flujo de estados del pedido (alistamiento y salida)

### [Agregado]
- **Flujo de fases del pedido** — `pendiente → alistamiento → salida → entregado`; `cancelado` disponible desde cualquier estado no final:
  - `PATCH /api/pedidos/:id/estado` valida las transiciones con el mapa `TRANSICIONES` del servidor (`400` sin `estado`, `404` si no existe, `409` transición no permitida o estado final).
  - El inventario se descuenta al crear el pedido; avanzar de fase o marcar `entregado` no mueve stock. Cancelar desde `pendiente`, `alistamiento` o `salida` repone lotes y stock con `entrada` auditables (`Cancelación del pedido #<id>`).
  - `409` con mensaje que indica las transiciones válidas desde el estado actual.
- **Interfaz en `pedido.html`**:
  - `estadoInfo()` reconoce `alistamiento` («En alistamiento») y `salida` («En salida»).
  - Botones por fase en escritorio y móvil: **A alistamiento** y **Cancelar** desde `pendiente`; **A salida** y **Cancelar** desde `alistamiento`; **Entregar** y **Cancelar** desde `salida`.
  - Los pedidos finales (`entregado`, `cancelado`) no muestran acciones de estado.
- **Migración SQL del CHECK** — `pedido_estado_check` ampliado a los cinco estados (`pendiente`, `alistamiento`, `salida`, `entregado`, `cancelado`), aplicada en Supabase y documentada en `AGENTS.md`.
- **Pruebas E2E (121 en total)**:
  - Transiciones `pendiente → alistamiento → salida → entregado` y bloqueo de estados finales.
  - Cancelación desde `pendiente`, `alistamiento` y `salida` con reposición de stock y disponible.
  - Stock amplio de pruebas (`ajuste` a 100 en el lote temporal) para que las pruebas de pedidos sean independientes entre sí.
  - Login con clave incorrecta usa correos desechables (no gasta intentos de la cuenta admin) y se comprueba también clave incorrecta sobre un empleado real.
  - Aserción de conteos finales valida que los conteos no sean inválidos (`-1`) y el arranque falla claro si el login no es posible.

### [Modificado]
- **`server.js`** — `PATCH /api/pedidos/:id/estado` reescrito con `TRANSICIONES`; la cancelación conserva la compensación de entradas y stock.
- **`public/pedido.html`** — render de estados intermedios y acciones por fase.
- **`tests/e2e.js`** — pruebas de estados, cancelaciones, edición/borrado y aserciones relativas de inventario; 121 pruebas.
- **Documentación** — `docs/PROCESOS.md` (§6.7 máquina de estados, §6.8 cancelación, matriz §11, §12.3 deuda, §13 prueba, §14 tabla de versiones, §15 recorrido), `AGENTS.md` (estado actual, esquema, endpoints, notas de pedidos, gotcha 8), `public/README.md`.

### [Corregido]
- **`password_hash` del admin corrupto en Supabase** (59 caracteres) — restaurado al hash semilla documentado (`Admin1234`). Se recomienda cambiarlo en producción.
- **Datos residuales `E2E-`** de corridas interrumpidas eliminados selectivamente sin tocar el lote real `L-20261212-479` ni los productos semilla.

### [Validación realizada]
- `npm test` → **121/121 pruebas correctas**; conteos iniciales y finales iguales (3 productos, 1 lote, 1 movimiento, 0 pedidos, 0 clientes).
- `npm run capturas` → **25 imágenes** sin dejar datos temporales.
- `node --check` limpio en `server.js` y `tests/e2e.js`.

---

## [v0.1.24] — 2026-12-16 — Nuevo producto en diálogo

### [Modificado]
- **`public/inventario.html`** — el alta de producto pasó de una sección fija al final del panel a un **diálogo "Nuevo producto"** (`<dialog id="dlg-nuevo">`) que se abre con el botón **Nuevo producto** (escritorio y móvil), con formulario en dos columnas (nombre y precio) y descripción a ancho completo:
  - Valida nombre obligatorio (≤ 100) y precio ≥ 0, con mensajes por campo.
  - Conserva `stock: 0` al crear (`POST /api/productos`) y muestra confirmación en el panel.
  - Se cierra con **Cancelar**, `Esc` o clic fuera; el foco inicial va al nombre.
  - El mensaje de confirmación/eliminación queda en una alerta sobre las acciones del catálogo.
- **`scripts/capturas.js`** — la captura `04-nuevo-producto.png` abre el diálogo en lugar de desplazarse a la sección.
- **Documentación** — `docs/CAPTURAS.md`, `docs/PROCESOS.md` §9.2 y A.3, `AGENTS.md` y `public/README.md`.

### [Validación realizada]
- Prueba manual con Chrome (puppeteer): abrir diálogo, error de campo vacío, cancelar, crear producto, confirmación visible y eliminación del producto de prueba.
- `npm test` → **121/121 pruebas correctas**; los conteos iniciales y finales coinciden (los datos temporales de la suite se limpian y los datos reales existentes no se tocan).
- `npm run capturas` → **25 imágenes** regeneradas y limpieza del cliente y empleado temporales.

---

## [v0.1.25] — 2026-12-16 — Documentación de pendientes y hoja de ruta

### [Agregado]
- **Catálogo de pendientes y deuda técnica** en `docs/PROCESOS.md` §12.3, organizado en cinco bloques con estado actual y acción recomendada:
  - Puesta en producción y operación: despliegue, HTTPS y cookie `secure`, `trust proxy`, `SESSION_SECRET`, `MemoryStore`, bloqueo de login en memoria, migraciones SQL, respaldos, clave semilla y datos de demostración.
  - Seguridad y control de acceso: roles/permisos, CSRF, cabeceras de seguridad, recuperación de contraseña, política de claves, fuerza bruta, auditoría administrativa y 2FA.
  - Integridad de datos: transacciones/RPC en Supabase, endpoint legado de stock, categorías, lotes vencidos y consistencia factura/pedido.
  - Funcionalidad pendiente: factura PDF/imprimible, reportes, zona horaria, CSV, notificaciones, edición de pedidos, paginación/filtros, historial, catálogo, usuarios e interfaz.
  - Pruebas, calidad y CI: pruebas unitarias/integración, GitHub Actions, linter, accesibilidad/rendimiento, dependencia de Chrome y cobertura.
- **Hoja de ruta priorizada** en `docs/PROCESOS.md` §12.4 (P0 antes de publicar → P4 calidad).
- **Resumen de pendientes** en `public/README.md` y `AGENTS.md` (`Pending / Roadmap`), con enlaces a §12.3–12.4.

### [Modificado]
- **`docs/PROCESOS.md` §12.1** — estado observado actualizado al 2026-12-16: 4 productos (3 semilla + `Hamburguesa fucsia` 181), 2 lotes, 3 movimientos, 1 pedido `#353` pendiente (cliente `David`, total 72000), 1 cliente y 1 empleado admin; se distingue lo de semilla de los datos de prueba creados desde la interfaz.
- **`docs/PROCESOS.md` §15.1** — lista ampliada de lo que todavía no se puede hacer, con referencia a §12.3–12.4.
- **`docs/PROCESOS.md` §13** — nota para ejecutar `npm test` con `E2E_CORREO`/`E2E_CLAVE` cuando la cuenta administradora ya no usa el correo/clave semilla.
- **`AGENTS.md`** — estado actual y resumen de pendientes actualizados (cuenta administradora editada desde el panel, suite con credenciales por entorno); referencia al changelog v0.1.25.

### [Validación realizada]
- Documentación contrastada con el código y la base actuales (conteos y datos verificados en Supabase); sin cambios en `server.js`, JS del frontend ni `tests/e2e.js`.
- `npm test` → **121/121 pruebas correctas**; conteos iniciales y finales coinciden (4 productos, 2 lotes, 3 movimientos, 1 pedido, 1 cliente). Como la cuenta administradora actual cambió de correo desde el panel, la suite se ejecutó con `E2E_CORREO` y `E2E_CLAVE`.

---

## [v0.1.26] — 2026-12-16 — Índice de documentación y guía de Git

### [Agregado]
- **`docs/GIT.md`** registrada en `CHANGELOG.md` y enlazada desde `public/README.md`, `AGENTS.md` y `docs/PROCESOS.md`: describe la rama `main`, ramas de trabajo, convenciones de commits, la regla de documentar cada cambio en Git y en `CHANGELOG.md`, comandos clave y el repositorio remoto.

### [Modificado]
- **`public/README.md`** — añade `docs/GIT.md` a la lista de documentación.
- **`AGENTS.md`** — menciona `docs/GIT.md` en las notas de arquitectura.
- **`docs/PROCESOS.md` §14** — añade las versiones v0.1.24 (diálogo Nuevo producto), v0.1.25 (pendientes, hoja de ruta y estado actual) y v0.1.26 (guía de Git) a la relación con el historial.

### [Validación realizada]
- Cambio solo de documentación; `git status` limpio tras el commit y sincronizado con `origin/main`.

---

## [v0.1.27] — 2026-12-17 — Respaldo documental y reinicio de datos para inicio de operación

### [Agregado]
- **Respaldo de la documentación previa:** tag de Git `documentacion-2026-12-17` (commit `3749d49`, publicado en `origin`) y ZIP `Control-del-Pan-documentacion-2026-12-17.zip` con `docs/` (`PROCESOS.md`, `CAPTURAS.md`, `GIT.md` e imágenes), `CHANGELOG.md`, `AGENTS.md`, `README.md` de `public/` y el volcado `ESTADO-2026-12-17-antes-de-limpiar.json` (sin `password_hash`).

### [Eliminado]
- **Datos de demostración en Supabase** para iniciar operación desde cero: 4 productos (incluida `Hamburguesa fucsia`), 2 lotes, 3 movimientos, 1 pedido `#353` con su detalle y factura, 1 cliente `David` y 1 categoría `General`. Se conservaron el empleado administrador (id 5) y los cargos `Administrador` y `Almacenista`.

### [Modificado]
- **`docs/PROCESOS.md` §12.1, §12.3.1, §12.4 y §14** — estado observado al 2026-12-17 con la base vacía y respaldo documental; hoja de ruta ajustada.
- **`AGENTS.md` y `public/README.md`** — estado actual y pendientes actualizados a la base limpia.
- **`CHANGELOG.md`** — estado del sistema, pendientes y bitácora al día.

### [Validación realizada]
- `GET /api/productos`, `/api/lotes`, `/api/movimientos`, `/api/pedidos` y `/api/clientes` → `200 []`; `/api/empleados` → 1 cuenta; `/api/me` → admin; login `200`.
- `npm test` → **121/121 pruebas correctas** sobre base vacía; conteos iniciales y finales `{productos:0, lotes:0, movimientos:0, pedidos:0, clientes:0}`. La categoría `General` que creó la suite se eliminó después para dejar el catálogo en 0.

---

### [Estado del sistema]
- Autenticación con sesión, guard de páginas y `requireAuth` en toda la API.
- Catálogo de productos con alta, edición y eliminación segura (bloqueada si tiene lotes o pedidos).
- Clientes con alta, edición y eliminación (bloqueada si tienen pedidos).
- Lotes con movimiento de entrada y disponible calculado desde movimientos, con edición (ajuste auditable), anulación con merma y borrado seguro.
- Movimientos auditables por lote (`entrada`, `salida`, `merma`, `ajuste`).
- Pedidos con FIFO por vencimiento, factura y flujo de estados `pendiente → alistamiento → salida → entregado`; cancelación con reposición desde cualquier fase no final.
- Pedidos pendientes editables y eliminables con recálculo de inventario.
- Reportes de ventas por período, producto, cliente y día, con exportación CSV de inventario, pedidos y movimientos.
- Login con límite de 3 intentos fallidos (bloqueo de 15 min) y sesión de 1 h por inactividad.
- Panel con KPIs, alertas de vencimiento, estado por producto y aviso de desfase.
- Empleados con contraseña cifrada y gestión de cuentas (editar, cambiar contraseña, activar/desactivar, eliminar con historial protegido); columna `empleado.activo` creada en Supabase.
- Suite E2E de **121 pruebas** ejecutable con `npm test`, con datos temporales y limpieza automática.
- Capturas de pantalla de los procedimientos en `docs/img/procedimientos/` (índice en `docs/CAPTURAS.md`).
- Base limpia para inicio de operación: 0 productos, 0 lotes, 0 movimientos, 0 clientes, 0 pedidos y 0 categorías; 1 empleado administrador y 2 cargos. El respaldo documental previo está en el tag `documentacion-2026-12-17`.

### [Pendiente] — Prioridad alta
- [ ] Pruebas unitarias con Jest + Supertest para las rutas (la suite E2E ya cubre el flujo completo contra la base real).
- [ ] Roles y permisos por cargo (hoy cualquier empleado autenticado puede administrar todo).
- [ ] Sesiones y bloqueo de login persistentes (hoy `MemoryStore` y contador en memoria).
- [ ] Cambiar la clave semilla del administrador antes de publicar.

### [Pendiente] — Prioridad media
- [ ] Filtros y paginación del lado del servidor para lotes, movimientos y pedidos.
- [ ] Gráficas y comparación entre períodos en los reportes.
- [ ] Transacciones RPC en Supabase para pedidos, lotes y movimientos.
- [ ] Factura en PDF o imprimible.

### [Pendiente] — Prioridad baja
- [ ] Token anti-CSRF.
- [ ] Respaldo y restauración de datos desde la app.
- [ ] Despliegue en producción con HTTPS, `trust proxy`, CI y respaldos automáticos.

> Catálogo completo de pendientes y hoja de ruta priorizada en `docs/PROCESOS.md` §12.3–12.4.

---

## [v0.1.28] — 2026-12-28 — Cargos dinámicos en el formulario de empleados

### [Modificado]
- **`server.js`** — agregado endpoint `GET /api/cargos` con `requireAuth` que devuelve `{ cargos: [{id_cargo, nombre}] }` desde la tabla `cargo`. Ubicado en el bloque de empleados, antes de `POST /api/empleados`.
- **`public/empleado.html`** — el `<select id="car">` del formulario de registro ya no tiene opciones hardcodeadas (solo "Seleccione…"); se eliminó `var cargosBase` y se agregó `cargarCargos()` que consume `GET /api/cargos`. `llenarCargos` recibe nombres dinámicos y `abrirEditar` pasa `cargosDisponibles.map(...)`. La inicialización usa `Promise.all([cargarEmpleados(), cargarCargos()])`.

### [Detalle técnico]
- Los cargos ahora se cargan dinámicamente desde el servidor en lugar de estar hardcodeados en el frontend, alineando el formulario de empleados con la tabla `cargo` de Supabase.

### [Validación realizada]
- Cambio validado por el revisor sin regresiones.

---

## [v0.1.29] — 2026-12-28 — Protección del último administrador activo en DELETE /api/empleados/:id

### [Modificado]
- **`server.js`**, `DELETE /api/empleados/:id`: ahora se cuenta el total de administradores activos (`activosDelCargo` con `.or("activo.is.null,activo.eq.true")`), se resta 1 solo si el empleado a eliminar está activo (`emp.activo !== false`) y, si el resultado es `< 1`, se responde `409` "Debe quedar al menos un administrador activo." Antes la verificación solo aplicaba cuando el empleado a eliminar estaba activo, por lo que borrar el único administrador ya inactivo dejaba cero administradores activos sin bloqueo.
- La protección de autodelete (no eliminarse a sí mismo, línea ~2858-2859) se mantiene sin cambios.

### [Bitácora]
| 2026-12-28 | Andres | Protección último administrador activo en DELETE /api/empleados/:id | `server.js` | ✅ Hecho |

---

## [v0.1.30] — 2026-12-28 — Cookie de sesión `secure` con variable `SESSION_SECURE`

### [Modificado]
- **`server.js`** — la cookie de sesión ahora activa `secure` cuando `NODE_ENV === "production"` **o** `SESSION_SECURE === "true"`, lo que permite despliegues detrás de proxy HTTPS sin cambiar `NODE_ENV` sin romper el desarrollo local en HTTP. Las demás propiedades de la cookie se mantienen: `httpOnly: true`, `sameSite: "lax"`, `rolling: true`, `maxAge: 1 hora`. Se agregó comentario explicativo encima del bloque de sesión documentando `SESSION_SECURE` y su caso de uso.

### [Bitácora]
| 2026-12-28 | Andres | Cookie de sesión `secure` con variable `SESSION_SECURE` | `server.js` | ✅ Hecho |

---

## Bitácora de trabajo diario (para entrega final)

| Fecha | Responsable | Actividad | Archivos afectados | Estado |
|-------|-------------|-----------|-------------------|--------|
| 2026-12-03 | Andres | Inicialización proyecto: package.json, server.js básico, public/ (6 HTML, CSS, JS), documentos/ | `package.json`, `server.js`, `public/`, `documentos/` | ✅ Hecho |
| 2026-12-03 | Andres | Seguridad: `.gitignore` (node_modules, .env, logs, IDE), `.env` template, `dotenv.config()` en server.js | `.gitignore`, `.env`, `server.js` | ✅ Hecho |
| 2026-12-03 | Andres | API Productos: GET (listar), POST (crear con stock), PATCH (actualizar stock entrada/salida/merma/ajuste) | `server.js` | ✅ Hecho |
| 2026-12-04 | Andres | Verificación flujo completo: dotenv → supabase client → endpoints; limpieza imports | `server.js` | ✅ Hecho |
| 2026-12-04 | Andres | Documentación CHANGELOG reconstruida desde día 1 con detalle técnico y bitácora | `CHANGELOG.md` | ✅ Hecho |
| 2026-12-04 | Andres | **Lotes reales**: tabla `lote` + endpoints GET/POST `/api/lotes` + `lote.html` reescrito con trazabilidad | `server.js`, `public/lote.html` | ✅ Hecho |
| 2026-12-04 | Andres | **Auth real**: login/logout/sesión (express-session + bcrypt), `requireAuth` en API y guard de páginas, login y registro de empleado con contraseña | `server.js`, `public/index.html`, `public/empleado.html`, `public/js/app.js`, `package.json` | ✅ Hecho |
| 2026-12-11 | Andres | **Panel real**: KPIs, alerta de vencimientos ≤ 3 días, lotes en existencia, aviso de desfase | `public/inventario.html`, `public/css/styles.css` | ✅ Hecho |
| 2026-12-11 | Andres | **Manual de procesos** (`docs/PROCESOS.md`) y actualización de `AGENTS.md` | `docs/PROCESOS.md`, `AGENTS.md` | ✅ Hecho |
| 2026-12-11 | Andres | **Reinicio de datos**: 0 lotes, 0 movimientos, productos con stock 0; historial de pedidos y clientes vaciado | Supabase | ✅ Hecho |
| 2026-12-11 | Andres | **Catálogo recargado**: Hamburguesa Artesanal, Brioche y Ajonjolí Negro | Supabase | ✅ Hecho |
| 2026-12-11 | Andres | **Alta de producto desde el panel** + aviso en `lote.html` cuando no hay productos | `public/inventario.html`, `public/lote.html` | ✅ Hecho |
| 2026-12-11 | Andres | **Estado por vencimiento por producto** (Vigente / Por vencer / Vencido / Sin lotes) y tarjetas móviles | `public/inventario.html` | ✅ Hecho |
| 2026-12-11 | Andres | **Edición de productos** (`PATCH /api/productos/:id`) con diálogo en el panel y precios en pesos | `server.js`, `public/inventario.html`, `public/css/styles.css` | ✅ Hecho |
| 2026-12-11 | Andres | **Documentación de cierre**: README de `public/`, recorrido desde cero y checklist actualizado | `public/README.md`, `docs/PROCESOS.md`, `CHANGELOG.md` | ✅ Hecho |
| 2026-12-11 | Andres | **Suite E2E** con `npm test`: 46 pruebas iniciales contra servidor y base reales, con limpieza | `tests/e2e.js`, `package.json` | ✅ Hecho |
| 2026-12-11 | Andres | **Eliminación de productos** (`DELETE /api/productos/:id`) con bloqueo por dependencias y botón en el panel | `server.js`, `public/inventario.html`, `public/css/styles.css` | ✅ Hecho |
| 2026-12-11 | Andres | Suite ampliada a **50 pruebas** y documentación de eliminación | `tests/e2e.js`, `docs/PROCESOS.md`, `CHANGELOG.md` | ✅ Hecho |
| 2026-12-12 | Andres | **Clientes editables y eliminables** (`PATCH`/`DELETE /api/clientes/:id`) con lista de gestión en `pedido.html` y 9 pruebas nuevas | `server.js`, `public/pedido.html`, `public/css/styles.css`, `tests/e2e.js` | ✅ Hecho |
| 2026-12-12 | Andres | **Pedidos editables y eliminables** (`PATCH`/`DELETE /api/pedidos/:id`) con recálculo FIFO, auditoría y 13 pruebas nuevas | `server.js`, `public/pedido.html`, `tests/e2e.js` | ✅ Hecho |
| 2026-12-12 | Andres | **Sesión de 1 h por inactividad** (`rolling`) y **bloqueo de login tras 3 intentos** (15 min, `429`), con 2 pruebas nuevas | `server.js`, `tests/e2e.js` | ✅ Hecho |
| 2026-12-12 | Andres | **Reportes por período y exportación CSV** (inventario, pedidos y movimientos) con página `reportes.html` y 10 pruebas nuevas | `server.js`, `public/reportes.html`, `public/*.html`, `tests/e2e.js` | ✅ Hecho |
| 2026-12-12 | Andres | **Gestión de lotes**: `PATCH /api/lotes/:id` (ajuste auditable), `POST /api/lotes/:id/anular` (merma) y `DELETE /api/lotes/:id` (solo lotes vírgenes), con tabla y diálogo en `lote.html` y 14 pruebas nuevas | `server.js`, `public/lote.html`, `public/css/styles.css`, `tests/e2e.js` | ✅ Hecho |
| 2026-12-12 | Andres | **Capturas de pantalla** de los 18 procedimientos con `scripts/capturas.js` y su índice en `docs/CAPTURAS.md` | `scripts/capturas.js`, `docs/CAPTURAS.md`, `docs/img/procedimientos/` | ✅ Hecho |
| 2026-12-12 | Andres | **Publicación en GitHub** (`marroquinandres26/control-del-pan`, rama `main`) y 4 capturas del repositorio anexadas en el Anexo A | `docs/img/publicacion/`, `docs/PROCESOS.md`, `docs/CAPTURAS.md` | ✅ Hecho |
| 2026-12-12 | Andres | **Capturas de Git** (`git --version` y `git config --global --list`) anexadas en A.11, generadas desde la salida real de los comandos | `scripts/capturas.js`, `docs/img/publicacion/`, `docs/PROCESOS.md` | ✅ Hecho |
| 2026-12-14 | Andres | **Gestión de empleados**: `GET /api/empleados`, `PATCH` (datos), `PATCH …/clave`, `PATCH …/estado` (con guardas de auto-desactivación y último administrador) y `DELETE` (solo sin historial); tabla, tarjetas y diálogos en `empleado.html`; login rechaza cuentas desactivadas (`403`) y 15 pruebas nuevas | `server.js`, `public/empleado.html`, `public/css/styles.css`, `tests/e2e.js`, `scripts/capturas.js` | ✅ Hecho |
| 2026-12-16 | Andres | **Flujo de estados del pedido**: `pendiente → alistamiento → salida → entregado` (cancelar desde cualquier fase no final repone inventario), migración de `pedido_estado_check` a 5 estados, botones por fase en `pedido.html`, suite corregida y ampliada a **121 pruebas** | `server.js`, `public/pedido.html`, `tests/e2e.js`, `docs/PROCESOS.md`, `CHANGELOG.md` | ✅ Hecho |
| 2026-12-16 | Andres | **Nuevo producto en diálogo modal** desde el panel (nombre, precio, descripción; stock inicial 0) y captura actualizada | `public/inventario.html`, `scripts/capturas.js`, `docs/CAPTURAS.md` | ✅ Hecho |
| 2026-12-16 | Andres | **Documentación de pendientes, hoja de ruta y estado actual**; guía de Git (`docs/GIT.md`) enlazada en índices y changelog | `docs/PROCESOS.md`, `AGENTS.md`, `public/README.md`, `CHANGELOG.md`, `docs/GIT.md` | ✅ Hecho |
| 2026-12-17 | Andres | **Respaldo documental y reinicio de datos**: tag `documentacion-2026-12-17` y ZIP de entrega; base vacía (0 productos, lotes, movimientos, pedidos, clientes y categorías), conservando admin y cargos | Supabase, Git, `docs/PROCESOS.md`, `AGENTS.md`, `CHANGELOG.md` | ✅ Hecho |
| — | — | Columna `empleado.activo` creada en Supabase (`ALTER TABLE empleado ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE`) | Supabase | ✅ Hecho |
| — | — | *(Pendiente)* Pruebas unitarias con Jest + Supertest | `tests/` | ⏳ Pendiente |
| 2026-12-28 | Andres | Cargos dinámicos en empleado.html: endpoint `GET /api/cargos` en `server.js` y `<select>` de cargo sin opciones hardcodeadas | `server.js`, `public/empleado.html`, `docs/PROCESOS.md`, `AGENTS.md`, `CHANGELOG.md` | ✅ Hecho |
| 2026-12-28 | Andres | Protección último administrador activo en DELETE /api/empleados/:id | `server.js` | ✅ Hecho |
| 2026-12-28 | Andres | Cookie de sesión `secure` con variable `SESSION_SECURE` | `server.js` | ✅ Hecho |

---

## Cómo usar este archivo

Cada vez que realicen un cambio en el proyecto, agreguen una entrada nueva **al principio** (después de la última versión) siguiendo este ejemplo:

```markdown
## [v0.3.0] — 2026-12-05

### [Agregado]
- Nuevo endpoint `GET /api/lotes` para listar lotes de producción.
- Tabla `lote` en Supabase con migración SQL.

### [Modificado]
- `lote.html` ahora valida que la fecha de vencimiento sea posterior a la de producción.

### [Corregido]
- Se corrigió error de stock negativo al registrar merma en `movimiento.html`.
```

### Convenciones para la entrega final
1. **Versión semántica**: `MAJOR.MINOR.PATCH` (ej. `v1.0.0` para primera entrega completa).
2. **Fecha en formato ISO**: `YYYY-MM-DD`.
3. **Una entrada por día de trabajo o por PR/merge**.
4. **Incluir siempre**: qué se agregó, qué se modificó, qué se corrigió, qué queda pendiente.
5. **Referenciar archivos** con ruta relativa (`server.js`, `public/js/app.js`, etc.).
6. **Explicar el "por qué"** en decisiones de diseño (ej. por qué PATCH para stock, por qué categoría automática).

---

## Checklist de entrega (marcar al completar)

- [x] `npm install` sin errores
- [x] `node server.js` levanta en `http://localhost:3000`
- [x] `GET /api/salud` responde `{ "estado": "ok", ... }`
- [x] `GET /api/productos` lista productos (o array vacío si no hay datos)
- [x] `POST /api/productos` crea producto con stock inicial
- [x] `PATCH /api/productos/:id` edita nombre, descripción y precio
- [x] `DELETE /api/productos/:id` elimina productos sin lotes ni pedidos
- [x] `PATCH /api/productos/:id/stock` actualiza stock (legado, sin movimiento)
- [x] **`GET /api/lotes` lista lotes con info de producto y `disponible`**
- [x] **`POST /api/lotes` registra lote + movimiento de entrada + stock**
- [x] **`PATCH /api/lotes/:id`, `POST /api/lotes/:id/anular` y `DELETE /api/lotes/:id`** con ajuste, merma y bloqueo por historial
- [x] **`GET/POST /api/movimientos` con historial y compensación**
- [x] **`GET/POST /api/clientes`**
- [x] **`PATCH/DELETE /api/clientes/:id`** con documento único y bloqueo por pedidos
- [x] **`GET/POST /api/pedidos` con FIFO, factura y detalle**
- [x] **`PATCH/DELETE /api/pedidos/:id`** edita o elimina pendientes con recálculo de inventario
- [x] **`PATCH /api/pedidos/:id/estado` entrega o cancela (con reposición)**
- [x] **`GET /api/reportes`** con resumen, por producto, por cliente y por día
- [x] **`GET /api/exportar/inventario.csv`, `pedidos.csv` y `movimientos.csv`** con BOM y separador `;`
- [x] **`POST /api/empleados` con contraseña cifrada**
- [x] **`GET/PATCH/DELETE /api/empleados` y `PATCH …/clave` y `…/estado`** con lista, edición, contraseña, activación y borrado protegido
- [x] Frontend: `inventario.html` con KPIs, alertas, lotes, productos, alta y edición
- [x] **Frontend: `lote.html` registra lote → `POST /api/lotes`**
- [x] **Frontend: `lote.html` lista, edita, anula y elimina lotes**
- [x] **Capturas de pantalla (`npm run capturas` → 19 de la app, 4 del repositorio y 2 de la configuración de Git), anexadas en `docs/PROCESOS.md` (Anexo A)**
- [x] **Repositorio publicado en GitHub** (`marroquinandres26/control-del-pan`, rama `main`)
- [x] **Frontend: `movimiento.html` usa `POST /api/movimientos` (auditado)**
- [x] **Frontend: `pedido.html` con resumen en vivo, alta/edición de cliente, pedidos editables y acciones de estado**
- [x] **Frontend: `reportes.html` con filtro de fechas, tablas de ventas y descarga CSV**
- [x] **Frontend: `empleado.html` → `POST /api/empleados` + gestión de cuentas (editar, contraseña, estado y borrado)**
- [x] Variables de entorno en `.env` (no commiteado): `SUPABASE_URL`, `SUPABASE_KEY`, `SESSION_SECRET`, `PORT`
- [x] Tablas `producto`, `categoria`, `lote`, `movimiento`, `cliente`, `pedido`, `detalle_pedido`, `factura`, `empleado`, `cargo`
- [x] **Columna `empleado.password_hash` + empleado semilla**
- [x] **`POST /api/login` valida credenciales reales (bcrypt)**
- [x] **`POST /api/logout` cierra sesión**
- [x] **Páginas internas y API protegidas sin sesión (401 / redirect)**
- [x] **Sesión de 1 h por inactividad y bloqueo de login tras 3 intentos**
- [x] Documentación en `CHANGELOG.md`, `docs/PROCESOS.md` y `public/README.md`
- [x] Pruebas E2E con `npm test` (113 pruebas, datos temporales y limpieza)
- [ ] Pruebas unitarias con Jest + Supertest
- [ ] Commit y subida al repositorio (`git add .` + `git commit`)

---

> **Nota**: El `.gitignore` ya está creado. Para inicializar Git:
> ```bash
> git init
> git add .
> git commit -m "chore: initial commit - v0.1.3"
> ```