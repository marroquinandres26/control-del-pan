# Control del Pan

Aplicación web del sistema de inventario de la Distribuidora de Pan de Hamburguesa.

## Ejecutar en local
1. `npm install`
2. Crear `.env` con `SUPABASE_URL`, `SUPABASE_KEY`, `SESSION_SECRET` y `PORT` (ver `AGENTS.md`).
3. `npm start`
4. Abrir `http://localhost:3000` e iniciar sesión.

Las páginas de `public/` no funcionan abriéndolas como archivo: necesitan el servidor Express porque consumen `/api/*` y la sesión.

## Publicación
La maqueta estática original se publicó en GitHub Pages, pero esta versión con API y sesión requiere un servidor Node (por ejemplo Render, Railway o un VPS) y las variables de entorno configuradas allí.
