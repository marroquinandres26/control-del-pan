# Procesos del sistema — Control del Pan

Documentación de los procesos de negocio y técnicos implementados en el sistema de inventario de la Distribuidora de Pan de Hamburguesa.

- **Última actualización:** 2026-12-12
- **Alcance:** autenticación, catálogo de productos, lotes (alta, edición, anulación y borrado), movimientos, clientes, pedidos, reportes, panel de inventario y empleados.
- **Fuente de verdad:** `server.js`, `public/*.html`, `public/js/app.js` y el esquema de Supabase descrito en `AGENTS.md`.
- **Historial de cambios:** `CHANGELOG.md`.
- **Capturas de pantalla:** `docs/CAPTURAS.md` (se regeneran con `npm run capturas`) y galería completa en el **Anexo A** de este documento.

---

## 1. Arquitectura y convenciones

### 1.1 Capas

| Capa | Responsabilidad | Archivos |
|---|---|---|
| Presentación | Formularios, tablas, alertas y resumen en vivo | `public/*.html`, `public/css/styles.css` |
| Cliente HTTP | `window.api()` centraliza `fetch`, JSON, errores y redirección por 401 | `public/js/app.js` |
| API | Validación, reglas de negocio, transacciones lógicas y compensaciones | `server.js` |
| Persistencia | Tablas relacionales y consultas con *joins* | Supabase (PostgreSQL) |
| Configuración | Credenciales y secreto de sesión fuera del repositorio | `.env` + `dotenv` |

### 1.2 Orden del middleware

El orden es intencional y no debe alterarse:

```
express-session
  → guard de páginas protegidas
  → express.json()
  → express.static(public/)
  → rutas /api/*
```

El guard de páginas corre **antes** del estático para que un usuario sin sesión no pueda descargar `inventario.html`, `lote.html`, etc.; se le redirige a `/index.html`.

### 1.3 Formato de errores

Toda la API responde con `{ "mensaje": "..." }` y uno de estos estados:

| Código | Significado |
|---|---|
| 400 | Datos inválidos o regla de negocio incumplida |
| 401 | Sin sesión o credenciales incorrectas |
| 404 | Recurso inexistente |
| 409 | Conflicto (duplicado o estado no modificable) |
| 500 | Fallo de base de datos o del servidor |

`window.api()` convierte cualquier respuesta no exitosa en un `Error` con el `mensaje` del servidor y redirige al login ante un 401 (excepto en `/login`).

### 1.4 Regla transversal: inventario en dos capas

```
lote.cantidad + movimientos  →  disponible real del lote
producto.stock               →  total corriente del producto
```

Toda operación que mueve inventario debe actualizar **ambas** capas y dejar un movimiento que lo explique. La única excepción histórica es `PATCH /api/productos/:id/stock`, que se conserva por compatibilidad pero **no** genera movimiento.

---

## 2. Proceso: autenticación y sesión

### 2.1 Objetivo
Permitir el acceso solo a empleados registrados y proteger tanto las páginas como la API.

### 2.2 Flujo de inicio de sesión

```
index.html
  → POST /api/login { correo, clave }
  → server: valida campos
  → Supabase: empleado por correo (ilike, maybeSingle)
  → bcrypt.compare(clave, password_hash)
  → req.session.user = { id_empleado, nombres, apellidos, correo, id_cargo }
  → Set-Cookie connect.sid (httpOnly, sameSite=lax, secure si NODE_ENV=production o SESSION_SECURE=true, 1 h renovable)
  → redirección a inventario.html
```

### 2.3 Validaciones y respuestas

| Caso | Respuesta |
|---|---|
| Falta correo o clave | `400` “Correo y contraseña son obligatorios.” |
| Correo inexistente o sin `password_hash` | `401` “Correo o contraseña incorrectos.” |
| Contraseña incorrecta | `401` “Correo o contraseña incorrectos.” |
| 3 intentos fallidos seguidos | `429` “Demasiados intentos fallidos. Intente de nuevo en N minuto(s).” |
| Credenciales válidas | `200 { usuario }` + cookie de sesión |

El mensaje de error es **genérico** a propósito: no revela si el correo existe (evita enumeración de usuarios).

### 2.4 Cierre de sesión y consulta

| Endpoint | Comportamiento |
|---|---|
| `POST /api/logout` | Destruye la sesión y limpia `connect.sid` |
| `GET /api/me` | Devuelve el usuario en sesión; `401` si no hay |

### 2.5 Protección

- **API:** `requireAuth` se aplica a todos los endpoints de negocio; sin sesión responde `401`.
- **Páginas:** `/inventario.html`, `/lote.html`, `/movimiento.html`, `/pedido.html`, `/empleado.html` y `/error.html` redirigen a `/index.html` sin sesión.
- **Cliente:** `window.api()` también redirige al login si recibe `401`.
- **Contraseñas:** se almacenan con `bcrypt` (10 rondas) en `empleado.password_hash`; nunca en texto plano.

### 2.6 Decisiones y deuda

- La sesión dura **1 hora de inactividad** (`maxAge` + `rolling: true`): cada petición renueva la cookie y una sesión inactiva vuelve al login.
- **Límite de intentos:** 3 fallos para el mismo correo + IP bloquean 15 minutos (`429`). El contador vive en memoria del proceso y se limpia al iniciar sesión correctamente.
- El bloqueo en memoria se reinicia al reiniciar el servidor. Si se necesita persistencia entre reinicios, habría que moverlo a una tabla o a un almacén compartido.
- El `SESSION_SECRET` debe existir en `.env`; el valor de respaldo del código es solo para desarrollo.
- La cookie de sesión usa `secure` cuando `NODE_ENV=production` o `SESSION_SECURE=true`: útil detrás de un proxy HTTPS sin cambiar `NODE_ENV` y sin romper el desarrollo local en HTTP.

---

## 3. Proceso: registro de lote de producción

### 3.1 Objetivo
Dar de alta una producción con trazabilidad: qué producto, cuánto, cuándo se produjo y cuándo vence.

### 3.2 Entrada

`POST /api/lotes` con:

```json
{
  "numero_lote": "L-20261211-001",
  "id_producto": 21,
  "cantidad": 10,
  "fecha_produccion": "2026-12-11",
  "fecha_vencimiento": "2026-12-21",
  "observaciones": "Producción de la mañana"
}
```

La página `public/lote.html` carga los productos desde `GET /api/productos`, sugiere un número `L-YYYYMMDD-XXX` y valida fechas antes de enviar.

### 3.3 Validaciones

| Regla | Respuesta |
|---|---|
| Número de lote obligatorio | `400` |
| Producto obligatorio | `400` |
| Cantidad numérica > 0 | `400` |
| Fechas de producción y vencimiento obligatorias | `400` |
| Vencimiento posterior a producción | `400` |
| Producto existente | `404` |
| Número de lote único | `409` |

### 3.4 Transacción lógica

1. Se inserta el `lote`.
2. Se inserta un movimiento `entrada` con motivo `Producción del lote <numero>` y `id_empleado` de la sesión.
3. Se suma la cantidad a `producto.stock`.
4. Se responde `201` con lote, movimiento y `stock_anterior → stock_nuevo`.

**Compensaciones**

- Si falla el movimiento: se elimina el lote creado.
- Si falla la actualización de stock: se eliminan movimiento y lote.
- El objetivo es no dejar un lote sin su entrada o sin stock.

### 3.5 Efecto en el inventario

El lote nace con su entrada registrada. Por eso `calcularDisponible` parte de 0 para lotes nuevos y reconstruye el saldo desde el historial. Los lotes antiguos sin entrada inicial usan `lote.cantidad` como saldo base.

### 3.6 Edición del lote

`PATCH /api/lotes/:id` permite corregir **sin borrar historial**:

| Campo | Regla |
|---|---|
| `numero_lote` | Obligatorio si se envía; ≤ 50 caracteres; único (`409`) |
| `fecha_produccion`, `fecha_vencimiento` | Formato `AAAA-MM-DD` y vencimiento posterior (`400`) |
| `observaciones` | ≤ 500 caracteres; vacío → `NULL` |
| `cantidad` | Entero ≥ 0; se interpreta como el **nuevo disponible** del lote |

Si `cantidad` difiere del disponible actual:

1. Se inserta un movimiento `ajuste` con motivo `Corrección del lote <numero>`.
2. El stock del producto cambia por la diferencia (no se sobrescribe el historial).
3. Si el stock quedaría negativo se responde `400` y no se toca nada.
4. Si falla la actualización del lote, se elimina el ajuste y se repone el stock.

La respuesta incluye `lote`, `disponible`, `ajuste` (`null` si no hubo) y `producto` con `stock_anterior`/`stock_nuevo`. En la interfaz, el botón **Editar** abre un diálogo con esos campos.

### 3.7 Anulación del lote

`POST /api/lotes/:id/anular` da de baja las unidades que quedan, **conservando el lote y su historial**:

1. Se calcula el `disponible` real desde los movimientos.
2. Si es 0 → `400` (“no tiene unidades disponibles para anular”).
3. Se inserta un movimiento `merma` con motivo `Anulación del lote <numero>` (o el `motivo` recibido, ≤ 300 caracteres).
4. Se resta ese disponible del stock del producto.
5. Si el stock quedaría negativo → `409` con el detalle para corregir el inventario antes.

Es la vía correcta para un lote vencido o retirado: queda la merma auditada y el lote en 0.

### 3.8 Eliminación del lote

`DELETE /api/lotes/:id` solo acepta lotes **nunca usados**: su único movimiento debe ser la entrada de producción.

| Caso | Resultado |
|---|---|
| Lote con salidas, mermas o ajustes | `409` → hay que anularlo para conservar la trazabilidad |
| Lote inexistente | `404` |
| Lote sin historial posterior | `200`: se descuenta el disponible del stock, se borran sus movimientos y el lote |

Si falla el borrado del lote, se repone el stock y se reinsertan los movimientos como compensación.

> Capturas de estos tres flujos en `docs/CAPTURAS.md` (imágenes 06, 07 y 08).

---

## 4. Proceso: movimiento de inventario

### 4.1 Objetivo
Registrar entradas, salidas, mermas y ajustes **por lote**, dejando historial auditable y manteniendo el stock del producto alineado.

### 4.2 Entrada

`POST /api/movimientos` con:

```json
{ "id_lote": 3, "tipo": "salida", "cantidad": 2, "motivo": "Despacho a cliente" }
```

`public/movimiento.html` carga los lotes con `GET /api/lotes`, muestra stock del producto y disponible del lote, y luego lista el historial con `GET /api/movimientos`.

### 4.3 Validaciones

| Regla | Respuesta |
|---|---|
| Lote obligatorio | `400` |
| Tipo en `{entrada, salida, ajuste, merma}` | `400` |
| Cantidad entera > 0 | `400` |
| Motivo obligatorio | `400` |
| Lote existente | `404` |
| Salida/merma ≤ disponible del lote | `400` |
| Salida/merma ≤ stock del producto | `400` |
| Ajuste que deje stock negativo | `400` |

### 4.4 Cálculo del disponible

`calcularDisponible(lote, movimientos)`:

```
si existe un movimiento "Producción del lote ...":
    disponible = 0
si no (lote antiguo):
    disponible = lote.cantidad

para cada movimiento del lote, en orden:
    entrada  → disponible += cantidad
    salida   → disponible -= cantidad
    merma    → disponible -= cantidad
    ajuste   → disponible  = cantidad
```

### 4.5 Efecto por tipo

| Tipo | Stock del producto | Disponible del lote |
|---|---|---|
| `entrada` | `+ cantidad` | `+ cantidad` |
| `salida` | `− cantidad` | `− cantidad` |
| `merma` | `− cantidad` | `− cantidad` |
| `ajuste` | `+ (cantidad − disponible)` | `= cantidad` |

### 4.6 Transacción lógica

1. Se calcula el nuevo stock y el nuevo disponible.
2. Se actualiza `producto.stock`.
3. Se inserta el movimiento con el motivo y el empleado de la sesión.
4. Si falla el movimiento, se revierte `producto.stock` al valor anterior.

La respuesta incluye `stock_anterior`, `stock_nuevo`, `disponible_lote_anterior` y `disponible_lote_nuevo`, que la interfaz muestra como confirmación.

### 4.7 Historial

`GET /api/movimientos` devuelve máximo 200 registros ordenados por fecha descendente, con *joins* a lote, producto y empleado. Es la fuente para auditar cualquier diferencia.

---

## 5. Proceso: registro de clientes

### 5.1 Entrada

`POST /api/clientes` con `{ nombre, documento, telefono, direccion }`.

### 5.2 Validaciones

| Regla | Respuesta |
|---|---|
| Nombre obligatorio y ≤ 100 caracteres | `400` |
| Documento obligatorio y ≤ 20 caracteres | `400` |
| Teléfono obligatorio y ≤ 20 caracteres | `400` |
| Documento único | `409` |

Las validaciones de longitud existen para no filtrar errores de PostgreSQL como `500`: el usuario recibe un `400` con el campo que debe corregir.

### 5.3 Edición

`PATCH /api/clientes/:id` con `{ nombre?, documento?, telefono?, direccion? }`. Solo actualiza los campos enviados, con las mismas reglas del alta (documento único incluido) y `404` si el cliente no existe.

En `pedido.html`, cada cliente de la lista **Clientes registrados** tiene **Editar**: carga sus datos en el formulario, cambia el botón a “Guardar cambios” y ofrece “Cancelar edición”.

### 5.4 Eliminación

`DELETE /api/clientes/:id` solo borra clientes **sin pedidos**:

| Caso | Resultado |
|---|---|
| Cliente inexistente | `404` |
| Tiene pedidos registrados | `409` |
| Sin pedidos | `200` |

La restricción protege el historial: eliminar el cliente dejaría pedidos y facturas sin comprador. En la interfaz, **Eliminar** pide confirmación con el nombre.

### 5.5 Uso

`GET /api/clientes` alimenta el selector de la página de pedidos y la lista de gestión. Al registrar un cliente desde `pedido.html`, este aparece en la lista y queda seleccionado.

---

## 6. Proceso: registro de pedido

### 6.1 Objetivo
Registrar un pedido con varias líneas, descontar inventario real y generar la factura, sin permitir vender lotes vencidos.

### 6.2 Entrada

`POST /api/pedidos` con:

```json
{
  "id_cliente": 4,
  "fecha_entrega": "2026-12-20",
  "items": [
    { "id_producto": 21, "cantidad": 2, "precio_unitario": 1000 }
  ]
}
```

Si `precio_unitario` se omite, se usa `producto.precio`.

### 6.3 Validaciones

| Regla | Respuesta |
|---|---|
| Cliente válido | `400` |
| Fecha de entrega con formato `YYYY-MM-DD` | `400` |
| Fecha de entrega no anterior a hoy | `400` |
| Al menos una línea | `400` |
| Producto válido por línea | `400` |
| Producto no repetido | `400` |
| Cantidad entera > 0 | `400` |
| Precio ≥ 0 | `400` |
| Cliente existente | `404` |
| Producto existente | `404` |
| Disponible en lotes vigentes suficiente | `400` |
| Stock del producto suficiente | `400` |

### 6.4 Algoritmo FIFO

1. `disponibilidadVendible()` consulta solo lotes con `fecha_vencimiento >= hoy`, ordenados por vencimiento ascendente.
2. Para cada producto se calcula su disponible sumando el saldo de esos lotes.
3. Se valida contra la cantidad pedida.
4. Se asignan unidades al lote que vence primero y se continúa con el siguiente hasta cubrir la línea.
5. Cada asignación se convierte en un movimiento `salida` con motivo `Pedido #<id> · <cliente>`.

Los lotes vencidos **no** se ofrecen, aunque tengan unidades.

### 6.5 Transacción lógica

1. Crear `pedido` en estado `pendiente` con cliente y empleado de la sesión.
2. Insertar `detalle_pedido` (cantidad, precio unitario, pedido y producto).
3. Insertar los movimientos `salida` por cada asignación FIFO.
4. Descontar `producto.stock` por la cantidad total de cada línea.
5. Calcular el total (`Σ cantidad × precio_unitario`, redondeado a 2 decimales) e insertar `factura`.

**Compensación ante cualquier fallo:** se eliminan factura, detalle, movimientos y pedido, y se restauran los stocks originales. La respuesta de error es `500` con el mensaje de la causa.

### 6.6 Respuesta exitosa

`201` con el pedido, su cliente, detalles, factura y un `resumen` con unidades, total y lotes asignados. La interfaz usa ese resumen para confirmar cuántas unidades salieron y de qué lotes.

### 6.7 Máquina de estados

```
pendiente ──> alistamiento ──> salida ──> entregado
    │              │              │
    └──────────────┴──────────────┴──> cancelado
```

- `PATCH /api/pedidos/:id/estado` con `{estado}` aplica el mapa `TRANSICIONES`:
  - `pendiente → alistamiento | cancelado`
  - `alistamiento → salida | cancelado`
  - `salida → entregado | cancelado`
  - `entregado` y `cancelado` son finales: cualquier intento responde `409`.
- `400` si falta `estado`; `404` si el pedido no existe.
- El inventario se descuenta al **crear** el pedido (`pendiente`); avanzar de fase o `entregado` no mueve stock.
- `cancelado` repone inventario desde cualquier estado no final.
- La columna `pedido.estado` admite los 5 valores en su CHECK (`pedido_estado_check`).
- En `pedido.html` cada pedido muestra su fase (Pendiente, En alistamiento, En salida, Entregado, Cancelado) y los botones disponibles según la fase: **A alistamiento**, **A salida**, **Entregar** o **Cancelar**.

### 6.8 Cancelación

1. Se valida que el pedido exista y que la transición a `cancelado` esté permitida (`pendiente`, `alistamiento` o `salida`; un pedido final responde `409`).
2. Se buscan los movimientos `salida` cuyo motivo empiece por `Pedido #<id> · `.
3. Se agrupan las cantidades por producto.
4. Se insertan movimientos `entrada` con motivo `Cancelación del pedido #<id>` en los mismos lotes.
5. Se suma el stock del producto.
6. Se actualiza el pedido a `cancelado`.

Si falla la inserción o la actualización de stock, se eliminan las entradas creadas y se restauran los stocks originales.

> **Dependencia:** la cancelación se apoya en el prefijo del motivo. Cambiar el formato del motivo rompe la reposición; si se modifica, hay que actualizar ambos lugares.

### 6.9 Edición

`PATCH /api/pedidos/:id` con `{ id_cliente, fecha_entrega, items }`, mismas validaciones del alta. Solo se permiten pedidos **pendientes** (`409` en otro estado) y el pedido debe existir (`404`).

La edición se trata como una **nueva versión**:

1. Se guardan detalle y factura anteriores para poder compensar.
2. Se repone el inventario de la versión anterior: movimientos `entrada` con motivo `Edición del pedido #<id>` y stock sumado.
3. Las salidas anteriores se renombran a `Pedido #<id> (anulado) · <cliente>`, así una cancelación posterior solo repone la versión vigente.
4. Se planifica la nueva versión con la disponibilidad ya repuesta (FIFO por vencimiento).
5. Se reemplaza `detalle_pedido`, se actualizan cliente y fecha, se crean las nuevas salidas y se ajusta `producto.stock`.
6. Se actualiza el total de `factura`.

Si algo falla, se eliminan los movimientos nuevos, se restauran los motivos de las salidas anuladas, se recuperan detalle, factura y datos del pedido, y se devuelven los stocks a su valor inicial. Al reinsertar detalle y factura se omite su clave primaria para que la base asigne ids nuevos.

En `pedido.html`, **Editar** carga cliente, fecha y líneas en el formulario, muestra el aviso “Editando pedido” y cambia el botón a “Guardar cambios”. La disponibilidad que se muestra incluye lo reservado por ese mismo pedido.

### 6.10 Eliminación

`DELETE /api/pedidos/:id` solo elimina pedidos **pendientes** (`409` si está entregado o cancelado; `404` si no existe):

1. Busca las salidas vigentes por el prefijo `Pedido #<id> · `.
2. Inserta entradas con motivo `Eliminación del pedido #<id>` y repone el stock.
3. Borra factura, detalle y pedido.

Los movimientos quedan en el historial para auditar la salida y su reposición. Los pedidos entregados o cancelados se conservan como historial comercial.

En la interfaz, **Eliminar** pide confirmación y avisa que el inventario se repone.

---

## 7. Proceso: reportes y exportación CSV

### 7.1 Objetivo

Resumir las ventas de un período por producto, cliente y día, y permitir descargar inventario, pedidos y movimientos en CSV para Excel o contabilidad.

### 7.2 Rango de fechas

`GET /api/reportes?desde=AAAA-MM-DD&hasta=AAAA-MM-DD`

| Caso | Resultado |
|---|---|
| Sin parámetros | Primer día del mes actual → hoy |
| Fecha con formato inválido | `400` “Las fechas deben tener el formato AAAA-MM-DD.” |
| `desde > hasta` | `400` “La fecha inicial no puede ser posterior a la final.” |
| Rango válido | `200` con el reporte |

El filtro se aplica sobre `pedido.fecha_pedido` con el día local del servidor: `[desde 00:00, hasta+1 00:00)`. Así el día “hasta” se incluye completo.

### 7.3 Agregaciones

| Bloque | Contenido |
|---|---|
| `resumen` | `pedidos`, `vendidos`, `pendientes`, `entregados`, `cancelados`, `unidades`, `total`, `ticketPromedio` |
| `porDia` | `fecha`, `pedidos`, `unidades`, `total` (más reciente primero) |
| `porProducto` | `id_producto`, `nombre`, `pedidos`, `unidades`, `total` (ordenado por unidades) |
| `porCliente` | `id_cliente`, `nombre`, `documento`, `pedidos`, `unidades`, `total` (ordenado por total) |

Reglas:

- Los pedidos **cancelados** cuentan en `resumen.cancelados` y `resumen.pedidos`, pero **no** suman a unidades, total, producto, cliente ni día: su inventario fue repuesto.
- `pedidos` de cada producto son pedidos distintos, no líneas.
- `ticketPromedio = total / vendidos`, redondeado a 2 decimales.
- Si un pedido no tiene factura se usa `Σ cantidad × precio_unitario` del detalle.

### 7.4 Exportación CSV

| Endpoint | Contenido |
|---|---|
| `GET /api/exportar/inventario.csv` | Producto, descripción, precio, stock, lotes vigentes y unidades en lotes |
| `GET /api/exportar/pedidos.csv?desde&hasta` | Pedidos del período con cliente, entrega, estado, unidades y total |
| `GET /api/exportar/movimientos.csv?desde&hasta` | Movimientos del período con lote, producto, motivo y empleado |

Detalles del formato:

- Separador `;` para que Excel en español no mezcle columnas.
- BOM UTF-8 al inicio para conservar tildes y eñes.
- Saltos CRLF y comillas dobles cuando el valor contiene `;`, comillas o saltos de línea.
- `Content-Disposition: attachment` con nombre fechado (`pedidos-2026-12-01-a-2026-12-31.csv`).
- Los tres exigen sesión (`401` sin ella); los dos últimos validan el mismo rango que el reporte.

> `calcularDisponible()` también se usa aquí: “unidades en lotes” es la suma del saldo de lotes vigentes, no `producto.stock`.

### 7.5 Interfaz `reportes.html`

- Filtro desde/hasta (por defecto, mes en curso) y botón **Actualizar**.
- Tarjetas: pedidos vendidos, unidades, total facturado y ticket promedio.
- Tablas de consumo por producto, ventas por cliente y ventas por día, con tarjetas equivalentes en móvil.
- Botones **Inventario actual**, **Pedidos del período** y **Movimientos del período** que descargan el CSV con la sesión activa; si expiró, redirigen al login.
- Los pedidos cancelados se informan aparte, sin sumar a las ventas.

### 7.6 Decisiones y deuda

- Los reportes se calculan en el servidor sobre todos los pedidos del rango; con volúmenes grandes convendría una vista SQL o consultas agregadas.
- No hay paginación: el reporte devuelve todo el período y el CSV tampoco tiene límite, a diferencia de `GET /api/pedidos` (200).
- Los días se agrupan por la fecha local del servidor, no por la zona horaria del cliente.

---

## 8. Proceso: panel de inventario y alertas

### 8.1 Objetivo
Mostrar el estado real del inventario por lote, alertar vencimientos (RF-03) y evidenciar desfases entre `producto.stock` y los lotes.

### 8.2 Fuentes de datos

`public/inventario.html` carga en paralelo:

- `GET /api/productos` → tabla de productos.
- `GET /api/lotes` → lotes con `disponible` calculado y producto asociado.

El cálculo de vencimientos se hace en el cliente; no hay endpoint adicional.

### 8.3 Clasificación por vencimiento

```
dias = redondear((fecha_vencimiento 00:00 local − hoy 00:00 local) / 86400000)

dias < 0        → Vencido
0 ≤ dias ≤ 3    → Por vencer
dias > 3        → Vigente
```

### 8.4 Indicadores

| Indicador | Cálculo |
|---|---|
| Unidades en lotes vigentes | Suma de `disponible` de lotes no vencidos con unidades |
| Lotes vigentes | Cantidad de lotes no vencidos con unidades |
| Por vencer (≤ 3 días) | Cantidad de lotes vigentes que vencen en 0 a 3 días |

### 8.5 Alertas

- Si hay lotes por vencer: avisa cuántos y pide priorizar el despacho.
- Si hay lotes vencidos con unidades: avisa cuántos y sugiere registrarlos como merma.
- Si no hay ninguno: la alerta se oculta (no se muestra texto de maqueta).

### 8.6 Aviso de desfase

El panel compara, por producto:

```
producto.stock  vs.  Σ disponible de sus lotes
```

Si no coinciden, muestra un aviso con hasta tres productos y sus dos valores. No corrige nada automáticamente: solo evita vender sobre datos inconsistentes y obliga a revisar el conteo físico.

### 8.7 Listado de lotes

Se muestran los lotes con unidades disponibles, ordenados por fecha de vencimiento, con lote, producto, disponible, vencimiento e insignia de estado. En escritorio es una tabla; en móvil, tarjetas.

---

## 9. Proceso: catálogo de productos

### 9.1 Objetivo

Mantener el catálogo (nombre, descripción y precio) separado del inventario: crear o editar un producto **no** mueve stock.

### 9.2 Creación

`POST /api/productos` con `{ nombre, descripcion, precio, id_categoria?, stock? }`.

| Regla | Resultado |
|---|---|
| `nombre` obligatorio | `400` |
| Categoría: usa `id_categoria`; si no, la primera existente; si no hay, crea `General` | — |
| `precio` y `stock` por defecto `0` | `201` con el producto creado |

Desde el panel, **Nuevo producto** abre un diálogo con nombre, precio y descripción y envía siempre `stock: 0`: el inventario entra después registrando un lote, para no crear desfases.

### 9.3 Edición

`PATCH /api/productos/:id` con `{ nombre?, descripcion?, precio? }`. Solo actualiza los campos enviados y **nunca** modifica `stock`.

| Regla | Resultado |
|---|---|
| Al menos un campo para actualizar | `400` |
| `nombre` no vacío y ≤ 100 caracteres | `400` |
| `descripcion` ≤ 200 caracteres | `400` |
| `precio` numérico ≥ 0 | `400` |
| Producto inexistente | `404` |

En `inventario.html` la edición está en la columna **Acciones → Editar** (tabla y tarjetas móviles): abre un diálogo con nombre, precio y descripción, guarda con `PATCH` y recarga el panel.

### 9.4 Eliminación

`DELETE /api/productos/:id` solo borra productos **sin historial**: si tiene lotes o aparece en pedidos, responde `409` para no romper la trazabilidad.

| Regla | Resultado |
|---|---|
| Producto inexistente | `404` |
| Tiene lotes registrados | `409` |
| Aparece en `detalle_pedido` | `409` |
| Sin dependencias | `200` y el producto desaparece del catálogo |

En el panel, la columna **Acciones** incluye **Eliminar**, que pide confirmación con el nombre del producto antes de llamar a la API.

### 9.5 Presentación

- El precio se muestra en pesos colombianos (`$ 7.200`) con `toLocaleString('es-CO')`, igual que en pedidos.
- El estado por vencimiento del producto usa su lote con unidades y vencimiento más cercano: `Vigente`, `Por vencer`, `Vencido` o `Sin lotes` (con `—` en la fecha).

---

## 10. Proceso: empleados

### 10.1 Registro

`POST /api/empleados` con `{ nombres, apellidos, cedula, fecha_nacimiento, correo, clave, cargo | id_cargo }`.

### 10.2 Validaciones del registro

| Regla | Respuesta |
|---|---|
| Campos obligatorios completos | `400` |
| Contraseña ≥ 8 caracteres | `400` |
| Cargo resoluble por id o nombre | `400` |
| Correo o cédula únicos | `409` |

### 10.3 Pasos del registro

1. Resolver el cargo: por `id_cargo`; si no, por nombre (`ilike`); si no existe, se crea.
2. Cifrar la contraseña con `bcrypt` (10 rondas).
3. Insertar el empleado con correo en minúsculas.
4. Responder `201` sin devolver `password_hash`.

### 10.4 Gestión de empleados

`empleado.html` lista todas las cuentas (tabla en escritorio, tarjetas en móvil) con **Editar**, **Cambiar contraseña**, **Activar / Desactivar** y **Eliminar**.

| Acción | Endpoint | Reglas |
|---|---|---|
| Listar | `GET /api/empleados` | Sesión. Devuelve `cargo` resuelto y `activo` si la columna existe; nunca `password_hash` |
| Cargos del formulario | `GET /api/cargos` | Sesión. El `<select>` de cargo en los formularios de registro y edición se llena dinámicamente con los cargos de la tabla `cargo` (ya no tiene opciones hardcodeadas) |
| Editar datos | `PATCH /api/empleados/:id` | Nombres y apellidos de 1 a 100 caracteres, cédula de 6 a 10 dígitos, correo válido; `409` si correo o cédula ya existen; `404` si no existe |
| Cambiar contraseña | `PATCH /api/empleados/:id/clave` | `{clave}` de mínimo 8 caracteres; se vuelve a cifrar con bcrypt; nunca se devuelve |
| Activar / desactivar | `PATCH /api/empleados/:id/estado` | `{activo: true|false}`; no permite desactivar la propia cuenta (`400`) ni dejar sin administradores activos (`409`) |
| Eliminar | `DELETE /api/empleados/:id` | Solo si no tiene movimientos ni pedidos; no permite eliminarse a sí mismo; impide quedar con 0 administradores activos incluso si el que se elimina ya estaba inactivo (`409` si hay historial o si quedaría sin administradores activos) |

**Alternativa al borrado:** un empleado con historial (movimientos o pedidos) no se elimina; se **desactiva**. El registro y su trazabilidad se conservan.

### 10.5 Inicio de sesión de cuentas desactivadas

1. Se valida correo y contraseña como siempre.
2. Si la contraseña es correcta pero `empleado.activo = false`, se responde `403` con «El usuario está desactivado» y no se crea sesión.
3. Al reactivarlo, puede iniciar sesión de nuevo con la misma contraseña.
4. Una contraseña incorrecta sigue respondiendo `401` genérico, sin revelar el estado de la cuenta.

### 10.6 Migración opcional: `empleado.activo`

La desactivación necesita la columna `activo`. Si no existe, el servidor la detecta y responde `409` con el SQL pendiente; el resto de la gestión (listar, editar, cambiar contraseña) sigue funcionando y la página oculta los botones de estado.

```sql
ALTER TABLE empleado ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE;
```

---

## 11. Matriz de endpoints

| Método | Ruta | Sesión | Cuerpo | Éxito |
|---|---|---|---|---|
| GET | `/api/salud` | No | — | `200` estado |
| POST | `/api/login` | No | `{correo, clave}` | `200 {usuario}` |
| POST | `/api/logout` | No | — | `200` |
| GET | `/api/me` | Sí | — | `200 {usuario}` |
| GET | `/api/productos` | Sí | — | `200 []` |
| POST | `/api/productos` | Sí | `{nombre, descripcion, precio, id_categoria, stock}` | `201` |
| PATCH | `/api/productos/:id` | Sí | `{nombre?, descripcion?, precio?}` | `200` (no toca `stock`); `404` si no existe |
| DELETE | `/api/productos/:id` | Sí | — | `200`; `404` si no existe; `409` con lotes o pedidos |
| PATCH | `/api/productos/:id/stock` | Sí | `{cantidad, tipo}` | `200` (legado, sin movimiento) |
| GET | `/api/lotes` | Sí | — | `200 []` con `disponible` |
| POST | `/api/lotes` | Sí | `{numero_lote, id_producto, cantidad, fechas, observaciones}` | `201` |
| PATCH | `/api/lotes/:id` | Sí | `{numero_lote?, cantidad?, fechas?, observaciones?}` | `200` con `disponible` y `ajuste`; `404`/`409` |
| POST | `/api/lotes/:id/anular` | Sí | `{motivo?}` | `200` con merma y stock; `400`/`409` |
| DELETE | `/api/lotes/:id` | Sí | — | `200`; `404`; `409` si tiene historial |
| GET | `/api/movimientos` | Sí | — | `200` (máx. 200) |
| POST | `/api/movimientos` | Sí | `{id_lote, tipo, cantidad, motivo}` | `201` |
| GET | `/api/clientes` | Sí | — | `200 []` |
| POST | `/api/clientes` | Sí | `{nombre, documento, telefono, direccion}` | `201` |
| PATCH | `/api/clientes/:id` | Sí | `{nombre?, documento?, telefono?, direccion?}` | `200`; `404` si no existe; `409` si el documento ya existe |
| DELETE | `/api/clientes/:id` | Sí | — | `200`; `404` si no existe; `409` si tiene pedidos |
| GET | `/api/pedidos` | Sí | — | `200` (máx. 200) |
| POST | `/api/pedidos` | Sí | `{id_cliente, fecha_entrega, items[]}` | `201` |
| PATCH | `/api/pedidos/:id` | Sí | `{id_cliente, fecha_entrega, items[]}` | `200`; `404` si no existe; `409` si no está pendiente |
| DELETE | `/api/pedidos/:id` | Sí | — | `200`; `404` si no existe; `409` si no está pendiente |
| PATCH | `/api/pedidos/:id/estado` | Sí | `{estado}` | `200`; `400` sin estado; `404`; `409` transición no permitida o estado final |
| GET | `/api/reportes` | Sí | — (query `desde`, `hasta`) | `200`; `400` con fechas inválidas |
| GET | `/api/exportar/inventario.csv` | Sí | — | `200` CSV descargable |
| GET | `/api/exportar/pedidos.csv` | Sí | — (query `desde`, `hasta`) | `200` CSV; `400` con fechas inválidas |
| GET | `/api/exportar/movimientos.csv` | Sí | — (query `desde`, `hasta`) | `200` CSV; `400` con fechas inválidas |
| GET | `/api/cargos` | Sí | — | `200 { cargos: [{id_cargo, nombre}] }` desde la tabla `cargo` |
| GET | `/api/empleados` | Sí | — | `200 []` con `cargo` y `activo` |
| POST | `/api/empleados` | Sí | `{nombres, apellidos, cedula, fecha_nacimiento, correo, clave, cargo}` | `201` |
| PATCH | `/api/empleados/:id` | Sí | `{nombres?, apellidos?, cedula?, fecha_nacimiento?, correo?, cargo?}` | `200`; `404`; `409` si correo o cédula existen |
| PATCH | `/api/empleados/:id/clave` | Sí | `{clave}` | `200`; `400` si es corta; `404` |
| PATCH | `/api/empleados/:id/estado` | Sí | `{activo}` | `200`; `400` propia cuenta; `409` último administrador o columna ausente |
| DELETE | `/api/empleados/:id` | Sí | — | `200`; `400` propia cuenta; `409` con historial o si quedaría sin administradores activos (incluso si ya está inactivo) |

---

## 12. Datos actuales y deuda técnica

### 12.1 Estado observado (2026-12-17)

Sistema reiniciado para iniciar operación con datos reales:

| Dato | Valor |
|---|---|
| Productos | 0 (catálogo vacío; al crear el primero se recrea la categoría `General`) |
| Lotes | 0 |
| Movimientos | 0 |
| Pedidos, detalles y facturas | 0 |
| Clientes | 0 |
| Categorías | 0 |
| Empleados | 1: cuenta administradora (id 5, cargo `Administrador`, activa) con correo editado desde el panel; conserva la clave de semilla pendiente de cambio |
| Cargos | 2: `Administrador` y `Almacenista` |
| Esquema aplicado | `pedido_estado_check` con los 5 estados y `empleado.activo` creados en Supabase |

El estado anterior de demostración (4 productos, 2 lotes, 3 movimientos, pedido `#353`, cliente `David` y su factura) quedó documentado y respaldado en el tag de Git `documentacion-2026-12-17` (commit `3749d49`) y en el ZIP de entrega del 17/12/2026; después se eliminó de Supabase para arrancar operación desde cero.

### 12.2 Desfase de stock: resuelto

El desfase anterior (`stock: 47` vs. lotes `0`) se cerró al vaciar lotes y movimientos y dejar todos los productos en `stock: 0`. Para no repetirlo:

1. El panel crea productos con `stock: 0`.
2. Todo ingreso entra por `POST /api/lotes` o `POST /api/movimientos`.
3. `PATCH /api/productos/:id/stock` queda como legado y no debe usarse para operar.

### 12.3 Pendientes y deuda técnica

Catálogo consolidado de lo que falta para operar en producción y seguir mejorando el sistema. Cada bloque indica el estado actual y la acción recomendada.

#### 12.3.1 Puesta en producción y operación

| Tema | Estado actual | Acción recomendada |
|---|---|---|
| Despliegue | Solo corre en local (`npm start`, puerto 3000); no hay hosting, dominio ni gestor de procesos | Publicar en un proveedor (Render, Railway, Fly, VPS), definir `PORT`, usar PM2/systemd o el gestor del proveedor y `NODE_ENV=production` |
| HTTPS y cookie `secure` | `secure` se activa con `NODE_ENV=production` o `SESSION_SECURE=true`; sirve despliegues detrás de proxy HTTPS sin cambiar `NODE_ENV` y no rompe el desarrollo local en HTTP (cookie `secure` ✅ resuelta). Queda desplegar con HTTPS real y `trust proxy`. | Desplegar con HTTPS (plataforma o proxy reverso con certificado) y activar `trust proxy` |
| Proxy reverso | No se configura `trust proxy`; detrás de un proxy la IP del límite de intentos sería la del proxy | Ejecutar `app.set("trust proxy", 1)` (o el valor del proveedor) al desplegar |
| `SESSION_SECRET` | Hay un valor de respaldo en el código; el valor real está en `.env` (no versionado) | Usar un secreto largo y aleatorio por entorno y rotarlo si se filtra |
| Sesiones | `express-session` con `MemoryStore` por defecto: se pierden al reiniciar y no escalan a varias instancias | Configurar un almacén persistente (Redis, tabla de Supabase u otro store compatible) |
| Bloqueo de login | Contador en memoria del proceso (3 fallos por correo+IP durante 15 min): se reinicia con el servidor y no se comparte entre instancias | Moverlo a un almacén compartido (Redis/Supabase) si se necesita persistencia o varios procesos |
| Base de datos y migraciones | El esquema y los `ALTER` viven solo en `AGENTS.md`; `pedido_estado_check` y `empleado.activo` ya están aplicados en Supabase | Versionar migraciones SQL en el repositorio (`supabase/migrations/` o `docs/migraciones/`) y aplicarlas por entorno |
| Respaldos | Sin política de backup ni restauración documentada | Definir respaldos automáticos de Supabase, probar una restauración y documentar el procedimiento |
| Clave semilla | La cuenta administradora actual conserva la clave de semilla `Admin1234` (y su correo ya no es el semilla) | Cambiarla antes de publicar y no reutilizarla en otros entornos |
| Datos de demostración | Ya eliminados: los datos de prueba (4 productos, 2 lotes, 3 movimientos, 1 pedido, 1 cliente y la categoría `General`) se borraron el 2026-12-17 | La base quedó limpia para cargar datos reales; el respaldo documental está en el tag `documentacion-2026-12-17` y en el ZIP de entrega |

#### 12.3.2 Seguridad y control de acceso

| Tema | Estado actual | Acción recomendada |
|---|---|---|
| Roles y permisos | `requireAuth` solo valida que haya sesión; cualquier empleado autenticado puede gestionar empleados, catálogo, lotes, pedidos, reportes y exportaciones | Implementar roles/permisos por cargo (por ejemplo administrador vs. operador) y aplicar autorización por ruta |
| CSRF | Sin token anti-CSRF; la cookie es `sameSite=lax` | Añadir token CSRF (o patrón double-submit) en formularios y peticiones mutantes |
| Cabeceras de seguridad | Sin Helmet, CSP ni HSTS | Añadir `helmet` o cabeceras equivalentes y revisar la CSP de los scripts inline |
| Recuperación de contraseña | No hay flujo de olvido/restablecimiento por correo; solo un administrador autenticado cambia la clave | Definir flujo con token temporal y correo, o documentar el restablecimiento por administrador como único medio |
| Política de contraseñas | Solo longitud mínima de 8 caracteres | Evaluar requisitos de complejidad, caducidad o bloqueo de claves filtradas |
| Fuerza bruta distribuida | Límite por correo+IP en un solo proceso | Considerar CAPTCHA, bloqueo por cuenta persistente o lista de IP sospechosas |
| Auditoría administrativa | Los movimientos de inventario son auditables, pero los cambios de productos, clientes y empleados no dejan historial | Añadir tabla de auditoría (`quién`, `qué`, `cuándo`, valor anterior/nuevo) |
| Autenticación adicional | Solo usuario y contraseña; sin 2FA | Evaluar 2FA para cuentas administrativas |

#### 12.3.3 Integridad de datos

| Tema | Estado actual | Acción recomendada |
|---|---|---|
| Transacciones | Las operaciones de pedidos (FIFO, detalle, factura, movimientos, stock) y de lotes/movimientos se hacen con varias llamadas a Supabase y compensaciones manuales | Mover las operaciones críticas a funciones RPC/PLpgSQL transaccionales en Supabase para evitar estados parciales ante fallos de red o del proceso |
| Endpoint legado | `PATCH /api/productos/:id/stock` cambia `stock` sin crear movimiento y puede desincronizar lotes vs. stock | Retirarlo o restringirlo a mantenimiento y corregir desfases solo con movimientos; `movimiento.html` ya usa `POST /api/movimientos` |
| Categorías | `categoria` existe; el alta automática crea "General" si no hay categorías y no hay UI para gestionarlas | Editor de categorías o asignación desde el formulario de producto |
| Lotes vencidos | Los lotes vencidos no se venden pero siguen ocupando `disponible` hasta anulación o merma | Facilitar la anulación de vencidos desde el panel y avisar en las alertas |
| Consistencia factura/pedido | La factura se crea junto al pedido con compensación manual; no hay verificación periódica | Añadir una comprobación de integridad (`pedido` sin `factura` o `detalle`, `stock` vs. `disponible`) |

#### 12.3.4 Funcionalidad pendiente

| Tema | Detalle |
|---|---|
| Facturación | No hay factura en PDF ni versión imprimible; la factura solo existe en la base y en la respuesta de la API |
| Reportes | Sin gráficas, comparación entre períodos, exportación a PDF ni envío programado; el agregado es en memoria y sin paginación |
| Reportes: zona horaria | Los días se agrupan por la fecha local del servidor, no por la zona horaria del cliente |
| Exportaciones CSV | Existen inventario, pedidos y movimientos; no hay CSV de clientes ni de empleados |
| Notificaciones | Sin correos ni avisos de vencimientos, pedidos nuevos o cambios de estado |
| Pedidos | Solo se editan o eliminan en `pendiente`; no hay edición de cantidades en fases posteriores ni devoluciones/notas crédito |
| Paginación y filtros | `GET /api/pedidos` y `GET /api/movimientos` devuelven máximo 200 sin paginación; lotes, clientes, productos y empleados no tienen paginación; no hay filtros de servidor (búsqueda/fechas) |
| Historial | Sin historial de precios de productos ni de cambios de datos maestros |
| Catálogo | Sin imagen ni código/SKU de producto; la descripción es opcional y de texto libre |
| Usuarios | Sin perfil para editar los propios datos ni cierre de sesiones remotas |
| Interfaz | Sin modo oscuro ni preferencias de usuario; textos solo en español |

#### 12.3.5 Pruebas, calidad y CI

| Tema | Estado actual | Acción recomendada |
|---|---|---|
| Pruebas | Suite E2E de 121 casos (`npm test`) que requiere el servidor arriba y la cuenta admin; no hay pruebas unitarias ni de integración aisladas | Añadir Jest/Supertest o `node:test` para lógica pura y endpoints con Supabase simulado, y separar la suite E2E |
| CI/CD | Sin workflows de GitHub Actions | Pipeline que ejecute `node --check`, pruebas y (opcional) capturas o despliegue |
| Linter y formato | Sin ESLint/Prettier configurados | Añadir ESLint y Prettier o un estándar equivalente |
| Accesibilidad y rendimiento | Sin pruebas automatizadas de accesibilidad (axe/Lighthouse) ni de carga | Incluir auditorías básicas en CI y medir tiempos con volúmenes grandes |
| Dependencia de Chrome | `npm run capturas` y las pruebas manuales usan Chrome/Edge local vía `puppeteer-core` | Documentar `CHROME_PATH` o usar Puppeteer con navegador gestionado en CI |
| Cobertura | No se mide cobertura de la suite E2E | Definir objetivos y reporte de cobertura en CI |

### 12.4 Hoja de ruta sugerida

| Prioridad | Objetivo | Puntos mínimos |
|---|---|---|
| P0 — Antes de publicar | Operar con seguridad y sin perder datos | HTTPS + `NODE_ENV=production` + `trust proxy`; `SESSION_SECRET` propio; cambiar clave del admin; respaldos y restauración probados; base ya limpia para cargar datos reales |
| P1 — Seguridad y acceso | Reducir riesgo interno | Roles/permisos por cargo; sesiones y bloqueo de login persistentes; CSRF y cabeceras de seguridad; auditoría administrativa; recuperación de contraseña |
| P2 — Integridad | Evitar estados parciales | RPC transaccionales para pedidos/lotes/movimientos; retirar endpoint legado; migraciones SQL versionadas |
| P3 — Producto | Completar la operación diaria | Factura PDF/imprimible; gráficas y PDF en reportes; notificaciones de vencimientos/pedidos; paginación y filtros; gestión de categorías |
| P4 — Calidad | Sostener el crecimiento | Pruebas unitarias/integración; CI con GitHub Actions; linter; auditoría de accesibilidad |

---

## 13. Verificación rápida

Pruebas automatizadas de extremo a extremo (servidor arriba):

```bash
npm test        # 121 pruebas: sesión, catálogo, lotes (alta/edición/anulación/borrado), movimientos, clientes, pedidos y estados, reportes, CSV y empleados (gestión incluida)
```

La suite crea datos temporales `E2E-<timestamp>`, limpia la base al terminar y compara los conteos iniciales con los finales. También admite `BASE_URL`, `E2E_CORREO` y `E2E_CLAVE` como variables de entorno; si la cuenta administradora cambió de correo o clave respecto a la semilla, hay que exportarlas (en PowerShell: `$env:E2E_CORREO='correo'; $env:E2E_CLAVE='clave'; npm test`) o la suite responde `401` en el login inicial.

### 13.1 Capturas de pantalla

```bash
npm start
npm run capturas    # genera docs/img/procedimientos/*.png
```

El script inicia sesión, recorre las páginas en escritorio (1440×900) y móvil (390×844) y guarda **25 imágenes** descritas en `docs/CAPTURAS.md`: 19 de la aplicación, 4 del repositorio en GitHub y 2 de la configuración de Git. Solo crea un cliente temporal `CAP-DEMO` y un empleado `cap-demo@controlpan.com` que elimina al terminar; no registra lotes, pedidos ni movimientos.

Verificación manual, con el servidor detenido, desde la raíz del proyecto:

```bash
npm install
npm start

# Salud (público)
curl http://localhost:3000/api/salud

# Sin sesión → 401 / redirección
curl http://localhost:3000/api/productos
curl -i http://localhost:3000/inventario.html

# Login y cookie
curl -c cookies.txt -X POST http://localhost:3000/api/login \
  -H "Content-Type: application/json" \
  -d "{\"correo\":\"admin@controlpan.com\",\"clave\":\"Admin1234\"}"

# Procesos
curl -b cookies.txt http://localhost:3000/api/lotes
curl -b cookies.txt http://localhost:3000/api/movimientos
curl -b cookies.txt http://localhost:3000/api/pedidos

# Reportes y exportación (rango de ejemplo)
curl -b cookies.txt "http://localhost:3000/api/reportes?desde=2026-12-01&hasta=2026-12-31"
curl -b cookies.txt -o inventario.csv http://localhost:3000/api/exportar/inventario.csv
curl -b cookies.txt -o pedidos.csv "http://localhost:3000/api/exportar/pedidos.csv?desde=2026-12-01&hasta=2026-12-31"

# Catálogo: crear y editar un producto
curl -b cookies.txt -X POST http://localhost:3000/api/productos \
  -H "Content-Type: application/json" \
  -d "{\"nombre\":\"Hamburguesa Artesanal\",\"precio\":7200}"
curl -b cookies.txt -X PATCH http://localhost:3000/api/productos/23 \
  -H "Content-Type: application/json" \
  -d "{\"precio\":7200}"
```

> Las credenciales semilla (`admin@controlpan.com` / `Admin1234`) son solo para desarrollo y deben cambiarse en producción.

---

## 14. Relación con el historial de cambios

Cada proceso descrito aquí corresponde a una versión del `CHANGELOG.md`:

| Proceso | Versión |
|---|---|
| Configuración, `.env` y `.gitignore` | v0.1.1 |
| API de productos | v0.1.2 |
| Lotes | v0.1.4 |
| Autenticación y sesión | v0.1.5 |
| Movimientos | v0.1.7 |
| Clientes, pedidos, factura y FIFO | v0.1.8 |
| Panel, alertas de vencimiento y desfase | v0.1.9 |
| Esta documentación | v0.1.10 |
| Reinicio de datos y recarga del catálogo | v0.1.11 |
| Alta de productos desde el panel | v0.1.12 |
| Estado de vencimiento por producto | v0.1.13 |
| Edición de productos y precios en pesos | v0.1.14 |
| Documentación de cierre y recorrido desde cero | v0.1.15 |
| Suite de pruebas E2E | v0.1.16 |
| Eliminación segura de productos | v0.1.17 |
| Edición y eliminación de clientes | v0.1.18 |
| Edición/eliminación de pedidos, sesión de 1 h y bloqueo de login | v0.1.19 |
| Reportes por período y exportación CSV | v0.1.20 |
| Gestión de lotes (editar, anular, eliminar) y capturas de pantalla | v0.1.21 |
| Gestión de empleados (editar, clave, activar/desactivar, eliminar) | v0.1.22 |
| Flujo de estados del pedido (alistamiento, salida, entregado, cancelado) | v0.1.23 |
| Diálogo "Nuevo producto" en el panel | v0.1.24 |
| Pendientes, deuda técnica, hoja de ruta y estado actual | v0.1.25 |
| Flujo de trabajo de Git y convenciones de commits (`docs/GIT.md`) | v0.1.26 |
| Respaldo documental y reinicio de datos para inicio de operación | v0.1.27 |

La guía de ramas, commits y publicación está en `docs/GIT.md`.

---

## 15. Recorrido completo desde cero

Con la base vacía, este es el orden mínimo para operar. Cada paso depende del anterior.

| Paso | Dónde | Acción | Resultado |
|---|---|---|---|
| 1 | `inventario.html` → Nuevo producto | Nombre y precio | Producto con `stock: 0` |
| 2 | `lote.html` | Lote, cantidad y fechas | Stock del producto y disponible del lote |
| 3 | `lote.html` → Acciones | Editar datos o unidades; anular o eliminar | Ajuste auditable, merma o lote borrado |
| 4 | `inventario.html` | Revisar KPIs y estado | Alerta si vence en ≤ 3 días o ya venció |
| 5 | `movimiento.html` | Entrada, salida, merma o ajuste | Historial auditable y disponible actualizado |
| 6 | `pedido.html` → Cliente | Nombre, documento y teléfono | Cliente disponible para pedidos |
| 7 | `pedido.html` → Pedido | Varias líneas con cantidad y precio | Descuento FIFO, detalle y factura |
| 8 | `pedido.html` → Acciones | A alistamiento, A salida, Entregar o Cancelar | Avanza de fase; cancelar repone lotes y stock |
| 9 | `reportes.html` | Elegir el rango y actualizar | Ventas por día, producto y cliente |
| 10 | `reportes.html` → Descargar CSV | Inventario, pedidos o movimientos | Archivo CSV listo para Excel |

Reglas que conviene recordar durante el recorrido:

- Un pedido **solo** consume lotes vigentes con unidades; si el producto tiene stock pero no lotes, la venta se rechaza.
- El precio se propone desde el producto, pero puede cambiarse por línea.
- Editar un pedido pendiente repone la versión anterior y descuenta la nueva; sus salidas anteriores quedan marcadas `(anulado)`.
- Editar un lote solo cambia sus datos; si cambias las unidades se registra un movimiento `ajuste` y el stock se corrige por la diferencia.
- Anular un lote deja una `merma` auditada y el lote en 0; eliminarlo solo se permite si nunca se consumió.
- Un pedido recorre `pendiente → alistamiento → salida → entregado`; `cancelado` se permite desde cualquier fase no final y repone inventario.
- Cancelar un pedido repone inventario con movimientos `entrada` cuyo motivo es `Cancelación del pedido #<id>`.
- Eliminar un pedido pendiente repone el inventario y lo retira del historial; los entregados y cancelados se conservan.
- El panel compara `producto.stock` con la suma de sus lotes; si difieren, muestra una advertencia.

### 15.1 Qué no se puede hacer todavía

- Reportes con gráficas, comparación entre períodos o exportación a PDF.
- Factura en PDF o imprimible (la factura solo está en la API y en la base).
- Roles y permisos diferenciados: cualquier empleado autenticado puede administrar todo.
- Recuperación de contraseña por correo (solo cambio por un administrador autenticado).
- Notificaciones automáticas de vencimientos, pedidos nuevos o cambios de estado.
- Edición de pedidos en fases posteriores a `pendiente` y devoluciones parciales.
- Paginación y filtros de servidor en listados; exportación CSV de clientes y empleados.
- Despliegue en producción, CI/CD y respaldos automatizados documentados.

El detalle completo con acciones recomendadas está en §12.3 y la priorización por fases en §12.4.

---

## Anexo A. Capturas de pantalla

Imágenes tomadas de la aplicación real el **12/12/2026** (escritorio 1440×900 y móvil 390×844), más cuatro capturas del repositorio publicado y dos de la configuración de Git. Se regeneran con `npm start` + `npm run capturas` y el índice técnico está en `docs/CAPTURAS.md`.

### A.1 Autenticación (§2)

![Formulario de inicio de sesión](img/procedimientos/01-inicio-sesion.png)

Ingreso con correo y contraseña. Sin sesión, las páginas internas redirigen aquí.

### A.2 Panel de inventario y alertas (§8)

![Panel de inventario](img/procedimientos/02-panel-inventario.png)

KPIs de lotes vigentes, alerta de vencimientos (≤ 3 días) y lotes en existencia.

![Panel completo](img/procedimientos/03-panel-inventario-completo.png)

Productos con estado de vencimiento y aviso de desfase entre `stock` y lotes.

### A.3 Catálogo de productos (§9)

![Nuevo producto](img/procedimientos/04-nuevo-producto.png)

Diálogo **Nuevo producto** con nombre, precio y descripción; el stock inicial es 0.

### A.4 Registro y gestión de lotes (§3)

![Registrar lote](img/procedimientos/05-registrar-lote.png)

Alta de lote con producto, cantidad, fechas y número sugerido.

![Lotes registrados](img/procedimientos/06-lotes-registrados.png)

Tabla con producida, disponible, vencimiento, estado y las acciones **Editar**, **Anular** y **Eliminar**.

![Lotes: página completa](img/procedimientos/07-lotes-registrados-completo.png)

Formulario de alta y listado de lotes en la misma página.

![Editar lote](img/procedimientos/08-editar-lote.png)

Diálogo de edición: cambiar las unidades registra un `ajuste` y corrige el stock (§3.6).

### A.5 Movimientos de inventario (§4)

![Movimientos](img/procedimientos/09-movimientos.png)

Movimiento por lote con disponible y stock a la vista.

![Movimientos: página completa](img/procedimientos/10-movimientos-completo.png)

Formulario e historial de entradas, salidas, mermas y ajustes.

### A.6 Pedidos (§6)

![Pedido](img/procedimientos/11-pedidos.png)

Pedido con cliente, fecha de entrega y línea de producto; resumen en vivo.

![Pedido: página completa](img/procedimientos/12-pedidos-completo.png)

Pedido completo y alta de cliente en el mismo panel.

### A.7 Reportes y exportación CSV (§7)

![Reportes](img/procedimientos/13-reportes.png)

Filtro de fechas, KPIs y tablas por producto, cliente y día.

![Reportes: página completa](img/procedimientos/14-reportes-completo.png)

Reporte completo con las descargas CSV de inventario, pedidos y movimientos.

### A.8 Empleados (§10)

![Empleados](img/procedimientos/15-empleados.png)

Alta de empleado con contraseña cifrada.

![Gestión de empleados](img/procedimientos/15b-empleados-gestion.png)

Empleados registrados con acciones de edición, cambio de contraseña, activación y borrado protegido.

### A.9 Vista móvil

![Panel en móvil](img/procedimientos/16-movil-inventario.png)

Panel en 390×844: los indicadores pasan a tarjetas.

![Lotes en móvil](img/procedimientos/17-movil-lotes.png)

Lotes en móvil con las mismas acciones.

![Reportes en móvil](img/procedimientos/18-movil-reportes.png)

Reportes en móvil.

### A.10 Publicación en GitHub

Repositorio público: <https://github.com/marroquinandres26/control-del-pan>

![Repositorio en GitHub](img/publicacion/19-github-repositorio.png)

Portada del repositorio con el último commit, las carpetas del proyecto y el historial de 12 commits.

![Historial de commits](img/publicacion/20-github-commits.png)

Historial de la rama `main`, con cada bloque de trabajo documentado.

![Documentación en GitHub](img/publicacion/21-github-documentos.png)

Carpeta `docs/` con `PROCESOS.md`, `CAPTURAS.md` y las imágenes.

![Capturas en GitHub](img/publicacion/22-github-capturas.png)

Carpeta `docs/img/procedimientos/` con las 18 capturas de la aplicación.

Para obtener el proyecto:

```bash
git clone https://github.com/marroquinandres26/control-del-pan.git
cd control-del-pan
npm install
npm start
```

### A.11 Configuración de Git

Capturas de la salida real de los comandos en esta máquina (se regeneran junto con las demás):

![git --version](img/publicacion/23-git-version.png)

Versión de Git instalada: `git version 2.56.1.windows.2`.

![git config --global --list](img/publicacion/24-git-config-global.png)

Configuración global usada en los commits: `user.name` y `user.email`. No incluye credenciales ni tokens.
