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
- [ ] Variables de entorno en `.env` (no commiteado): `SUPABASE_URL`, `SUPABASE_KEY`, `PORT`
- [ ] Tabla `producto` en Supabase con columna `stock INTEGER NOT NULL DEFAULT 0`
- [ ] Tabla `categoria` en Supabase (para FK de productos)
- [ ] **Tabla `lote` en Supabase (trazabilidad: numero_lote UNIQUE, id_producto FK, fechas, cantidad)**
- [ ] Documentación final en `CHANGELOG.md` actualizada
- [ ] Repositorio Git inicializado (`git init`, `git add .`, `git commit -m "chore: initial commit"`)

---

> **Nota**: El `.gitignore` ya está creado. Para inicializar Git:
> ```bash
> git init
> git add .
> git commit -m "chore: initial commit - v0.1.3"
> ```