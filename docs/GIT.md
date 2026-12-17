# Flujo de trabajo de Git — Control del Pan

Este documento describe cómo se manejan los cambios, ramas y commits en el repositorio
https://github.com/marroquinandres26/control-del-pan (rama `main`).

---

## 1. Rama principal

- **`main`**: rama estable y de producción. Siempre debe estar desplegable.
  - No se hace `push` directo sin revisión salvo cambios triviales documentados.
  - Cada commit en `main` debe tener su entrada correspondiente en `CHANGELOG.md`.

---

## 2. Rama de trabajo (feature branches)

Para cada funcionalidad, corrección o tarea se crea una rama aparte de `main`:

```bash
git checkout -b feature/nombre-de-la-tarea   # o fix/, docs/, refactor/
```

Ejemplos de prefijos:
- `feature/` — nueva funcionalidad
- `fix/` — corrección de error
- `docs/` — documentación
- `refactor/` — reestructuración sin cambiar comportamiento

Cuando la tarea termina:
```bash
git checkout main
git pull origin main
git merge --no-ff feature/nombre-de-la-tarea
git push origin main
git branch -d feature/nombre-de-la-tarea
```

---

## 3. Convenciones de commits

Los mensajes de commit se escriben en **español**, en **imperativo**, y describen qué se hizo y por qué.

Formato recomendado:

```
<tipo>: <descripción corta>

[Cuerpo opcional con detalle del cambio]
[Footer opcional: referencia a CHANGELOG o issue]
```

Tipos usados en el historial del proyecto:

| Tipo | Uso |
|------|-----|
| `feat` / `[Agregado]` | Nueva funcionalidad |
| `fix` / `[Corregido]` | Corrección de error |
| `docs` / `[Documentado]` | Cambios en documentación |
| `refactor` / `[Modificado]` | Cambio sin alterar comportamiento |
| `style` | Formato, estilos CSS, no afecta lógica |
| `test` | Pruebas |

Ejemplos reales del repositorio:

```
Nuevo producto en dialogo modal desde el panel de inventario

Flujo de estados del pedido: alistamiento, salida y entregado (121 pruebas)

Columna empleado.activo creada en Supabase: capturas con botones Activar/Desactivar

Gestion de empleados: lista, edicion, clave, estado y borrado protegido
```

---

## 4. Documentar cada cambio en git

Cada cambio visible para el usuario o que modifique el código debe dejar dos huellas:

1. **Commit en Git** con mensaje descriptivo (ver sección 3).
2. **Entrada en `CHANGELOG.md`** (formato Keep a Changelog), al principio del archivo, bajo la versión correspondiente.

Ejemplo de entrada en `CHANGELOG.md`:

```markdown
## [v0.2.0] — 2026-12-17

### [Agregado]
- Endpoint `GET /api/lotes` para listar lotes de producción.

### [Modificado]
- `lote.html` valida que la fecha de vencimiento sea posterior a la de producción.
```

---

## 5. Comandos clave del proyecto

```bash
# Instalar dependencias
npm install

# Levantar servidor (puerto 3000)
npm start

# Ejecutar pruebas E2E (121 checks)
npm test

# Generar capturas de procedimientos (requiere servidor en ejecución)
npm run capturas

# Estado del repositorio
git status

# Historial reciente
git log --oneline -10

# Subir cambios a GitHub
git push origin main
```

---

## 6. Reglas básicas

1. Nunca commitear `.env` (está en `.gitignore`). Las credenciales de Supabase van solo en el entorno local.
2. Antes de hacer `push`, asegurar que `npm start` levanta sin errores y `git status` está limpio.
3. Cada release o conjunto de cambios se documenta en `CHANGELOG.md` con su versión (`v0.x.y`).
4. Las imágenes de procedimientos van en `docs/img/procedimientos/` y se generan con `npm run capturas`.
5. El archivo `AGENTS.md` contiene el estado técnico actual del proyecto y se actualiza cuando cambie la arquitectura o la base de datos.

---

## 7. Repositorio remoto

- Origen: `https://github.com/marroquinandres26/control-del-pan.git`
- Rama por defecto: `main`

```bash
git remote -v          # ver remotos configurados
git push origin main   # publicar cambios
git pull origin main   # traer cambios remotos
```
