# Capturas de pantalla — Control del Pan

Imágenes de los procedimientos del sistema tomadas desde la aplicación real
(no son maquetas). Sirven para la entrega, el manual de usuario y para revisar
cambios visuales entre versiones.

- **Ubicación:** `docs/img/procedimientos/` (aplicación) y `docs/img/publicacion/` (repositorio en GitHub)
- **Última generación:** 2026-12-14
- **Formato:** PNG, escritorio 1440×900 y móvil 390×844

## Cómo regenerarlas

```bash
npm start                    # terminal 1
npm run capturas             # terminal 2
```

El script inicia sesión con la cuenta semilla, recorre las páginas y guarda
**25 imágenes**: 19 de la aplicación en `docs/img/procedimientos/`, 4 del
repositorio en GitHub y 2 de la configuración de Git en `docs/img/publicacion/`.
Después elimina el cliente temporal `CAP-DEMO` y el empleado
`cap-demo@controlpan.com` que usa para mostrar los formularios. **No** registra
lotes, pedidos ni movimientos, así que no altera el inventario.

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
| 04 | `04-nuevo-producto.png` | Diálogo de alta de producto | Catálogo (§9) |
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
| 15b | `15b-empleados-gestion.png` | Empleados registrados con acciones de edición, contraseña, estado y borrado | Gestión de empleados (§10.4) |
| 16 | `16-movil-inventario.png` | Panel en móvil (KPIs en tarjetas) | Panel responsive (§8) |
| 17 | `17-movil-lotes.png` | Lotes en móvil: tarjetas con acciones | Gestión de lotes (§3.6–3.8) |
| 18 | `18-movil-reportes.png` | Reportes en móvil | Reportes responsive (§7) |
| 19 | `19-github-repositorio.png` | Portada del repositorio público con el último commit | Publicación en GitHub |
| 20 | `20-github-commits.png` | Historial de commits de `main` | Publicación en GitHub |
| 21 | `21-github-documentos.png` | Carpeta `docs/` con procesos y capturas | Publicación en GitHub |
| 22 | `22-github-capturas.png` | Carpeta `docs/img/procedimientos/` en GitHub | Publicación en GitHub |
| 23 | `23-git-version.png` | Salida de `git --version` | Configuración de Git |
| 24 | `24-git-config-global.png` | Salida de `git config --global --list` | Configuración de Git |

Las imágenes 19–24 viven en `docs/img/publicacion/`; el resto en `docs/img/procedimientos/`.

Las imágenes 06–08 y 17 son las que documentan la gestión de lotes: editar
(con ajuste de unidades), anular (merma auditada) y eliminar (solo lotes nunca
usados).

Las imágenes 15 y 15b documentan empleados: alta con contraseña cifrada y
gestión de cuentas (editar, contraseña, estado y borrado protegido).

## Galería

### Autenticación

![Formulario de inicio de sesión](img/procedimientos/01-inicio-sesion.png)

*01 — Ingreso con correo y contraseña. Sin sesión, las páginas internas redirigen aquí.*

### Panel de inventario

![Panel con KPIs y lotes](img/procedimientos/02-panel-inventario.png)

*02 — KPIs de lotes vigentes, alerta de vencimientos y lotes en existencia.*

![Panel completo](img/procedimientos/03-panel-inventario-completo.png)

*03 — Vista completa: productos con estado de vencimiento y aviso de desfase entre stock y lotes.*

### Catálogo de productos

![Nuevo producto](img/procedimientos/04-nuevo-producto.png)

*04 — Diálogo "Nuevo producto": nombre, precio y descripción; el stock inicial es 0.*

### Lotes de producción

![Registrar lote](img/procedimientos/05-registrar-lote.png)

*05 — Alta de lote: producto, cantidad, fechas y número sugerido automáticamente.*

![Lotes registrados](img/procedimientos/06-lotes-registrados.png)

*06 — Lotes con producida, disponible, vencimiento, estado y acciones Editar / Anular / Eliminar.*

![Lotes: página completa](img/procedimientos/07-lotes-registrados-completo.png)

*07 — Formulario de alta y listado de lotes en la misma página.*

![Editar lote](img/procedimientos/08-editar-lote.png)

*08 — Diálogo de edición. Cambiar las unidades registra un movimiento de ajuste y corrige el stock.*

### Movimientos de inventario

![Movimientos](img/procedimientos/09-movimientos.png)

*09 — Movimiento por lote con disponible y stock a la vista.*

![Movimientos: página completa](img/procedimientos/10-movimientos-completo.png)

*10 — Formulario e historial de movimientos (entrada, salida, merma, ajuste).*

### Pedidos

![Pedido](img/procedimientos/11-pedidos.png)

*11 — Pedido con cliente, fecha de entrega y línea de producto; resumen en vivo a la derecha.*

![Pedido: página completa](img/procedimientos/12-pedidos-completo.png)

*12 — Pedido completo y alta de cliente en el mismo panel.*

### Reportes y CSV

![Reportes](img/procedimientos/13-reportes.png)

*13 — Filtro de fechas, KPIs y tablas de consumo por producto, cliente y día.*

![Reportes: página completa](img/procedimientos/14-reportes-completo.png)

*14 — Reporte completo con los botones de descarga CSV.*

### Empleados

![Empleados](img/procedimientos/15-empleados.png)

*15 — Alta de empleado con contraseña cifrada.*

![Gestión de empleados](img/procedimientos/15b-empleados-gestion.png)

*15b — Empleados registrados: editar, cambiar contraseña, activar/desactivar y eliminar.*

### Vista móvil

![Panel en móvil](img/procedimientos/16-movil-inventario.png)

*16 — Panel en 390×844: los indicadores pasan a tarjetas.*

![Lotes en móvil](img/procedimientos/17-movil-lotes.png)

*17 — Lotes en móvil con las mismas acciones (Editar, Anular, Eliminar).*

![Reportes en móvil](img/procedimientos/18-movil-reportes.png)

*18 — Reportes en móvil.*

### Publicación en GitHub

![Repositorio](img/publicacion/19-github-repositorio.png)

*19 — Repositorio público `marroquinandres26/control-del-pan` con el último commit.*

![Commits](img/publicacion/20-github-commits.png)

*20 — Historial de commits de la rama `main`.*

![Documentación](img/publicacion/21-github-documentos.png)

*21 — Carpeta `docs/` con procesos, capturas e imágenes.*

![Capturas en GitHub](img/publicacion/22-github-capturas.png)

*22 — Carpeta `docs/img/procedimientos/` con las imágenes de la aplicación.*

### Configuración de Git

![git --version](img/publicacion/23-git-version.png)

*23 — Versión de Git instalada en el equipo.*

![git config --global --list](img/publicacion/24-git-config-global.png)

*24 — Configuración global: nombre y correo usados en los commits (sin credenciales).*


## Notas

- Los datos visibles son los reales de la base al momento de la captura
  (productos 23–25 y el lote `L-20261212-479`).
- Si la base está vacía, las capturas muestran los estados vacíos; conviene
  registrar al menos un producto y un lote antes de regenerarlas.
- El script no incluye credenciales en las imágenes ni en los logs.
