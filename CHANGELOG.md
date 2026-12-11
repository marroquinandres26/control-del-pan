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

## [v0.2.0] — 2026-12-04 — Próximos pasos (plantilla)

### [Pendiente] — Prioridad alta
- [ ] Crear `.env` real con credenciales Supabase del proyecto
- [ ] Ejecutar SQL en Supabase para crear tablas:
  ```sql
  -- Categoría
  CREATE TABLE categoria (
    id_categoria SERIAL PRIMARY KEY,
    nombre TEXT NOT NULL UNIQUE
  );
  -- Producto
  CREATE TABLE producto (
    id_producto SERIAL PRIMARY KEY,
    nombre TEXT NOT NULL,
    descripcion TEXT,
    precio NUMERIC(10,2) DEFAULT 0,
    id_categoria INT REFERENCES categoria(id_categoria),
    stock INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
  );
  -- Índice para búsquedas
  CREATE INDEX idx_producto_nombre ON producto(nombre);
  ```
- [ ] Probar `GET /api/productos` → array (incluso vacío)
- [ ] Probar `POST /api/productos` desde `lote.html`
- [ ] Probar `PATCH /api/productos/:id/stock` desde `movimiento.html`

### [Pendiente] — Prioridad media
- [ ] Conectar `pedido.html` → nuevo endpoint `POST /api/pedidos`
- [ ] Conectar `empleado.html` → nuevo endpoint `POST /api/empleados`
- [ ] Crear tablas `lote`, `movimiento`, `pedido`, `empleado` en Supabase si se requiere persistencia propia
- [ ] Agregar autenticación JWT (middleware `auth` en rutas `/api/*`)

### [Pendiente] — Prioridad baja
- [ ] Paginación en `GET /api/productos` (`?page=&limit=`)
- [ ] Filtros server-side (categoría, stock bajo, búsqueda)
- [ ] Tests automatizados (Jest + Supertest)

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
| 2026-12-05 | — | *(Pendiente)* Ejecutar SQL de auth (`ALTER empleado ADD password_hash` + semilla) y probar login real | — | ⏳ Pendiente |
| 2026-12-05 | — | *(Pendiente)* Crear tablas en Supabase (categoria, producto, lote) + probar conexión real | — | ⏳ Pendiente |
| 2026-12-05 | — | *(Pendiente)* Conectar `pedido.html` y `empleado.html` a API | `pedido.html`, `empleado.html`, `server.js` | ⏳ Pendiente |
| 2026-12-05 | — | *(Pendiente)* Endpoint para movimientos (persistencia propia tabla `movimiento`) | `server.js`, `movimiento.html` | ⏳ Pendiente |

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

- [ ] `npm install` sin errores
- [ ] `node server.js` levanta en `http://localhost:3000`
- [ ] `GET /api/salud` responde `{ "estado": "ok", ... }`
- [ ] `GET /api/productos` lista productos (o array vacío si no hay datos)
- [ ] `POST /api/productos` crea producto con stock
- [ ] `PATCH /api/productos/:id/stock` actualiza stock (entrada/salida/merma/ajuste)
- [ ] **`GET /api/lotes` lista lotes con info de producto**
- [ ] **`POST /api/lotes` registra lote + actualiza stock producto**
- [ ] Frontend: `inventario.html` muestra KPIs y tabla
- [ ] **Frontend: `lote.html` registra lote → POST a `/api/lotes` (trazabilidad completa)**
- [ ] Frontend: `movimiento.html` registra movimiento → PATCH a `/api/productos/:id/stock`
- [ ] Variables de entorno en `.env` (no commiteado): `SUPABASE_URL`, `SUPABASE_KEY`, `SESSION_SECRET`, `PORT`
- [ ] Tabla `producto` en Supabase con columna `stock INTEGER NOT NULL DEFAULT 0`
- [ ] Tabla `categoria` en Supabase (para FK de productos)
- [ ] **Tabla `lote` en Supabase (trazabilidad: numero_lote UNIQUE, id_producto FK, fechas, cantidad)**
- [ ] **Columna `empleado.password_hash` + empleado semilla (SQL de v0.1.5)**
- [ ] **`POST /api/login` valida credenciales reales (bcrypt)**
- [ ] **`POST /api/logout` cierra sesión**
- [ ] **Páginas internas y API protegidas sin sesión (401 / redirect)**
- [ ] Documentación final en `CHANGELOG.md` actualizada
- [ ] Repositorio Git inicializado (`git init`, `git add .`, `git commit -m "chore: initial commit"`)

---

> **Nota**: El `.gitignore` ya está creado. Para inicializar Git:
> ```bash
> git init
> git add .
> git commit -m "chore: initial commit - v0.1.3"
> ```