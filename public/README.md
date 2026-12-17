# Control del Pan

Aplicación web del sistema de inventario de la Distribuidora de Pan de Hamburguesa.

## Ejecutar en local
1. `npm install`
2. Crear `.env` con `SUPABASE_URL`, `SUPABASE_KEY`, `SESSION_SECRET` y `PORT` (ver `AGENTS.md`).
3. `npm start`
4. Abrir `http://localhost:3000` e iniciar sesión.

Las páginas de `public/` no funcionan abriéndolas como archivo: necesitan el servidor Express porque consumen `/api/*` y la sesión.

## Qué se puede hacer

| Página | Acciones |
|---|---|
| `index.html` | Iniciar sesión y cerrar sesión |
| `inventario.html` | Ver KPIs, alertas de vencimiento y lotes; buscar y filtrar productos; **crear producto**; **editar nombre, precio y descripción**; **eliminar productos sin lotes ni pedidos**; consultar el estado por vencimiento de cada producto |
| `lote.html` | Registrar un lote de producción (genera la entrada y suma stock) y **gestionar los lotes**: editar datos y unidades, **anular** con merma auditada o **eliminar** los que nunca se usaron |
| `movimiento.html` | Registrar entradas, salidas, mermas y ajustes por lote, y revisar el historial |
| `pedido.html` | Registrar clientes (crear, editar y eliminar), armar pedidos de varias líneas, ver el resumen en vivo, **editar o eliminar pedidos pendientes** y avanzar el pedido por sus fases: **Pendiente → Alistamiento → Salida → Entregado** (cancelar desde cualquier fase no final repone inventario) |
| `reportes.html` | Ver ventas por período, consumo por producto y ventas por cliente y por día; **descargar CSV** de inventario, pedidos y movimientos |
| `empleado.html` | Registrar empleados con contraseña cifrada y **gestionar las cuentas**: editar datos, cambiar contraseña, activar/desactivar el acceso y eliminar las que no tengan historial |

## Estado inicial
El inventario arranca vacío. Para poder vender hace falta, en este orden:

1. **Producto** → `inventario.html` → “Nuevo producto”.
2. **Lote** → `lote.html` (es lo que carga el stock real).
3. **Cliente** → `pedido.html`.
4. **Pedido** → `pedido.html` (solo consume lotes vigentes, FIFO por vencimiento).
5. **Reportes** → `reportes.html` (elige el rango y descarga CSV si lo necesitas).

## Pruebas
Con el servidor arriba, desde la raíz del proyecto:

```bash
npm test
```

Ejecuta 121 pruebas de extremo a extremo (sesión, catálogo, lotes con edición/anulación/borrado, movimientos, clientes, pedidos y flujo de estados, reportes, CSV y empleados con su gestión), crea datos temporales `E2E-<timestamp>` y los elimina al terminar.

## Publicación
La maqueta estática original se publicó en GitHub Pages, pero esta versión con API y sesión requiere un servidor Node (por ejemplo Render, Railway o un VPS) y las variables de entorno configuradas allí.

Repositorio: <https://github.com/marroquinandres26/control-del-pan>

```bash
git clone https://github.com/marroquinandres26/control-del-pan.git
```

## Documentación
- `docs/PROCESOS.md` — procesos de negocio y técnicos, con validaciones, compensaciones y deuda técnica.
- `docs/CAPTURAS.md` — índice y galería de las capturas de pantalla de cada procedimiento (`npm run capturas`); también están anexadas en `docs/PROCESOS.md` (Anexo A).
- `CHANGELOG.md` — historial de versiones.
- `AGENTS.md` — configuración, esquema de Supabase y convenciones.
