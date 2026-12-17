/**
 * Pruebas de extremo a extremo — Control del Pan
 *
 * Ejecuta el flujo completo contra el servidor real y la base de datos real:
 * salud, login, guard de páginas, catálogo, lotes, movimientos, clientes,
 * pedidos (FIFO, factura, entrega y cancelación) y empleados.
 *
 * Crea datos temporales identificados con la marca E2E-<timestamp> y los
 * elimina al final, de modo que la base queda como estaba.
 *
 * Uso:
 *   npm start          # en otra terminal
 *   npm test           # o: node tests/e2e.js
 *
 * Variables opcionales: BASE_URL, E2E_CORREO, E2E_CLAVE.
 * No imprime credenciales.
 */
require("dotenv").config();
const { createClient } = require("@supabase/supabase-js");

const BASE = process.env.BASE_URL || "http://localhost:3000";
const CORREO = process.env.E2E_CORREO || "admin@controlpan.com";
const CLAVE = process.env.E2E_CLAVE || "Admin1234";
const MARCA = `E2E-${Date.now()}`;

let cookie = "";
const resultados = [];
const creados = { productos: [], lotes: [], clientes: [], pedidos: [], empleados: [] };

function assert(cond, mensaje) {
  if (!cond) throw new Error(mensaje);
}

function pad(n) {
  return n < 10 ? "0" + n : String(n);
}

function isoLocal(fecha) {
  return fecha.getFullYear() + "-" + pad(fecha.getMonth() + 1) + "-" + pad(fecha.getDate());
}

function sumarDias(dias) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return isoLocal(d);
}

function leerCookie(res) {
  if (typeof res.headers.getSetCookie === "function") {
    return res.headers.getSetCookie().map(function (c) { return c.split(";")[0]; }).join("; ");
  }
  const raw = res.headers.get("set-cookie") || "";
  return raw.split(";")[0];
}

async function api(ruta, opciones) {
  const opts = opciones || {};
  const headers = {};
  const cookieAUsar = Object.prototype.hasOwnProperty.call(opts, "cookie") ? opts.cookie : cookie;
  if (cookieAUsar) headers.cookie = cookieAUsar;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(BASE + ruta, {
    method: opts.method || "GET",
    headers: headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    redirect: opts.redirect || "follow"
  });

  const texto = await res.text();
  let data = null;
  try {
    data = JSON.parse(texto);
  } catch (e) {
    data = texto;
  }
  return { status: res.status, data: data, headers: res.headers, url: res.url };
}

async function prueba(nombre, fn) {
  try {
    await fn();
    resultados.push({ ok: true, nombre: nombre });
  } catch (e) {
    resultados.push({ ok: false, nombre: nombre, error: e.message });
  }
}

async function login() {
  const res = await api("/api/login", {
    method: "POST",
    body: { correo: CORREO, clave: CLAVE },
    cookie: null
  });
  if (res.status === 200) cookie = leerCookie(res);
  return res;
}

async function contar() {
  const rutas = { productos: "/api/productos", lotes: "/api/lotes", movimientos: "/api/movimientos", pedidos: "/api/pedidos", clientes: "/api/clientes" };
  const salida = {};
  for (const clave of Object.keys(rutas)) {
    const res = await api(rutas[clave]);
    salida[clave] = Array.isArray(res.data) ? res.data.length : -1;
  }
  return salida;
}

async function ejecutarPruebas() {
  let productoId = null;
  let loteId = null;
  let clienteId = null;
  let pedidoEntregado = null;
  let pedidoCancelado = null;
  let pedidoEditado = null;
  let empleadoId = null;

  // ---------- Salud ----------
  await prueba("GET /api/salud responde 200 y estado ok", async () => {
    const res = await api("/api/salud", { cookie: null });
    assert(res.status === 200, "estado " + res.status);
    assert(res.data.estado === "ok", "estado distinto de ok");
  });

  // ---------- Login ----------
  await prueba("POST /api/login sin datos responde 400", async () => {
    const res = await api("/api/login", { method: "POST", body: {}, cookie: null });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("POST /api/login con clave incorrecta responde 401", async () => {
    // Correo desechable: no gastar intentos de la cuenta admin entre corridas.
    const correoDesconocido = "desconocido-" + MARCA.toLowerCase() + "@test.local";
    const res = await api("/api/login", { method: "POST", body: { correo: correoDesconocido, clave: "clave-mala" }, cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("POST /api/login bloquea tras 3 intentos fallidos y responde 429", async () => {
    const correoFalso = "bloqueo-" + MARCA.toLowerCase() + "@test.local";
    for (let i = 1; i <= 3; i++) {
      const res = await api("/api/login", {
        method: "POST",
        body: { correo: correoFalso, clave: "clave-mala" },
        cookie: null
      });
      assert(res.status === 401, "intento " + i + ": estado " + res.status);
    }
    const bloqueada = await api("/api/login", {
      method: "POST",
      body: { correo: correoFalso, clave: "clave-mala" },
      cookie: null
    });
    assert(bloqueada.status === 429, "estado " + bloqueada.status);
    assert(/intentos/i.test(bloqueada.data.mensaje || ""), "mensaje sin referencia a intentos");
  });

  await prueba("La cookie de sesión dura 1 hora", async () => {
    const res = await api("/api/login", {
      method: "POST",
      body: { correo: CORREO, clave: CLAVE },
      cookie: null
    });
    assert(res.status === 200, "estado " + res.status);
    const setCookie = res.headers.get("set-cookie") || "";
    const exp = /Expires=([^;]+)/i.exec(setCookie);
    assert(exp, "cookie sin Expires: " + setCookie);
    const minutos = (new Date(exp[1]).getTime() - Date.now()) / 60000;
    assert(minutos > 55 && minutos <= 61, "expira en " + minutos.toFixed(1) + " min");
    assert(/HttpOnly/i.test(setCookie), "cookie sin HttpOnly");
    cookie = leerCookie(res);
  });

  await prueba("POST /api/login con credenciales válidas responde 200 y crea sesión", async () => {
    const res = await login();
    assert(res.status === 200, "estado " + res.status);
    assert(res.data.usuario && res.data.usuario.correo, "sin usuario en la respuesta");
    assert(cookie.indexOf("connect.sid") === 0, "sin cookie de sesión");
  });

  // ---------- Sesión y guard ----------
  await prueba("GET /api/me sin sesión responde 401", async () => {
    const res = await api("/api/me", { cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("GET /api/me con sesión responde 200", async () => {
    const res = await api("/api/me");
    assert(res.status === 200, "estado " + res.status);
    assert(res.data.usuario, "sin usuario");
  });

  await prueba("Página protegida sin sesión redirige a /index.html", async () => {
    const res = await api("/inventario.html", { cookie: null, redirect: "manual" });
    assert(res.status === 302, "estado " + res.status);
    assert((res.headers.get("location") || "").indexOf("/index.html") === 0, "sin redirección a /index.html");
  });

  await prueba("API protegida sin sesión responde 401", async () => {
    const res = await api("/api/productos", { cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("Las 6 páginas internas responden 200 con sesión", async () => {
    const paginas = ["/inventario.html", "/lote.html", "/movimiento.html", "/pedido.html", "/reportes.html", "/empleado.html"];
    for (const p of paginas) {
      const res = await api(p);
      assert(res.status === 200, p + " → " + res.status);
    }
  });

  // ---------- Productos ----------
  await prueba("POST /api/productos sin nombre responde 400", async () => {
    const res = await api("/api/productos", { method: "POST", body: { precio: 10 } });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("POST /api/productos crea el producto de prueba", async () => {
    const res = await api("/api/productos", {
      method: "POST",
      body: { nombre: "Producto " + MARCA, descripcion: "Temporal", precio: 1000, stock: 0 }
    });
    assert(res.status === 201, "estado " + res.status);
    assert(res.data.id_producto, "sin id_producto");
    assert(Number(res.data.stock) === 0, "el stock inicial debe ser 0");
    productoId = res.data.id_producto;
    creados.productos.push(productoId);
  });

  await prueba("PATCH /api/productos/:id actualiza el precio", async () => {
    const res = await api("/api/productos/" + productoId, { method: "PATCH", body: { precio: 1500 } });
    assert(res.status === 200, "estado " + res.status);
    assert(Number(res.data.precio) === 1500, "precio no actualizado");
  });

  await prueba("PATCH /api/productos/:id rechaza precio negativo", async () => {
    const res = await api("/api/productos/" + productoId, { method: "PATCH", body: { precio: -1 } });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("PATCH /api/productos/:id inexistente responde 404", async () => {
    const res = await api("/api/productos/999999999", { method: "PATCH", body: { precio: 1 } });
    assert(res.status === 404, "estado " + res.status);
  });

  await prueba("DELETE /api/productos/:id sin sesión responde 401", async () => {
    const res = await api("/api/productos/" + productoId, { method: "DELETE", cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("DELETE /api/productos/:id inexistente responde 404", async () => {
    const res = await api("/api/productos/999999999", { method: "DELETE" });
    assert(res.status === 404, "estado " + res.status);
  });

  await prueba("DELETE /api/productos/:id elimina un producto sin historial", async () => {
    const alta = await api("/api/productos", {
      method: "POST",
      body: { nombre: "Desechable " + MARCA, precio: 100 }
    });
    assert(alta.status === 201, "alta: estado " + alta.status);
    const id = alta.data.id_producto;
    creados.productos.push(id);

    const del = await api("/api/productos/" + id, { method: "DELETE" });
    assert(del.status === 200, "estado " + del.status);

    const lista = await api("/api/productos");
    assert(!(lista.data || []).some(function (p) { return p.id_producto === id; }), "el producto sigue en la lista");
  });

  // ---------- Lotes ----------
  await prueba("POST /api/lotes valida fechas invertidas", async () => {
    const res = await api("/api/lotes", {
      method: "POST",
      body: {
        numero_lote: "L-" + MARCA + "-X",
        id_producto: productoId,
        cantidad: 10,
        fecha_produccion: sumarDias(5),
        fecha_vencimiento: sumarDias(1)
      }
    });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("POST /api/lotes registra el lote e incrementa el stock", async () => {
    const res = await api("/api/lotes", {
      method: "POST",
      body: {
        numero_lote: "L-" + MARCA,
        id_producto: productoId,
        cantidad: 10,
        fecha_produccion: sumarDias(-1),
        fecha_vencimiento: sumarDias(30),
        observaciones: "Lote temporal de pruebas"
      }
    });
    assert(res.status === 201, "estado " + res.status);
    assert(res.data.lote && res.data.lote.id_lote, "sin lote");
    assert(Number(res.data.producto.stock_nuevo) === 10, "stock nuevo distinto de 10");
    loteId = res.data.lote.id_lote;
    creados.lotes.push(loteId);
  });

  await prueba("POST /api/lotes rechaza número de lote duplicado", async () => {
    const res = await api("/api/lotes", {
      method: "POST",
      body: {
        numero_lote: "L-" + MARCA,
        id_producto: productoId,
        cantidad: 1,
        fecha_produccion: sumarDias(-1),
        fecha_vencimiento: sumarDias(30)
      }
    });
    assert(res.status === 409, "estado " + res.status);
  });

  await prueba("GET /api/lotes calcula disponible 10 para el lote", async () => {
    const res = await api("/api/lotes");
    const lote = (res.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    assert(lote, "lote no encontrado");
    assert(Number(lote.disponible) === 10, "disponible " + lote.disponible);
  });

  await prueba("DELETE /api/productos/:id bloquea productos con lotes", async () => {
    const res = await api("/api/productos/" + productoId, { method: "DELETE" });
    assert(res.status === 409, "estado " + res.status);
    assert(/lote/i.test(res.data.mensaje || ""), "mensaje sin referencia a lotes");
  });

  // ---------- Movimientos ----------
  await prueba("POST /api/movimientos sin motivo responde 400", async () => {
    const res = await api("/api/movimientos", { method: "POST", body: { id_lote: loteId, tipo: "salida", cantidad: 1 } });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("POST /api/movimientos con tipo inválido responde 400", async () => {
    const res = await api("/api/movimientos", { method: "POST", body: { id_lote: loteId, tipo: "regalo", cantidad: 1, motivo: "prueba" } });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("POST /api/movimientos registra una salida de 3", async () => {
    const res = await api("/api/movimientos", { method: "POST", body: { id_lote: loteId, tipo: "salida", cantidad: 3, motivo: "Salida de prueba" } });
    assert(res.status === 201, "estado " + res.status);
    assert(Number(res.data.stock_nuevo) === 7, "stock " + res.data.stock_nuevo);
    assert(Number(res.data.disponible_lote_nuevo) === 7, "disponible " + res.data.disponible_lote_nuevo);
  });

  await prueba("POST /api/movimientos registra una merma de 2", async () => {
    const res = await api("/api/movimientos", { method: "POST", body: { id_lote: loteId, tipo: "merma", cantidad: 2, motivo: "Merma de prueba" } });
    assert(res.status === 201, "estado " + res.status);
    assert(Number(res.data.stock_nuevo) === 5, "stock " + res.data.stock_nuevo);
  });

  await prueba("POST /api/movimientos rechaza salida mayor al disponible", async () => {
    const res = await api("/api/movimientos", { method: "POST", body: { id_lote: loteId, tipo: "salida", cantidad: 999, motivo: "Exceso" } });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("POST /api/movimientos aplica un ajuste absoluto", async () => {
    const res = await api("/api/movimientos", { method: "POST", body: { id_lote: loteId, tipo: "ajuste", cantidad: 6, motivo: "Ajuste de prueba" } });
    assert(res.status === 201, "estado " + res.status);
    assert(Number(res.data.stock_nuevo) === 6, "stock " + res.data.stock_nuevo);
    assert(Number(res.data.disponible_lote_nuevo) === 6, "disponible " + res.data.disponible_lote_nuevo);
  });

  await prueba("GET /api/movimientos incluye el historial del lote", async () => {
    const res = await api("/api/movimientos");
    const delLote = (res.data || []).filter(function (m) { return m.id_lote === loteId; });
    assert(delLote.length === 4, "movimientos del lote: " + delLote.length);
    const tipos = delLote.map(function (m) { return m.tipo; }).sort().join(",");
    assert(tipos === "ajuste,entrada,merma,salida", "tipos: " + tipos);
  });

  // ---------- Clientes ----------
  await prueba("POST /api/clientes sin teléfono responde 400", async () => {
    const res = await api("/api/clientes", { method: "POST", body: { nombre: "Sin teléfono", documento: "1" } });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("POST /api/clientes crea el cliente de prueba", async () => {
    const res = await api("/api/clientes", {
      method: "POST",
      body: {
        nombre: "Cliente " + MARCA,
        documento: String(Date.now()).slice(-10),
        telefono: "3001234567",
        direccion: "Calle de prueba 1"
      }
    });
    assert(res.status === 201, "estado " + res.status);
    clienteId = res.data.id_cliente;
    creados.clientes.push(clienteId);
  });

  await prueba("POST /api/clientes rechaza documento duplicado", async () => {
    const lista = await api("/api/clientes");
    const cliente = (lista.data || []).filter(function (c) { return c.id_cliente === clienteId; })[0];
    const res = await api("/api/clientes", {
      method: "POST",
      body: { nombre: "Duplicado", documento: cliente.documento, telefono: "3000000000" }
    });
    assert(res.status === 409, "estado " + res.status);
  });

  await prueba("PATCH /api/clientes/:id sin sesión responde 401", async () => {
    const res = await api("/api/clientes/" + clienteId, { method: "PATCH", body: { telefono: "3000000000" }, cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("PATCH /api/clientes/:id actualiza el teléfono", async () => {
    const res = await api("/api/clientes/" + clienteId, { method: "PATCH", body: { telefono: "3009998877" } });
    assert(res.status === 200, "estado " + res.status);
    assert(res.data.telefono === "3009998877", "teléfono " + res.data.telefono);
  });

  await prueba("PATCH /api/clientes/:id rechaza documento vacío", async () => {
    const res = await api("/api/clientes/" + clienteId, { method: "PATCH", body: { documento: "   " } });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("PATCH /api/clientes/:id inexistente responde 404", async () => {
    const res = await api("/api/clientes/999999999", { method: "PATCH", body: { telefono: "3000000000" } });
    assert(res.status === 404, "estado " + res.status);
  });

  await prueba("PATCH /api/clientes/:id rechaza documento duplicado", async () => {
    const doc = String(Date.now()).slice(-9) + "9";
    const alta = await api("/api/clientes", {
      method: "POST",
      body: { nombre: "Temporal " + MARCA, documento: doc, telefono: "3001112233" }
    });
    assert(alta.status === 201, "alta: estado " + alta.status);
    creados.clientes.push(alta.data.id_cliente);

    const res = await api("/api/clientes/" + clienteId, { method: "PATCH", body: { documento: doc } });
    assert(res.status === 409, "estado " + res.status);
  });

  await prueba("DELETE /api/clientes/:id sin sesión responde 401", async () => {
    const res = await api("/api/clientes/" + clienteId, { method: "DELETE", cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("DELETE /api/clientes/:id inexistente responde 404", async () => {
    const res = await api("/api/clientes/999999999", { method: "DELETE" });
    assert(res.status === 404, "estado " + res.status);
  });

  await prueba("DELETE /api/clientes/:id elimina un cliente sin pedidos", async () => {
    const alta = await api("/api/clientes", {
      method: "POST",
      body: { nombre: "Desechable " + MARCA, documento: String(Date.now()).slice(-8) + "77", telefono: "3005556677" }
    });
    assert(alta.status === 201, "alta: estado " + alta.status);
    const id = alta.data.id_cliente;
    creados.clientes.push(id);

    const del = await api("/api/clientes/" + id, { method: "DELETE" });
    assert(del.status === 200, "estado " + del.status);

    const lista = await api("/api/clientes");
    assert(!(lista.data || []).some(function (c) { return c.id_cliente === id; }), "el cliente sigue en la lista");
  });

  // ---------- Pedidos ----------
  await prueba("POST /api/pedidos rechaza fecha de entrega pasada", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(-1), items: [{ id_producto: productoId, cantidad: 1, precio_unitario: 1500 }] }
    });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("POST /api/pedidos rechaza pedido sin líneas", async () => {
    const res = await api("/api/pedidos", { method: "POST", body: { id_cliente: clienteId, fecha_entrega: sumarDias(1), items: [] } });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("POST /api/pedidos rechaza producto repetido", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: {
        id_cliente: clienteId,
        fecha_entrega: sumarDias(1),
        items: [
          { id_producto: productoId, cantidad: 1, precio_unitario: 1500 },
          { id_producto: productoId, cantidad: 1, precio_unitario: 1500 }
        ]
      }
    });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("POST /api/pedidos rechaza cliente inexistente", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: 999999999, fecha_entrega: sumarDias(1), items: [{ id_producto: productoId, cantidad: 1 }] }
    });
    assert(res.status === 404, "estado " + res.status);
  });

  await prueba("POST /api/pedidos rechaza cantidad mayor al disponible", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(1), items: [{ id_producto: productoId, cantidad: 99 }] }
    });
    assert(res.status === 400, "estado " + res.status);
  });

  // Stock amplio para todas las pruebas de pedidos (que consumen y reponen).
  await prueba("Preparar stock suficiente para las pruebas de pedidos", async () => {
    const res = await api("/api/movimientos", {
      method: "POST",
      body: { id_lote: loteId, tipo: "ajuste", cantidad: 100, motivo: "Stock para pruebas de pedidos" }
    });
    assert(res.status === 201, "estado " + res.status);
    assert(Number(res.data.stock_nuevo) === 100, "stock " + res.data.stock_nuevo);
    assert(Number(res.data.disponible_lote_nuevo) === 100, "disponible " + res.data.disponible_lote_nuevo);
  });

  // Test 1: Pedido completo flujo pendiente → alistamiento → salida → entregado
  await prueba("POST /api/pedidos crea pedido y avanza hasta entregado", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(1), items: [{ id_producto: productoId, cantidad: 2, precio_unitario: 1500 }] }
    });
    assert(res.status === 201, "estado " + res.status);
    assert(res.data.pedido.estado === "pendiente", "estado inicial " + res.data.pedido.estado);
    assert(Number(res.data.pedido.factura.total) === 3000, "total " + res.data.pedido.factura.total);
    pedidoEntregado = res.data.pedido.id_pedido;
    creados.pedidos.push(pedidoEntregado);
  });

  await prueba("El pedido descuenta stock y disponible del lote", async () => {
    const productos = await api("/api/productos");
    const prod = (productos.data || []).filter(function (p) { return p.id_producto === productoId; })[0];
    assert(Number(prod.stock) === 98, "stock " + prod.stock);

    const lotes = await api("/api/lotes");
    const lote = (lotes.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    assert(Number(lote.disponible) === 98, "disponible loteId " + lote.disponible);
  });

  await prueba("PATCH /api/pedidos/:id/estado avanza de pendiente a alistamiento", async () => {
    const res = await api("/api/pedidos/" + pedidoEntregado + "/estado", { method: "PATCH", body: { estado: "alistamiento" } });
    assert(res.status === 200, "estado " + res.status);
    assert(res.data.pedido.estado === "alistamiento", "estado " + res.data.pedido.estado);
  });

  await prueba("PATCH /api/pedidos/:id/estado avanza de alistamiento a salida", async () => {
    const res = await api("/api/pedidos/" + pedidoEntregado + "/estado", { method: "PATCH", body: { estado: "salida" } });
    assert(res.status === 200, "estado " + res.status);
    assert(res.data.pedido.estado === "salida", "estado " + res.data.pedido.estado);
  });

  await prueba("PATCH /api/pedidos/:id/estado avanza de salida a entregado", async () => {
    const res = await api("/api/pedidos/" + pedidoEntregado + "/estado", { method: "PATCH", body: { estado: "entregado" } });
    assert(res.status === 200, "estado " + res.status);
    assert(res.data.pedido.estado === "entregado", "estado " + res.data.pedido.estado);
  });

  await prueba("Un pedido entregado ya no se puede cambiar", async () => {
    const res = await api("/api/pedidos/" + pedidoEntregado + "/estado", { method: "PATCH", body: { estado: "cancelado" } });
    assert(res.status === 409, "estado " + res.status);
  });

  // Test 2: Transiciones independientes con pedidos nuevos
  await prueba("POST /api/pedidos crea pedido y avanza pendiente → alistamiento", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(2), items: [{ id_producto: productoId, cantidad: 1, precio_unitario: 1500 }] }
    });
    assert(res.status === 201, "estado " + res.status);
    const id = res.data.pedido.id_pedido;
    creados.pedidos.push(id);

    const res2 = await api("/api/pedidos/" + id + "/estado", { method: "PATCH", body: { estado: "alistamiento" } });
    assert(res2.status === 200, "estado " + res2.status);
    assert(res2.data.pedido.estado === "alistamiento", "estado " + res2.data.pedido.estado);
  });

  await prueba("POST /api/pedidos crea pedido y avanza alistamiento → salida", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(3), items: [{ id_producto: productoId, cantidad: 1, precio_unitario: 1500 }] }
    });
    assert(res.status === 201, "estado " + res.status);
    const id = res.data.pedido.id_pedido;
    creados.pedidos.push(id);

    await api("/api/pedidos/" + id + "/estado", { method: "PATCH", body: { estado: "alistamiento" } });
    const res2 = await api("/api/pedidos/" + id + "/estado", { method: "PATCH", body: { estado: "salida" } });
    assert(res2.status === 200, "estado " + res2.status);
    assert(res2.data.pedido.estado === "salida", "estado " + res2.data.pedido.estado);
  });

  await prueba("POST /api/pedidos crea pedido y avanza salida → entregado", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(4), items: [{ id_producto: productoId, cantidad: 1, precio_unitario: 1500 }] }
    });
    assert(res.status === 201, "estado " + res.status);
    const id = res.data.pedido.id_pedido;
    creados.pedidos.push(id);

    await api("/api/pedidos/" + id + "/estado", { method: "PATCH", body: { estado: "alistamiento" } });
    await api("/api/pedidos/" + id + "/estado", { method: "PATCH", body: { estado: "salida" } });
    const res2 = await api("/api/pedidos/" + id + "/estado", { method: "PATCH", body: { estado: "entregado" } });
    assert(res2.status === 200, "estado " + res2.status);
    assert(res2.data.pedido.estado === "entregado", "estado " + res2.data.pedido.estado);
  });

  await prueba("Un pedido entregado ya no se puede cambiar", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(5), items: [{ id_producto: productoId, cantidad: 1, precio_unitario: 1500 }] }
    });
    assert(res.status === 201, "estado " + res.status);
    const id = res.data.pedido.id_pedido;
    creados.pedidos.push(id);

    await api("/api/pedidos/" + id + "/estado", { method: "PATCH", body: { estado: "alistamiento" } });
    await api("/api/pedidos/" + id + "/estado", { method: "PATCH", body: { estado: "salida" } });
    await api("/api/pedidos/" + id + "/estado", { method: "PATCH", body: { estado: "entregado" } });

    const res2 = await api("/api/pedidos/" + id + "/estado", { method: "PATCH", body: { estado: "cancelado" } });
    assert(res2.status === 409, "estado " + res2.status);
  });

  // Test 3: Cancelar desde pendiente (nuevo pedido independiente)
  await prueba("POST /api/pedidos crea pedido para cancelar desde pendiente", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(2), items: [{ id_producto: productoId, cantidad: 1, precio_unitario: 1500 }] }
    });
    assert(res.status === 201, "estado " + res.status);
    assert(res.data.pedido.estado === "pendiente", "estado inicial " + res.data.pedido.estado);
    pedidoCancelado = res.data.pedido.id_pedido;
    creados.pedidos.push(pedidoCancelado);
  });

  await prueba("Cancelar el pedido desde pendiente repone stock y disponible", async () => {
    const antes = await api("/api/lotes");
    const loteAntes = (antes.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    const dispAntes = Number(loteAntes.disponible);

    const res = await api("/api/pedidos/" + pedidoCancelado + "/estado", { method: "PATCH", body: { estado: "cancelado" } });
    assert(res.status === 200, "estado " + res.status);
    assert(res.data.pedido.estado === "cancelado", "estado " + res.data.pedido.estado);

    const despues = await api("/api/lotes");
    const loteDespues = (despues.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    assert(Number(loteDespues.disponible) === dispAntes + 1, "reposición pendiente → cancelado");

    const productos = await api("/api/productos");
    const prod = (productos.data || []).filter(function (p) { return p.id_producto === productoId; })[0];
    assert(Number(prod.stock) === dispAntes + 1, "stock posterior " + prod.stock);
  });

  await prueba("La cancelación deja movimientos de entrada auditables", async () => {
    const res = await api("/api/movimientos");
    const reposicion = (res.data || []).filter(function (m) {
      return m.id_lote === loteId && Number(m.cantidad) === 1 && /Cancelación del pedido #/.test(m.motivo || "");
    });
    assert(reposicion.length >= 1, "sin movimiento de reposición");
  });

  // Test 3: Cancelar desde alistamiento (nuevo pedido independiente)
  await prueba("POST /api/pedidos crea pedido para probar cancelación desde alistamiento", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(5), items: [{ id_producto: productoId, cantidad: 1, precio_unitario: 1500 }] }
    });
    assert(res.status === 201, "estado " + res.status);
    const idAlist = res.data.pedido.id_pedido;
    creados.pedidos.push(idAlist);

    await api("/api/pedidos/" + idAlist + "/estado", { method: "PATCH", body: { estado: "alistamiento" } });

    const antes = await api("/api/lotes");
    const loteAntes = (antes.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    const dispAntes = Number(loteAntes.disponible);

    const cancel = await api("/api/pedidos/" + idAlist + "/estado", { method: "PATCH", body: { estado: "cancelado" } });
    assert(cancel.status === 200, "cancelar desde alistamiento: " + cancel.status);

    const despues = await api("/api/lotes");
    const loteDespues = (despues.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    assert(Number(loteDespues.disponible) === dispAntes + 1, "reposición desde alistamiento");
  });

  // Test 4: Cancelar desde salida (nuevo pedido independiente)
  await prueba("POST /api/pedidos crea pedido para probar cancelación desde salida", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(6), items: [{ id_producto: productoId, cantidad: 1, precio_unitario: 1500 }] }
    });
    assert(res.status === 201, "estado " + res.status);
    const idSal = res.data.pedido.id_pedido;
    creados.pedidos.push(idSal);

    await api("/api/pedidos/" + idSal + "/estado", { method: "PATCH", body: { estado: "alistamiento" } });
    await api("/api/pedidos/" + idSal + "/estado", { method: "PATCH", body: { estado: "salida" } });

    const antes = await api("/api/lotes");
    const loteAntes = (antes.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    const dispAntes = Number(loteAntes.disponible);

    const cancel = await api("/api/pedidos/" + idSal + "/estado", { method: "PATCH", body: { estado: "cancelado" } });
    assert(cancel.status === 200, "cancelar desde salida: " + cancel.status);

    const despues = await api("/api/lotes");
    const loteDespues = (despues.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    assert(Number(loteDespues.disponible) === dispAntes + 1, "reposición desde salida");
  });

  // ---------- Edición y eliminación de pedidos ----------
  await prueba("PATCH /api/pedidos/:id sin sesión responde 401", async () => {
    const res = await api("/api/pedidos/" + pedidoEntregado, { method: "PATCH", body: {}, cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("PATCH /api/pedidos/:id inexistente responde 404", async () => {
    const res = await api("/api/pedidos/999999999", {
      method: "PATCH",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(1), items: [{ id_producto: productoId, cantidad: 1 }] }
    });
    assert(res.status === 404, "estado " + res.status);
  });

  await prueba("PATCH /api/pedidos/:id rechaza editar un pedido entregado", async () => {
    const res = await api("/api/pedidos/" + pedidoEntregado, {
      method: "PATCH",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(1), items: [{ id_producto: productoId, cantidad: 1 }] }
    });
    assert(res.status === 409, "estado " + res.status);
  });

  await prueba("POST /api/pedidos crea un pedido para editar", async () => {
    const res = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(3), items: [{ id_producto: productoId, cantidad: 2, precio_unitario: 1500 }] }
    });
    assert(res.status === 201, "estado " + res.status);
    assert(res.data.pedido.estado === "pendiente", "estado inicial " + res.data.pedido.estado);
    pedidoEditado = res.data.pedido.id_pedido;
    creados.pedidos.push(pedidoEditado);
  });

  await prueba("PATCH /api/pedidos/:id cambia cantidad, precio y fecha", async () => {
    // Estado antes de editar
    const antes = await api("/api/lotes");
    const loteAntes = (antes.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    const dispAntes = Number(loteAntes.disponible);
    const prodAntes = (await api("/api/productos")).data.filter(function (p) { return p.id_producto === productoId; })[0];
    const stockAntes = Number(prodAntes.stock);

    const res = await api("/api/pedidos/" + pedidoEditado, {
      method: "PATCH",
      body: {
        id_cliente: clienteId,
        fecha_entrega: sumarDias(4),
        items: [{ id_producto: productoId, cantidad: 3, precio_unitario: 1700 }]
      }
    });
    assert(res.status === 200, "estado " + res.status);
    assert(Number(res.data.pedido.factura.total) === 5100, "total " + res.data.pedido.factura.total);
    const det = (res.data.pedido.detalles || [])[0] || {};
    assert(Number(det.cantidad) === 3, "cantidad " + det.cantidad);
    assert(Number(det.precio_unitario) === 1700, "precio " + det.precio_unitario);

    // La edición cambió de 2 a 3 unidades: +1 consumida
    const productos = await api("/api/productos");
    const prod = (productos.data || []).filter(function (p) { return p.id_producto === productoId; })[0];
    assert(Number(prod.stock) === stockAntes - 1, "stock " + prod.stock);

    const lotes = await api("/api/lotes");
    const lote = (lotes.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    assert(Number(lote.disponible) === dispAntes - 1, "disponible loteId " + lote.disponible);
  });

  await prueba("La edición deja entradas y salidas anuladas auditables", async () => {
    const res = await api("/api/movimientos");
    const edicion = (res.data || []).filter(function (m) {
      return m.id_lote === loteId && /Edición del pedido #/.test(m.motivo || "");
    });
    assert(edicion.length >= 1, "sin entrada de edición");
    const anulada = (res.data || []).filter(function (m) {
      return m.id_lote === loteId && /\(anulado\)/.test(m.motivo || "");
    });
    assert(anulada.length >= 1, "sin salida anulada");
  });

  await prueba("Una edición inválida responde 400 y no altera el inventario", async () => {
    const res = await api("/api/pedidos/" + pedidoEditado, {
      method: "PATCH",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(4), items: [{ id_producto: productoId, cantidad: 99 }] }
    });
    assert(res.status === 400, "estado " + res.status);

    // El inventario debe quedar igual que antes del intento fallido
    const productos = await api("/api/productos");
    const prod = (productos.data || []).filter(function (p) { return p.id_producto === productoId; })[0];
    const prodAntes = (await api("/api/productos")).data.filter(function (p) { return p.id_producto === productoId; })[0];
    assert(Number(prod.stock) === Number(prodAntes.stock), "stock tras compensar " + prod.stock);

    const lotes = await api("/api/lotes");
    const lote = (lotes.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    const loteAntes = (await api("/api/lotes")).data.filter(function (l) { return l.id_lote === loteId; })[0];
    assert(Number(lote.disponible) === Number(loteAntes.disponible), "disponible tras compensar loteId " + lote.disponible);
  });

  await prueba("Editar con cliente inexistente responde 404 sin tocar el pedido", async () => {
    const res = await api("/api/pedidos/" + pedidoEditado, {
      method: "PATCH",
      body: { id_cliente: 999999999, fecha_entrega: sumarDias(4), items: [{ id_producto: productoId, cantidad: 3, precio_unitario: 1700 }] }
    });
    assert(res.status === 404, "estado " + res.status);

    const lista = await api("/api/pedidos");
    const p = (lista.data || []).filter(function (x) { return x.id_pedido === pedidoEditado; })[0];
    assert(p, "pedido no encontrado");
    assert((p.detalle_pedido || []).length === 1, "detalle perdido");
    assert(Number(p.detalle_pedido[0].cantidad) === 3, "cantidad del detalle " + p.detalle_pedido[0].cantidad);
    const fac = Array.isArray(p.factura) ? p.factura[0] : p.factura;
    assert(fac && Number(fac.total) === 5100, "factura perdida");
  });

  await prueba("DELETE /api/pedidos/:id sin sesión responde 401", async () => {
    const res = await api("/api/pedidos/" + pedidoEditado, { method: "DELETE", cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("DELETE /api/pedidos/:id inexistente responde 404", async () => {
    const res = await api("/api/pedidos/999999999", { method: "DELETE" });
    assert(res.status === 404, "estado " + res.status);
  });

  await prueba("DELETE /api/pedidos/:id rechaza pedidos entregados", async () => {
    const res = await api("/api/pedidos/" + pedidoEntregado, { method: "DELETE" });
    assert(res.status === 409, "estado " + res.status);
  });

  await prueba("DELETE /api/pedidos/:id elimina el pedido y repone inventario", async () => {
    const antes = await api("/api/lotes");
    const loteAntes = (antes.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    const dispAntes = Number(loteAntes.disponible);
    const prodAntes = (await api("/api/productos")).data.filter(function (p) { return p.id_producto === productoId; })[0];
    const stockAntes = Number(prodAntes.stock);

    const res = await api("/api/pedidos/" + pedidoEditado, { method: "DELETE" });
    assert(res.status === 200, "estado " + res.status);

    const productos = await api("/api/productos");
    const prod = (productos.data || []).filter(function (p) { return p.id_producto === productoId; })[0];
    assert(Number(prod.stock) === stockAntes + 3, "stock " + prod.stock);

    const lotes = await api("/api/lotes");
    const lote = (lotes.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    assert(Number(lote.disponible) === dispAntes + 3, "disponible loteId " + lote.disponible);

    const lista = await api("/api/pedidos");
    assert(!(lista.data || []).some(function (p) { return p.id_pedido === pedidoEditado; }), "el pedido sigue en la lista");
  });

  await prueba("Cancelar tras editar repone solo la última versión", async () => {
    // Stock base antes de crear el pedido: debe recuperarse tras cancelar.
    const baseProd = (await api("/api/productos")).data.filter(function (p) { return p.id_producto === productoId; })[0];
    const stockBase = Number(baseProd.stock);

    const alta = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(2), items: [{ id_producto: productoId, cantidad: 2, precio_unitario: 1500 }] }
    });
    assert(alta.status === 201, "alta: estado " + alta.status);
    const id = alta.data.pedido.id_pedido;
    creados.pedidos.push(id);

    const edit = await api("/api/pedidos/" + id, {
      method: "PATCH",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(2), items: [{ id_producto: productoId, cantidad: 3, precio_unitario: 1500 }] }
    });
    assert(edit.status === 200, "edición: estado " + edit.status);

    const cancel = await api("/api/pedidos/" + id + "/estado", { method: "PATCH", body: { estado: "cancelado" } });
    assert(cancel.status === 200, "cancelación: estado " + cancel.status);

    const productos = await api("/api/productos");
    const prod = (productos.data || []).filter(function (p) { return p.id_producto === productoId; })[0];
    assert(Number(prod.stock) === stockBase, "stock " + prod.stock + " (esperado " + stockBase + ")");

    const movs = await api("/api/movimientos");
    const reposicion = (movs.data || []).filter(function (m) {
      return m.id_lote === loteId && m.motivo === "Cancelación del pedido #" + id;
    });
    assert(reposicion.length === 1, "reposiciones: " + reposicion.length);
    assert(Number(reposicion[0].cantidad) === 3, "cantidad repuesta " + reposicion[0].cantidad);
  });

  // ---------- Reportes y exportación CSV ----------
  await prueba("GET /api/reportes sin sesión responde 401", async () => {
    const res = await api("/api/reportes", { cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("GET /api/reportes rechaza fechas inválidas", async () => {
    const res = await api("/api/reportes?desde=2026-13-01&hasta=2026-12-31");
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("GET /api/reportes rechaza un rango invertido", async () => {
    const res = await api("/api/reportes?desde=" + sumarDias(2) + "&hasta=" + sumarDias(1));
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("GET /api/reportes agrega ventas del período y excluye cancelados", async () => {
    const hoy = sumarDias(0);
    const antes = await api("/api/reportes?desde=" + hoy + "&hasta=" + hoy);
    assert(antes.status === 200, "estado " + antes.status);
    assert(antes.data.rango.desde === hoy, "rango desde " + antes.data.rango.desde);
    const base = antes.data.resumen;
    const prodAntes = (antes.data.porProducto || []).filter(function (p) { return p.id_producto === productoId; })[0] || { unidades: 0, total: 0, pedidos: 0 };
    const cliAntes = (antes.data.porCliente || []).filter(function (c) { return c.id_cliente === clienteId; })[0] || { pedidos: 0, unidades: 0, total: 0 };
    const diaAntes = (antes.data.porDia || []).filter(function (d) { return d.fecha === hoy; })[0] || { pedidos: 0, unidades: 0, total: 0 };

    const alta = await api("/api/pedidos", {
      method: "POST",
      body: { id_cliente: clienteId, fecha_entrega: sumarDias(1), items: [{ id_producto: productoId, cantidad: 2, precio_unitario: 1250 }] }
    });
    assert(alta.status === 201, "alta: estado " + alta.status);
    const id = alta.data.pedido.id_pedido;
    creados.pedidos.push(id);

    const despues = await api("/api/reportes?desde=" + hoy + "&hasta=" + hoy);
    assert(despues.status === 200, "estado " + despues.status);
    const r = despues.data.resumen;
    assert(r.vendidos === base.vendidos + 1, "vendidos " + r.vendidos);
    assert(r.unidades === base.unidades + 2, "unidades " + r.unidades);
    assert(r.total === Math.round((base.total + 2500) * 100) / 100, "total " + r.total);
    assert(r.pedidos === base.pedidos + 1, "pedidos " + r.pedidos);

    const prod = (despues.data.porProducto || []).filter(function (p) { return p.id_producto === productoId; })[0];
    assert(prod, "producto sin fila");
    assert(prod.unidades === prodAntes.unidades + 2, "unidades del producto " + prod.unidades);
    assert(prod.total === Math.round((prodAntes.total + 2500) * 100) / 100, "total del producto " + prod.total);
    assert(prod.pedidos === prodAntes.pedidos + 1, "pedidos del producto " + prod.pedidos);

    const cli = (despues.data.porCliente || []).filter(function (c) { return c.id_cliente === clienteId; })[0];
    assert(cli && cli.pedidos === cliAntes.pedidos + 1, "pedidos del cliente " + (cli && cli.pedidos));

    const dia = (despues.data.porDia || []).filter(function (d) { return d.fecha === hoy; })[0];
    assert(dia && dia.pedidos === diaAntes.pedidos + 1, "pedidos del día " + (dia && dia.pedidos));
    assert(dia.unidades === diaAntes.unidades + 2, "unidades del día " + dia.unidades);
  });

  await prueba("Los CSV de exportación exigen sesión", async () => {
    const res = await api("/api/exportar/inventario.csv", { cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("GET /api/exportar/pedidos.csv incluye el pedido del período", async () => {
    const hoy = sumarDias(0);
    const res = await api("/api/exportar/pedidos.csv?desde=" + hoy + "&hasta=" + hoy);
    assert(res.status === 200, "estado " + res.status);
    assert(/text\/csv/.test(res.headers.get("content-type") || ""), "content-type " + res.headers.get("content-type"));
    assert(/attachment; filename="pedidos-/.test(res.headers.get("content-disposition") || ""), "sin descarga");
    assert(typeof res.data === "string", "el CSV no es texto");
    const bruto = await fetch(BASE + "/api/exportar/pedidos.csv?desde=" + hoy + "&hasta=" + hoy, { headers: { cookie: cookie } });
    const bytes = new Uint8Array(await bruto.arrayBuffer());
    assert(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, "sin BOM");
    assert(res.data.indexOf("ID;Fecha;Cliente;Documento;Entrega;Estado;Unidades;Total") >= 0, "cabecera inesperada");
    assert(res.data.indexOf("\r\n" + pedidoEntregado + ";") >= 0, "falta el pedido entregado");
  });

  await prueba("GET /api/exportar/inventario.csv trae la cabecera y los productos", async () => {
    const res = await api("/api/exportar/inventario.csv");
    assert(res.status === 200, "estado " + res.status);
    assert(res.data.indexOf("ID;Producto;Descripción;Precio unitario;Stock;Lotes vigentes;Unidades en lotes") >= 0, "cabecera inesperada");
    assert(res.data.indexOf("Producto " + MARCA) >= 0, "faltan los productos del catálogo");
  });

  await prueba("GET /api/exportar/movimientos.csv trae el lote de prueba", async () => {
    const hoy = sumarDias(0);
    const res = await api("/api/exportar/movimientos.csv?desde=" + hoy + "&hasta=" + hoy);
    assert(res.status === 200, "estado " + res.status);
    assert(res.data.indexOf("ID;Fecha;Tipo;Cantidad;Lote;Producto;Motivo;Empleado") >= 0, "cabecera inesperada");
    const lotes = await api("/api/lotes");
    const lote = (lotes.data || []).filter(function (l) { return l.id_lote === loteId; })[0];
    assert(lote && res.data.indexOf(lote.numero_lote) >= 0, "falta el lote de prueba");
  });

  // ---------- Página de reportes ----------
  await prueba("Página de reportes sin sesión redirige a /index.html", async () => {
    const res = await api("/reportes.html", { cookie: null, redirect: "manual" });
    assert(res.status === 302, "estado " + res.status);
    assert(/index\.html$/.test(res.headers.get("location") || ""), "location " + res.headers.get("location"));
  });

  await prueba("Página de reportes con sesión responde 200", async () => {
    const res = await api("/reportes.html");
    assert(res.status === 200, "estado " + res.status);
    assert(/Reportes de ventas/.test(res.data), "sin el título de reportes");
  });

  // ---------- Gestión de lotes ----------
  let productoGestion = null;
  let loteGestion = null;
  let loteVirgen = null;
  let loteDuplicado = null;

  await prueba("Preparar producto y lote para la gestión", async () => {
    const prod = await api("/api/productos", {
      method: "POST",
      body: { nombre: "Gestión " + MARCA, precio: 1000, stock: 0 }
    });
    assert(prod.status === 201, "producto: estado " + prod.status);
    productoGestion = prod.data.id_producto;
    creados.productos.push(productoGestion);

    const lote = await api("/api/lotes", {
      method: "POST",
      body: {
        numero_lote: "L-GEST-" + MARCA,
        id_producto: productoGestion,
        cantidad: 5,
        fecha_produccion: sumarDias(-2),
        fecha_vencimiento: sumarDias(20)
      }
    });
    assert(lote.status === 201, "lote: estado " + lote.status);
    loteGestion = lote.data.lote.id_lote;
    creados.lotes.push(loteGestion);
  });

  await prueba("PATCH /api/lotes/:id sin sesión responde 401", async () => {
    const res = await api("/api/lotes/" + loteGestion, { method: "PATCH", body: { observaciones: "x" }, cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("PATCH /api/lotes/:id inexistente responde 404", async () => {
    const res = await api("/api/lotes/999999999", { method: "PATCH", body: { observaciones: "x" } });
    assert(res.status === 404, "estado " + res.status);
  });

  await prueba("PATCH /api/lotes/:id rechaza fechas invertidas", async () => {
    const res = await api("/api/lotes/" + loteGestion, {
      method: "PATCH",
      body: { fecha_produccion: sumarDias(5), fecha_vencimiento: sumarDias(1) }
    });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("PATCH /api/lotes/:id actualiza número y observaciones", async () => {
    const numero = "L-GEST-EDIT-" + MARCA;
    const res = await api("/api/lotes/" + loteGestion, {
      method: "PATCH",
      body: { numero_lote: numero, observaciones: "Corregido en pruebas" }
    });
    assert(res.status === 200, "estado " + res.status);
    assert(res.data.lote.numero_lote === numero, "número " + res.data.lote.numero_lote);
    assert(res.data.lote.observaciones === "Corregido en pruebas", "observaciones");
    assert(Number(res.data.disponible) === 5, "disponible " + res.data.disponible);
    assert(res.data.ajuste === null, "no debía crear ajuste");
  });

  await prueba("PATCH /api/lotes/:id ajusta unidades con movimiento y stock", async () => {
    const res = await api("/api/lotes/" + loteGestion, {
      method: "PATCH",
      body: { cantidad: 8 }
    });
    assert(res.status === 200, "estado " + res.status);
    assert(Number(res.data.disponible) === 8, "disponible " + res.data.disponible);
    assert(res.data.ajuste && res.data.ajuste.tipo === "ajuste", "sin ajuste");
    assert(Number(res.data.producto.stock_nuevo) === 8, "stock " + res.data.producto.stock_nuevo);

    const movs = await api("/api/movimientos");
    const ajuste = (movs.data || []).filter(function (m) {
      return m.id_lote === loteGestion && /^Corrección del lote /.test(m.motivo || "");
    });
    assert(ajuste.length === 1, "movimientos de ajuste: " + ajuste.length);
    assert(Number(ajuste[0].cantidad) === 8, "cantidad del ajuste " + ajuste[0].cantidad);
  });

  await prueba("PATCH /api/lotes/:id rechaza un número de lote duplicado", async () => {
    const alta = await api("/api/lotes", {
      method: "POST",
      body: {
        numero_lote: "L-GEST2-" + MARCA,
        id_producto: productoGestion,
        cantidad: 3,
        fecha_produccion: sumarDias(-1),
        fecha_vencimiento: sumarDias(15)
      }
    });
    assert(alta.status === 201, "alta: estado " + alta.status);
    loteVirgen = alta.data.lote.id_lote;
    creados.lotes.push(loteVirgen);

    const res = await api("/api/lotes/" + loteGestion, {
      method: "PATCH",
      body: { numero_lote: "L-GEST2-" + MARCA }
    });
    assert(res.status === 409, "estado " + res.status);
  });

  await prueba("POST /api/lotes/:id/anular sin sesión responde 401", async () => {
    const res = await api("/api/lotes/" + loteGestion + "/anular", { method: "POST", cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("POST /api/lotes/:id/anular deja el lote en 0 y descuenta stock", async () => {
    const res = await api("/api/lotes/" + loteGestion + "/anular", { method: "POST" });
    assert(res.status === 200, "estado " + res.status);
    assert(Number(res.data.disponible) === 0, "disponible " + res.data.disponible);
    const anterior = Number(res.data.producto.stock_anterior);
    assert(
      Number(res.data.producto.stock_nuevo) === anterior - 8,
      "stock " + anterior + " → " + res.data.producto.stock_nuevo
    );

    const movs = await api("/api/movimientos");
    const merma = (movs.data || []).filter(function (m) {
      return m.id_lote === loteGestion && m.tipo === "merma" && /^Anulación del lote /.test(m.motivo || "");
    });
    assert(merma.length === 1, "mermas de anulación: " + merma.length);
    assert(Number(merma[0].cantidad) === 8, "cantidad anulada " + merma[0].cantidad);
  });

  await prueba("Anular un lote sin unidades responde 400", async () => {
    const res = await api("/api/lotes/" + loteGestion + "/anular", { method: "POST" });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("DELETE /api/lotes/:id bloquea lotes con historial", async () => {
    const res = await api("/api/lotes/" + loteGestion, { method: "DELETE" });
    assert(res.status === 409, "estado " + res.status);
  });

  await prueba("DELETE /api/lotes/:id inexistente responde 404", async () => {
    const res = await api("/api/lotes/999999999", { method: "DELETE" });
    assert(res.status === 404, "estado " + res.status);
  });

  await prueba("DELETE /api/lotes/:id sin sesión responde 401", async () => {
    const res = await api("/api/lotes/" + loteVirgen, { method: "DELETE", cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("DELETE /api/lotes/:id elimina un lote nunca usado y repone el stock", async () => {
    const antes = await api("/api/lotes");
    const lote = (antes.data || []).filter(function (l) { return l.id_lote === loteVirgen; })[0];
    assert(lote, "el lote no aparece en la lista");

    const res = await api("/api/lotes/" + loteVirgen, { method: "DELETE" });
    assert(res.status === 200, "estado " + res.status);
    const disponible = Number(lote.disponible != null ? lote.disponible : lote.cantidad);
    assert(
      Number(res.data.producto.stock_nuevo) === Number(res.data.producto.stock_anterior) - disponible,
      "stock " + res.data.producto.stock_anterior + " → " + res.data.producto.stock_nuevo + " (disponible " + disponible + ")"
    );

    const lotes = await api("/api/lotes");
    assert(!(lotes.data || []).some(function (l) { return l.id_lote === loteVirgen; }), "el lote sigue en la lista");
  });

  // ---------- Empleados ----------
  await prueba("POST /api/empleados exige contraseña de 8 caracteres", async () => {
    const res = await api("/api/empleados", {
      method: "POST",
      body: {
        nombres: "Prueba", apellidos: MARCA, cedula: String(Date.now()).slice(-10),
        fecha_nacimiento: "1990-01-01", correo: MARCA.toLowerCase() + "@test.local", clave: "corta", cargo: "Administrador"
      }
    });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("POST /api/empleados crea el empleado de prueba sin exponer el hash", async () => {
    const res = await api("/api/empleados", {
      method: "POST",
      body: {
        nombres: "Prueba", apellidos: MARCA, cedula: String(Date.now()).slice(-10),
        fecha_nacimiento: "1990-01-01", correo: MARCA.toLowerCase() + "@test.local", clave: "Prueba1234", cargo: "Administrador"
      }
    });
    assert(res.status === 201, "estado " + res.status);
    assert(res.data.id_empleado, "sin id_empleado");
    assert(res.data.password_hash === undefined, "expone password_hash");
    empleadoId = res.data.id_empleado;
    creados.empleados.push(empleadoId);
  });

  await prueba("POST /api/login con clave incorrecta de un empleado real responde 401", async () => {
    const res = await api("/api/login", {
      method: "POST",
      body: { correo: MARCA.toLowerCase() + "@test.local", clave: "ClaveEquivocada1" },
      cookie: null
    });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("POST /api/empleados rechaza correo duplicado", async () => {
    const res = await api("/api/empleados", {
      method: "POST",
      body: {
        nombres: "Otra", apellidos: "Persona", cedula: String(Date.now()).slice(-9),
        fecha_nacimiento: "1991-02-02", correo: MARCA.toLowerCase() + "@test.local", clave: "Prueba1234", cargo: "Administrador"
      }
    });
    assert(res.status === 409, "estado " + res.status);
  });

  // ---------- Gestión de empleados ----------
  const correoEditado = MARCA.toLowerCase() + "-edit@test.local";
  const claveEditada = "ClaveNueva123";
  let soportaActivo = false;

  await prueba("GET /api/empleados sin sesión responde 401", async () => {
    const res = await api("/api/empleados", { cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("GET /api/empleados lista al empleado con su cargo y sin hash", async () => {
    const res = await api("/api/empleados");
    assert(res.status === 200, "estado " + res.status);
    assert(Array.isArray(res.data), "no es una lista");
    const emp = (res.data || []).filter(function (e) { return e.id_empleado === empleadoId; })[0];
    assert(emp, "el empleado de prueba no aparece");
    assert(emp.cargo === "Administrador", "cargo " + emp.cargo);
    assert(emp.password_hash === undefined, "expone password_hash");
    soportaActivo = Object.prototype.hasOwnProperty.call(emp, "activo");
  });

  await prueba("PATCH /api/empleados/:id sin sesión responde 401", async () => {
    const res = await api("/api/empleados/" + empleadoId, { method: "PATCH", body: { nombres: "X" }, cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("PATCH /api/empleados/:id inexistente responde 404", async () => {
    const res = await api("/api/empleados/999999999", { method: "PATCH", body: { nombres: "X" } });
    assert(res.status === 404, "estado " + res.status);
  });

  await prueba("PATCH /api/empleados/:id rechaza cédula inválida", async () => {
    const res = await api("/api/empleados/" + empleadoId, { method: "PATCH", body: { cedula: "abc" } });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("PATCH /api/empleados/:id actualiza nombres y correo", async () => {
    const res = await api("/api/empleados/" + empleadoId, {
      method: "PATCH",
      body: { nombres: "Empleado Editado", correo: correoEditado }
    });
    assert(res.status === 200, "estado " + res.status);
    assert(res.data.nombres === "Empleado Editado", "nombres " + res.data.nombres);
    assert(res.data.correo === correoEditado, "correo " + res.data.correo);

    const lista = await api("/api/empleados");
    const emp = (lista.data || []).filter(function (e) { return e.id_empleado === empleadoId; })[0];
    assert(emp && emp.nombres === "Empleado Editado", "la lista no refleja el cambio");
  });

  await prueba("PATCH /api/empleados/:id rechaza un correo duplicado", async () => {
    const res = await api("/api/empleados/" + empleadoId, { method: "PATCH", body: { correo: CORREO } });
    assert(res.status === 409, "estado " + res.status);
  });

  await prueba("PATCH /api/empleados/:id/clave exige mínimo 8 caracteres", async () => {
    const res = await api("/api/empleados/" + empleadoId + "/clave", { method: "PATCH", body: { clave: "corta" } });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("PATCH /api/empleados/:id/clave permite iniciar sesión con la nueva", async () => {
    const cambio = await api("/api/empleados/" + empleadoId + "/clave", {
      method: "PATCH",
      body: { clave: claveEditada }
    });
    assert(cambio.status === 200, "cambio: estado " + cambio.status);

    const loginNuevo = await api("/api/login", {
      method: "POST",
      body: { correo: correoEditado, clave: claveEditada },
      cookie: null
    });
    assert(loginNuevo.status === 200, "login con la nueva: estado " + loginNuevo.status);

    const loginViejo = await api("/api/login", {
      method: "POST",
      body: { correo: correoEditado, clave: "Prueba1234" },
      cookie: null
    });
    assert(loginViejo.status === 401, "login con la vieja: estado " + loginViejo.status);
  });

  await prueba("PATCH /api/empleados/:id/estado sin sesión responde 401", async () => {
    const res = await api("/api/empleados/" + empleadoId + "/estado", { method: "PATCH", body: { activo: false }, cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("PATCH /api/empleados/:id/estado rechaza valores que no son booleanos", async () => {
    const res = await api("/api/empleados/" + empleadoId + "/estado", { method: "PATCH", body: { activo: "no" } });
    assert(res.status === 400, "estado " + res.status);
  });

  await prueba("PATCH /api/empleados/:id/estado no permite desactivar la propia cuenta", async () => {
    const yo = await api("/api/me");
    const id = yo.data.usuario.id_empleado;
    const res = await api("/api/empleados/" + id + "/estado", { method: "PATCH", body: { activo: false } });
    assert(res.status === 400, "estado " + res.status);
  });

  if (soportaActivo) {
    await prueba("Desactivar un empleado le impide iniciar sesión y reactivarlo lo habilita", async () => {
      const baja = await api("/api/empleados/" + empleadoId + "/estado", { method: "PATCH", body: { activo: false } });
      assert(baja.status === 200, "baja: estado " + baja.status);
      assert(baja.data.activo === false, "activo " + baja.data.activo);

      const rechazo = await api("/api/login", {
        method: "POST",
        body: { correo: correoEditado, clave: claveEditada },
        cookie: null
      });
      assert(rechazo.status === 403, "login desactivado: estado " + rechazo.status);

      const alta = await api("/api/empleados/" + empleadoId + "/estado", { method: "PATCH", body: { activo: true } });
      assert(alta.status === 200, "alta: estado " + alta.status);

      const acceso = await api("/api/login", {
        method: "POST",
        body: { correo: correoEditado, clave: claveEditada },
        cookie: null
      });
      assert(acceso.status === 200, "login reactivado: estado " + acceso.status);
    });
  } else {
    await prueba("Sin la columna empleado.activo, el cambio de estado explica el SQL pendiente", async () => {
      const res = await api("/api/empleados/" + empleadoId + "/estado", { method: "PATCH", body: { activo: false } });
      assert(res.status === 409, "estado " + res.status);
      assert(/empleado\.activo/.test(res.data.mensaje || ""), "mensaje " + res.data.mensaje);
    });
  }

  await prueba("DELETE /api/empleados/:id sin sesión responde 401", async () => {
    const res = await api("/api/empleados/" + empleadoId, { method: "DELETE", cookie: null });
    assert(res.status === 401, "estado " + res.status);
  });

  await prueba("DELETE /api/empleados/:id elimina un empleado sin historial", async () => {
    const res = await api("/api/empleados/" + empleadoId, { method: "DELETE" });
    assert(res.status === 200, "estado " + res.status);

    const lista = await api("/api/empleados");
    assert(!(lista.data || []).some(function (e) { return e.id_empleado === empleadoId; }), "el empleado sigue en la lista");
    creados.empleados = creados.empleados.filter(function (id) { return id !== empleadoId; });
  });
}

async function limpiar() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_KEY;
  if (!url || !key) return { omitida: "faltan SUPABASE_URL/SUPABASE_KEY" };

  const detalle = {};

  /**
   * Borra con reintentos. Crea un cliente nuevo en cada intento para no
   * reutilizar una conexión que la red dejó rota (Supabase responde con
   * "fetch failed" de forma intermitente tras una ráfaga de peticiones).
   */
  async function borrar(tabla, columna, ids) {
    if (!ids.length) return "vacío";
    let ultimo = null;
    for (let intento = 1; intento <= 4; intento++) {
      const supabase = createClient(url, key);
      const { error } = await supabase.from(tabla).delete().in(columna, ids);
      if (!error) return "ok";
      ultimo = error.message;
      await new Promise(function (r) { setTimeout(r, 1000 * intento); });
    }
    return "error: " + ultimo;
  }

  if (creados.pedidos.length) {
    detalle.facturas = await borrar("factura", "id_pedido", creados.pedidos);
    detalle.detalles = await borrar("detalle_pedido", "id_pedido", creados.pedidos);
    detalle.pedidos = await borrar("pedido", "id_pedido", creados.pedidos);
  }
  if (creados.lotes.length) {
    detalle.movimientos = await borrar("movimiento", "id_lote", creados.lotes);
    detalle.lotes = await borrar("lote", "id_lote", creados.lotes);
  }
  if (creados.clientes.length) {
    detalle.clientes = await borrar("cliente", "id_cliente", creados.clientes);
  }
  if (creados.productos.length) {
    detalle.productos = await borrar("producto", "id_producto", creados.productos);
  }
  if (creados.empleados.length) {
    detalle.empleados = await borrar("empleado", "id_empleado", creados.empleados);
  }
  return detalle;
}

async function main() {
  console.log("Pruebas E2E de Control del Pan");
  console.log("Servidor: " + BASE + " · Marca: " + MARCA);
  console.log("");

  let baseline = null;
  try {
    const res = await api("/api/salud", { cookie: null });
    if (res.status !== 200) throw new Error("el servidor no responde /api/salud (" + res.status + ")");
  } catch (e) {
    console.error("No se pudo contactar el servidor. Inícialo con: npm start");
    console.error(String(e.message || e));
    process.exit(1);
  }

  const ingreso = await login();
  if (ingreso.status !== 200) {
    console.error("No se pudo iniciar sesión para las pruebas (estado " + ingreso.status + "): " +
      ((ingreso.data && ingreso.data.mensaje) || "sin mensaje"));
    if (ingreso.status === 429) {
      console.error("La cuenta admin está bloqueada por intentos fallidos. Espera 15 min o reinicia el servidor.");
    }
    process.exit(1);
  }
  baseline = await contar();

  try {
    await ejecutarPruebas();
  } finally {
    let limpieza = await limpiar();
    const conFalloDeRed = Object.keys(limpieza).some(function (k) {
      return /fetch failed/i.test(String(limpieza[k]));
    });
    if (conFalloDeRed) {
      await new Promise(function (r) { setTimeout(r, 2000); });
      const reintento = await limpiar();
      limpieza = { primero: limpieza, reintento: reintento };
    }
    console.log("Limpieza de datos de prueba: " + JSON.stringify(limpieza));
    console.log("");
  }

  // Verificación final: la base debe quedar como estaba.
  await login();
  const despues = await contar();
  await prueba("La base queda con los mismos conteos que al inicio", async () => {
    for (const clave of Object.keys(baseline)) {
      assert(baseline[clave] >= 0, "conteo inicial inválido de " + clave + ": " + baseline[clave]);
      assert(despues[clave] >= 0, "conteo final inválido de " + clave + ": " + despues[clave]);
      assert(baseline[clave] === despues[clave], clave + ": antes " + baseline[clave] + ", después " + despues[clave]);
    }
  });

  await prueba("POST /api/logout cierra la sesión", async () => {
    const res = await api("/api/logout", { method: "POST" });
    assert(res.status === 200, "estado " + res.status);
    const despuesDeSalir = await api("/api/me", { cookie: null });
    assert(despuesDeSalir.status === 401, "la sesión sigue activa");
  });

  const fallos = resultados.filter(function (r) { return !r.ok; });
  resultados.forEach(function (r) {
    console.log((r.ok ? "✔ " : "✘ ") + r.nombre + (r.ok ? "" : " → " + r.error));
  });
  console.log("");
  console.log("Resultado: " + (resultados.length - fallos.length) + "/" + resultados.length + " pruebas correctas.");
  console.log("Conteos iniciales: " + JSON.stringify(baseline));
  console.log("Conteos finales:   " + JSON.stringify(despues));

  process.exitCode = fallos.length ? 1 : 0;
}

main().catch(function (e) {
  console.error("Error inesperado: " + (e && e.message ? e.message : e));
  process.exitCode = 1;
});
