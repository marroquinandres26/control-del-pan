# Control del Pan

Sistema de inventario web y móvil para Distribuciones Guerrero. Controla lotes de pan con su fecha de vencimiento, el stock, los movimientos y los pedidos, para reducir las pérdidas por producto vencido.

## Autor
Andrés Mauricio Aguilar Marroquín · Ficha 3389055
Análisis y Desarrollo de Software (ADSO) · SENA – Centro Latinoamericano de Especies Menores

## Tecnologías
- Node.js y Express 5 (API REST en el puerto 3000)
- Supabase (PostgreSQL)
- HTML, CSS y JavaScript

## Cómo ejecutar
1. Clonar el repositorio: `git clone https://github.com/marroquinandres26/control-del-pan.git`
2. Entrar a la carpeta: `cd control-del-pan`
3. Instalar dependencias: `npm install`
4. Crear un archivo `.env` con `SUPABASE_URL` y `SUPABASE_SECRET_KEY` (no se versiona).
5. Iniciar el servidor: `node server.js`
6. Abrir `http://localhost:3000`

## Funcionalidades
- Inicio de sesión con correo y contraseña
- Inventario con productos y stock
- Registro de lotes con fecha de vencimiento
- Movimientos de entrada, salida y ajuste
- Pedidos, clientes, empleados y facturas

## Estructura
- `server.js`: servidor Express y API
- `public/`: pantallas web (HTML, CSS y JavaScript)
- `scripts/`: scripts de apoyo
- `tests/`: pruebas
- `docs/` y `documentos/`: documentación y evidencias
- `CHANGELOG.md` y `AGENTS.md`: historial de versiones y guía del agente

## Enlace del repositorio
https://github.com/marroquinandres26/control-del-pan
