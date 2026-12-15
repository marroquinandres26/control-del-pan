# Capturas de pantalla — Control del Pan

Imágenes de los procedimientos del sistema tomadas desde la aplicación real
(no son maquetas). Sirven para la entrega, el manual de usuario y para revisar
cambios visuales entre versiones.

- **Ubicación:** `docs/img/procedimientos/`
- **Última generación:** 2026-12-12
- **Formato:** PNG, escritorio 1440×900 y móvil 390×844

## Cómo regenerarlas

```bash
npm start                    # terminal 1
node scripts/capturas.js     # terminal 2
```

El script inicia sesión con la cuenta semilla, recorre las páginas y guarda
las 18 imágenes. Después elimina el cliente temporal `CAP-DEMO` que usa para
mostrar el formulario de pedidos. **No** registra lotes, pedidos ni
movimientos, así que no altera el inventario.

Variables opcionales:

| Variable | Efecto |
|---|---|
| `BASE_URL` | Servidor distinto de `http://localhost:3000` |
| `CAPTURA_CORREO` / `CAPTURA_CLAVE` | Otra cuenta para las capturas |
| `CHROME_PATH` | Ruta a Chrome o Edge si no está en la ubicación habitual |
| `SOLO` | Genera solo las imágenes cuyo nombre empieza por ese texto (`SOLO=06`) |

## Índice

| # | Imagen | Qué muestra | Proceso documentado |
|---|---|---|---|
| 01 | `01-inicio-sesion.png` | Formulario de ingreso | Autenticación (§2) |
| 02 | `02-panel-inventario.png` | KPIs, alerta de vencimiento y lotes en existencia | Panel de inventario (§8) |
| 03 | `03-panel-inventario-completo.png` | Panel completo: productos, estados y aviso de desfase | Panel de inventario (§8) |
| 04 | `04-nuevo-producto.png` | Formulario de alta de producto | Catálogo (§9) |
| 05 | `05-registrar-lote.png` | Alta de lote con producto, cantidad, fechas y número sugerido | Registro de lote (§3) |
| 06 | `06-lotes-registrados.png` | Tabla de lotes con disponible, estado y acciones | Gestión de lotes (§3.6–3.8) |
| 07 | `07-lotes-registrados-completo.png` | Página completa con formulario y listado | Gestión de lotes (§3) |
| 08 | `08-editar-lote.png` | Diálogo de edición de lote | Edición de lote (§3.6) |
| 09 | `09-movimientos.png` | Alta de movimiento y lote seleccionado | Movimientos (§4) |
| 10 | `10-movimientos-completo.png` | Formulario e historial de movimientos | Movimientos (§4) |
| 11 | `11-pedidos.png` | Pedido con cliente, entrega y línea de producto | Registro de pedido (§6) |
| 12 | `12-pedidos-completo.png` | Pedido, resumen en vivo y alta de cliente | Registro de pedido (§6) |
| 13 | `13-reportes.png` | Filtro de fechas, KPIs y tablas del período | Reportes (§7) |
| 14 | `14-reportes-completo.png` | Reporte completo con botones de descarga CSV | Reportes y CSV (§7) |
| 15 | `15-empleados.png` | Formulario de alta de empleado con contraseña | Empleados (§10) |
| 16 | `16-movil-inventario.png` | Panel en móvil (KPIs en tarjetas) | Panel responsive (§8) |
| 17 | `17-movil-lotes.png` | Lotes en móvil: tarjetas con acciones | Gestión de lotes (§3.6–3.8) |
| 18 | `18-movil-reportes.png` | Reportes en móvil | Reportes responsive (§7) |

Las imágenes 06–08 y 17 son las que documentan la gestión de lotes: editar
(con ajuste de unidades), anular (merma auditada) y eliminar (solo lotes nunca
usados).

## Notas

- Los datos visibles son los reales de la base al momento de la captura
  (productos 23–25 y el lote `L-20261212-479`).
- Si la base está vacía, las capturas muestran los estados vacíos; conviene
  registrar al menos un producto y un lote antes de regenerarlas.
- El script no incluye credenciales en las imágenes ni en los logs.
