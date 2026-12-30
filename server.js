require('dotenv').config();
const express = require("express");
const path = require("path");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
);

// Sesión: cookie httpOnly con 1 hora de inactividad. `rolling` renueva la
// cookie en cada petición, así que una sesión sin actividad expira a la hora
// y el usuario vuelve al inicio de sesión.
// `secure` se activa automáticamente en NODE_ENV=production; usa
// SESSION_SECURE=true para forzarla en despliegues detrás de proxy HTTPS
// sin cambiar NODE_ENV (no romperá el desarrollo local en HTTP).
const SESION_MAX_MS = 60 * 60 * 1000; // 1 hora
app.use(session({
  secret: process.env.SESSION_SECRET || "control-del-pan-dev-secret-cambiar",
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" || process.env.SESSION_SECURE === "true",
    maxAge: SESION_MAX_MS
  }
}));

/**
 * Control de intentos fallidos de inicio de sesión.
 *
 * Tras 3 intentos fallidos para el mismo correo desde la misma IP, el acceso
 * queda bloqueado 15 minutos. Es memoria del proceso: se reinicia con el
 * servidor y no requiere una tabla nueva.
 */
const INTENTOS_MAXIMOS = 3;
const BLOQUEO_MS = 15 * 60 * 1000; // 15 minutos
const intentosLogin = new Map();

function claveIntentoLogin(req, correo) {
  return `${String(correo || "").trim().toLowerCase()}|${req.ip}`;
}

/** Devuelve el registro si la clave está bloqueada; limpia bloqueos vencidos. */
function bloqueoVigente(clave) {
  const reg = intentosLogin.get(clave);
  if (!reg) return null;
  if (!reg.bloqueadoHasta) return null;
  if (reg.bloqueadoHasta > Date.now()) return reg;
  intentosLogin.delete(clave);
  return null;
}

/** Suma un intento fallido y bloquea al alcanzar el máximo. */
function registrarIntentoFallido(clave) {
  const reg = intentosLogin.get(clave) || { fallos: 0, bloqueadoHasta: 0 };
  reg.fallos += 1;
  if (reg.fallos >= INTENTOS_MAXIMOS) {
    reg.bloqueadoHasta = Date.now() + BLOQUEO_MS;
  }
  intentosLogin.set(clave, reg);
  return reg;
}

/** Limpia el contador cuando el acceso es correcto. */
function limpiarIntentos(clave) {
  intentosLogin.delete(clave);
}

/** Exige sesión iniciada para endpoints de API. */
function requireAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  return res.status(401).json({ mensaje: "No autenticado. Inicie sesión." });
}

/**
 * Calcula las unidades disponibles de un lote releyendo su historial de
 * movimientos en orden.
 *
 * Los lotes nuevos registran un movimiento de entrada inicial
 * ("Producción del lote ..."), así que el saldo parte de 0. Los lotes
 * antiguos (creados antes del historial) no tienen ese movimiento: para
 * ellos la cantidad de producción es el saldo base.
 */
function calcularDisponible(lote, movs) {
  const propios = (movs || []).filter(m => m.id_lote === lote.id_lote);
  const tieneEntradaInicial = propios.some(
    m => m.tipo === "entrada" && /^Producción del lote/i.test(m.motivo || "")
  );

  let disponible = tieneEntradaInicial ? 0 : Number(lote.cantidad || 0);
  for (const m of propios) {
    const cant = Number(m.cantidad || 0);
    if (m.tipo === "entrada") disponible += cant;
    else if (m.tipo === "salida" || m.tipo === "merma") disponible -= cant;
    else if (m.tipo === "ajuste") disponible = cant;
  }
  return disponible;
}

/** Versión async: consulta el historial del lote y calcula su disponible. */
async function disponibleLote(lote) {
  const { data, error } = await supabase
    .from("movimiento")
    .select("id_lote, tipo, cantidad, motivo")
    .eq("id_lote", lote.id_lote)
    .order("id_movimiento", { ascending: true });
  if (error) throw error;
  return calcularDisponible(lote, data || []);
}

/** Fecha de hoy en formato YYYY-MM-DD (hora local del servidor). */
function hoyISO() {
  const d = new Date();
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

/** Valida que el texto tenga forma YYYY-MM-DD y sea una fecha real. */
function fechaISOValida(valor) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(valor || ""))) return false;
  const [y, m, d] = String(valor).split("-").map(Number);
  const fecha = new Date(Date.UTC(y, m - 1, d));
  return fecha.getUTCFullYear() === y && fecha.getUTCMonth() === m - 1 && fecha.getUTCDate() === d;
}

/** Fecha local (YYYY-MM-DD) de una marca de tiempo ISO devuelta por Supabase. */
function fechaLocalDe(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "";
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

/** Error con estado HTTP para responder tras compensar una operación. */
class ErrorNegocio extends Error {
  constructor(estado, mensaje) {
    super(mensaje);
    this.estado = estado;
  }
}

/**
 * Normaliza el rango de fechas de reportes y exportaciones.
 * Por defecto: del primer día del mes actual a hoy. Ambos extremos inclusive.
 * `inicio` y `fin` son los límites en hora local: [inicio, fin).
 */
function rangoReporte(query) {
  const hoy = hoyISO();
  const desde = query && query.desde ? String(query.desde) : hoy.slice(0, 8) + "01";
  const hasta = query && query.hasta ? String(query.hasta) : hoy;
  if (!fechaISOValida(desde) || !fechaISOValida(hasta)) {
    return { error: { estado: 400, mensaje: "Las fechas deben tener el formato AAAA-MM-DD." } };
  }
  if (desde > hasta) {
    return { error: { estado: 400, mensaje: "La fecha inicial no puede ser posterior a la final." } };
  }
  const [yd, md, dd] = desde.split("-").map(Number);
  const [yh, mh, dh] = hasta.split("-").map(Number);
  return {
    desde,
    hasta,
    inicio: new Date(yd, md - 1, dd).toISOString(),
    fin: new Date(yh, mh - 1, dh + 1).toISOString()
  };
}

/** Redondea un monto a dos decimales. */
function redondear(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

/** Escapa un valor para CSV separado por punto y coma. */
function csvCampo(valor) {
  const texto = valor === null || valor === undefined ? "" : String(valor);
  return /[";\r\n]/.test(texto) ? '"' + texto.replace(/"/g, '""') + '"' : texto;
}

/** Construye un CSV con BOM (para Excel) y saltos CRLF. */
function generarCSV(columnas, filas) {
  const cabecera = columnas.map(c => csvCampo(c.titulo)).join(";");
  const cuerpo = (filas || []).map(fila =>
    columnas.map(c => csvCampo(fila[c.campo])).join(";")
  ).join("\r\n");
  return "\ufeff" + cabecera + "\r\n" + (cuerpo ? cuerpo + "\r\n" : "");
}

/** Envía un CSV como descarga. */
function enviarCSV(res, nombre, contenido) {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${nombre}"`);
  res.send(contenido);
}

/**
 * Disponibilidad vendible por producto: suma el saldo de sus lotes vigentes
 * (fecha_vencimiento >= hoy). Devuelve un Map id_producto ->
 * { disponible, lotes: [{ ..., disponible }] } ordenado por vencimiento.
 *
 * Los lotes vencidos no se ofrecen para pedidos nuevos.
 */
async function disponibilidadVendible() {
  const hoy = hoyISO();

  const { data: lotes, error: errLotes } = await supabase
    .from("lote")
    .select("id_lote, numero_lote, cantidad, fecha_vencimiento, id_producto")
    .gte("fecha_vencimiento", hoy)
    .order("fecha_vencimiento", { ascending: true })
    .order("id_lote", { ascending: true });
  if (errLotes) throw errLotes;

  const { data: movs, error: errMov } = await supabase
    .from("movimiento")
    .select("id_lote, tipo, cantidad, motivo")
    .order("id_movimiento", { ascending: true });
  if (errMov) throw errMov;

  const mapa = new Map();
  for (const lote of lotes || []) {
    const disp = calcularDisponible(lote, movs || []);
    if (disp <= 0) continue;
    if (!mapa.has(lote.id_producto)) {
      mapa.set(lote.id_producto, { disponible: 0, lotes: [] });
    }
    const entrada = mapa.get(lote.id_producto);
    entrada.disponible += disp;
    entrada.lotes.push({ ...lote, disponible: disp });
  }
  return mapa;
}

/** Páginas internas que requieren sesión. */
const PAGINAS_PROTEGIDAS = [
  "/inventario.html",
  "/lote.html",
  "/movimiento.html",
  "/pedido.html",
  "/reportes.html",
  "/empleado.html",
  "/error.html"
];

// Proteger páginas ANTES de servir estáticos.
app.use((req, res, next) => {
  const p = req.path.toLowerCase();
  if (PAGINAS_PROTEGIDAS.includes(p) && !(req.session && req.session.user)) {
    return res.redirect("/index.html");
  }
  next();
});

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/salud", (req, res) => {
  res.json({
    estado: "ok",
    sistema: "control del pan ",
    fecha: new Date().toISOString()
  });
});

/** ==================== AUTENTICACIÓN ==================== */

/** Iniciar sesión con correo y contraseña */
app.post("/api/login", async (req, res) => {
  try {
    const { correo, clave } = req.body || {};
    if (!correo || !clave) {
      return res.status(400).json({ mensaje: "Correo y contraseña son obligatorios." });
    }

    const claveIntento = claveIntentoLogin(req, correo);
    const bloqueo = bloqueoVigente(claveIntento);
    if (bloqueo) {
      const minutos = Math.max(1, Math.ceil((bloqueo.bloqueadoHasta - Date.now()) / 60000));
      return res.status(429).json({
        mensaje: `Demasiados intentos fallidos. Intente de nuevo en ${minutos} minuto(s).`
      });
    }

    // select("*") tolera que la columna opcional `activo` aún no exista.
    const { data: emp, error } = await supabase
      .from("empleado")
      .select("*")
      .ilike("correo", correo.trim())
      .maybeSingle();
    if (error) throw error;

    // Mensaje genérico: no revelar si el correo existe.
    if (!emp || !emp.password_hash) {
      registrarIntentoFallido(claveIntento);
      return res.status(401).json({ mensaje: "Correo o contraseña incorrectos." });
    }

    const okPass = await bcrypt.compare(String(clave), emp.password_hash);
    if (!okPass) {
      registrarIntentoFallido(claveIntento);
      return res.status(401).json({ mensaje: "Correo o contraseña incorrectos." });
    }

    // Empleado desactivado: la contraseña es correcta, pero el acceso se niega.
    if (emp.activo === false) {
      return res.status(403).json({ mensaje: "El usuario está desactivado. Contacte al administrador." });
    }

    limpiarIntentos(claveIntento);

    req.session.user = {
      id_empleado: emp.id_empleado,
      nombres: emp.nombres,
      apellidos: emp.apellidos,
      correo: emp.correo,
      id_cargo: emp.id_cargo
    };

    res.json({ usuario: req.session.user });
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Cerrar sesión */
app.post("/api/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("connect.sid");
    res.json({ mensaje: "Sesión cerrada." });
  });
});

/** Usuario actual (401 si no hay sesión) */
app.get("/api/me", (req, res) => {
  if (req.session && req.session.user) {
    return res.json({ usuario: req.session.user });
  }
  return res.status(401).json({ mensaje: "No autenticado." });
});

app.get("/api/productos", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase.from("producto").select("*");
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Crear un producto con su stock inicial */
app.post("/api/productos", requireAuth, async (req, res) => {
  try {
    const { nombre, descripcion, precio, id_categoria, stock } = req.body;
    if (!nombre) {
      return res.status(400).json({ mensaje: "El nombre del producto es obligatorio." });
    }
    // Resolver categoría: si no se envía una, usar la existente o crear "General"
    let catId = id_categoria != null ? Number(id_categoria) : null;
    if (!catId) {
      const { data: cats } = await supabase.from("categoria").select("id_categoria").limit(1);
      if (cats && cats.length) {
        catId = cats[0].id_categoria;
      } else {
        const { data: nueva } = await supabase.from("categoria").insert([{ nombre: "General" }]).select("id_categoria");
        catId = nueva && nueva[0] ? nueva[0].id_categoria : null;
      }
    }
    if (!catId) {
      return res.status(500).json({ mensaje: "No se pudo resolver una categoría para el producto." });
    }

    const payload = {
      nombre,
      descripcion,
      precio: precio != null ? Number(precio) : 0,
      id_categoria: catId,
      stock: stock != null ? Number(stock) : 0
    };
    const { data, error } = await supabase.from("producto").insert([payload]).select();
    if (error) throw error;
    res.status(201).json(data[0]);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Editar nombre, descripción o precio de un producto */
app.patch("/api/productos/:id", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { nombre, descripcion, precio } = req.body;
    const cambios = {};

    if (nombre !== undefined) {
      const n = String(nombre).trim();
      if (!n) {
        return res.status(400).json({ mensaje: "El nombre del producto no puede estar vacío." });
      }
      if (n.length > 100) {
        return res.status(400).json({ mensaje: "El nombre no puede superar 100 caracteres." });
      }
      cambios.nombre = n;
    }

    if (descripcion !== undefined) {
      const d = String(descripcion == null ? "" : descripcion).trim();
      if (d.length > 200) {
        return res.status(400).json({ mensaje: "La descripción no puede superar 200 caracteres." });
      }
      cambios.descripcion = d;
    }

    if (precio !== undefined) {
      const p = Number(precio);
      if (!Number.isFinite(p) || p < 0) {
        return res.status(400).json({ mensaje: "El precio debe ser un número mayor o igual a 0." });
      }
      cambios.precio = p;
    }

    if (!Object.keys(cambios).length) {
      return res.status(400).json({ mensaje: "No hay campos para actualizar." });
    }

    const { data, error } = await supabase
      .from("producto")
      .update(cambios)
      .eq("id_producto", id)
      .select();
    if (error) throw error;
    if (!data || !data.length) {
      return res.status(404).json({ mensaje: "Producto no encontrado." });
    }
    res.json(data[0]);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Eliminar un producto sin historial (lotes o pedidos) */
app.delete("/api/productos/:id", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { data: producto, error } = await supabase
      .from("producto")
      .select("id_producto, nombre")
      .eq("id_producto", id)
      .maybeSingle();
    if (error) throw error;
    if (!producto) {
      return res.status(404).json({ mensaje: "Producto no encontrado." });
    }

    const { count: lotes, error: errLotes } = await supabase
      .from("lote")
      .select("id_lote", { count: "exact", head: true })
      .eq("id_producto", id);
    if (errLotes) throw errLotes;
    if (lotes > 0) {
      return res.status(409).json({
        mensaje: `El producto tiene ${lotes} lote(s) registrado(s); no se puede eliminar.`
      });
    }

    const { count: detalles, error: errDet } = await supabase
      .from("detalle_pedido")
      .select("id_detalle", { count: "exact", head: true })
      .eq("id_producto", id);
    if (errDet) throw errDet;
    if (detalles > 0) {
      return res.status(409).json({
        mensaje: `El producto aparece en ${detalles} pedido(s); no se puede eliminar.`
      });
    }

    const { error: errDel } = await supabase.from("producto").delete().eq("id_producto", id);
    if (errDel) throw errDel;

    res.json({ mensaje: "Producto eliminado.", producto });
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Actualizar el stock de un producto (entrada, salida, merma o ajuste) */
app.patch("/api/productos/:id/stock", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { cantidad, tipo } = req.body;
    if (!cantidad) {
      return res.status(400).json({ mensaje: "La cantidad es obligatoria." });
    }
    const cant = Number(cantidad);
    if (!Number.isFinite(cant) || cant <= 0) {
      return res.status(400).json({ mensaje: "La cantidad debe ser un número mayor a 0." });
    }

    const { data: producto, error: errGet } = await supabase
      .from("producto")
      .select("*")
      .eq("id_producto", id)
      .single();
    if (errGet) throw errGet;
    if (!producto) {
      return res.status(404).json({ mensaje: "Producto no encontrado." });
    }

    const actual = Number(producto.stock || 0);
    let nuevo;
    if (tipo === "salida" || tipo === "merma") {
      nuevo = actual - cant;
      if (nuevo < 0) {
        return res.status(400).json({ mensaje: `Stock insuficiente. Disponible: ${actual}.` });
      }
    } else if (tipo === "ajuste") {
      nuevo = cant;
    } else {
      nuevo = actual + cant;
    }

    const { data, error } = await supabase
      .from("producto")
      .update({ stock: nuevo })
      .eq("id_producto", id)
      .select();
    if (error) throw error;
    res.json({ producto: data[0], stock_anterior: actual, stock_nuevo: nuevo });
  } catch (err) {
    const msg = err.message || "";
    if (/stock/i.test(msg)) {
      return res.status(500).json({
        mensaje: "La tabla producto no tiene la columna 'stock'. Agrégala en el SQL Editor de Supabase:\nALTER TABLE producto ADD COLUMN stock INTEGER NOT NULL DEFAULT 0;"
      });
    }
    res.status(500).json({ mensaje: err.message });
  }
});

/** ==================== LOTES ==================== */

/** Listar lotes con info de producto y unidades disponibles */
app.get("/api/lotes", requireAuth, async (req, res) => {
  try {
    const { data: lotes, error } = await supabase
      .from("lote")
      .select(`
        *,
        producto:producto!id_producto (
          id_producto,
          nombre,
          stock
        )
      `)
      .order("created_at", { ascending: false });
    if (error) throw error;

    // Reconstruir el disponible de cada lote con el historial de movimientos.
    const { data: movs, error: errMov } = await supabase
      .from("movimiento")
      .select("id_lote, tipo, cantidad, motivo")
      .order("id_movimiento", { ascending: true });
    if (errMov) throw errMov;

    const data = (lotes || []).map(l => ({
      ...l,
      disponible: calcularDisponible(l, movs || [])
    }));

    res.json(data);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Registrar lote de producción: crea lote + actualiza stock producto */
app.post("/api/lotes", requireAuth, async (req, res) => {
  try {
    const { numero_lote, id_producto, cantidad, fecha_produccion, fecha_vencimiento, observaciones } = req.body;

    // Validaciones básicas
    if (!numero_lote || !numero_lote.trim()) {
      return res.status(400).json({ mensaje: "El número de lote es obligatorio." });
    }
    if (!id_producto) {
      return res.status(400).json({ mensaje: "Debe seleccionar un producto." });
    }
    const cant = Number(cantidad);
    if (!Number.isFinite(cant) || cant <= 0) {
      return res.status(400).json({ mensaje: "La cantidad debe ser un número mayor a 0." });
    }
    if (!fecha_produccion) {
      return res.status(400).json({ mensaje: "La fecha de producción es obligatoria." });
    }
    if (!fecha_vencimiento) {
      return res.status(400).json({ mensaje: "La fecha de vencimiento es obligatoria." });
    }
    if (new Date(fecha_vencimiento) <= new Date(fecha_produccion)) {
      return res.status(400).json({ mensaje: "La fecha de vencimiento debe ser posterior a la de producción." });
    }

    // Verificar que el producto existe
    const { data: prod, error: errProd } = await supabase
      .from("producto")
      .select("*")
      .eq("id_producto", id_producto)
      .single();
    if (errProd) throw errProd;
    if (!prod) {
      return res.status(404).json({ mensaje: "Producto no encontrado." });
    }

    // Verificar unicidad de número de lote
    const { data: existing } = await supabase
      .from("lote")
      .select("id_lote")
      .eq("numero_lote", numero_lote.trim())
      .maybeSingle();
    if (existing) {
      return res.status(409).json({ mensaje: `Ya existe un lote con el número "${numero_lote}".` });
    }

    // Transacción lógica: 1) lote, 2) movimiento de entrada, 3) stock producto
    const { data: lote, error: errLote } = await supabase
      .from("lote")
      .insert([{
        numero_lote: numero_lote.trim(),
        id_producto: Number(id_producto),
        cantidad: cant,
        fecha_produccion,
        fecha_vencimiento,
        observaciones: observaciones || null
      }])
      .select()
      .single();
    if (errLote) throw errLote;

    // Registrar la entrada de producción en el historial de movimientos.
    const { error: errMov } = await supabase
      .from("movimiento")
      .insert([{
        tipo: "entrada",
        cantidad: cant,
        motivo: `Producción del lote ${lote.numero_lote}`,
        id_lote: lote.id_lote,
        id_empleado: req.session.user.id_empleado
      }]);
    if (errMov) {
      // Revertir el lote para no dejarlo sin su movimiento de entrada.
      await supabase.from("lote").delete().eq("id_lote", lote.id_lote);
      throw errMov;
    }

    // Actualizar stock (entrada)
    const actual = Number(prod.stock || 0);
    const nuevo = actual + cant;
    const { error: errStock } = await supabase
      .from("producto")
      .update({ stock: nuevo })
      .eq("id_producto", id_producto);
    if (errStock) {
      // Compensación: deshacer movimiento y lote si el stock no se pudo actualizar.
      await supabase.from("movimiento").delete().eq("id_lote", lote.id_lote);
      await supabase.from("lote").delete().eq("id_lote", lote.id_lote);
      throw errStock;
    }

    res.status(201).json({
      lote,
      movimiento: { tipo: "entrada", cantidad: cant },
      producto: { ...prod, stock_anterior: actual, stock_nuevo: nuevo }
    });
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/**
 * Editar un lote.
 *
 * Permite corregir número, fechas y observaciones. Si se envía `cantidad`,
 * se interpreta como el nuevo saldo disponible y se registra un movimiento
 * de `ajuste` (auditable) en lugar de sobrescribir el historial. El stock del
 * producto se corrige por la diferencia.
 */
app.patch("/api/lotes/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  const { numero_lote, cantidad, fecha_produccion, fecha_vencimiento, observaciones } = req.body || {};
  const cambios = {};
  let ajuste = null;
  let stockAjuste = null;

  try {
    const { data: lote, error } = await supabase
      .from("lote")
      .select("*")
      .eq("id_lote", id)
      .maybeSingle();
    if (error) throw error;
    if (!lote) {
      return res.status(404).json({ mensaje: "Lote no encontrado." });
    }

    if (numero_lote !== undefined) {
      const n = String(numero_lote).trim();
      if (!n) {
        return res.status(400).json({ mensaje: "El número de lote no puede estar vacío." });
      }
      if (n.length > 50) {
        return res.status(400).json({ mensaje: "El número de lote no puede superar 50 caracteres." });
      }
      const { data: otro, error: errOtro } = await supabase
        .from("lote")
        .select("id_lote")
        .eq("numero_lote", n)
        .neq("id_lote", id)
        .maybeSingle();
      if (errOtro) throw errOtro;
      if (otro) {
        return res.status(409).json({ mensaje: `Ya existe un lote con el número "${n}".` });
      }
      cambios.numero_lote = n;
    }

    const fp = fecha_produccion !== undefined ? String(fecha_produccion) : lote.fecha_produccion;
    const fv = fecha_vencimiento !== undefined ? String(fecha_vencimiento) : lote.fecha_vencimiento;
    if (!fechaISOValida(fp) || !fechaISOValida(fv)) {
      return res.status(400).json({ mensaje: "Las fechas deben tener el formato AAAA-MM-DD." });
    }
    if (new Date(fv) <= new Date(fp)) {
      return res.status(400).json({ mensaje: "La fecha de vencimiento debe ser posterior a la de producción." });
    }
    cambios.fecha_produccion = fp;
    cambios.fecha_vencimiento = fv;

    if (observaciones !== undefined) {
      const obs = observaciones == null ? "" : String(observaciones).trim();
      if (obs.length > 500) {
        return res.status(400).json({ mensaje: "Las observaciones no pueden superar 500 caracteres." });
      }
      cambios.observaciones = obs || null;
    }

    if (cantidad !== undefined) {
      const nueva = Number(cantidad);
      if (!Number.isInteger(nueva) || nueva < 0) {
        return res.status(400).json({ mensaje: "La cantidad disponible debe ser un número entero mayor o igual a 0." });
      }
      const disponible = await disponibleLote(lote);
      if (nueva !== disponible) {
        const { data: prod, error: errProd } = await supabase
          .from("producto")
          .select("id_producto, nombre, stock")
          .eq("id_producto", lote.id_producto)
          .maybeSingle();
        if (errProd) throw errProd;
        if (!prod) throw new ErrorNegocio(404, "Producto del lote no encontrado.");

        const stockAnterior = Number(prod.stock || 0);
        const stockNuevo = stockAnterior + (nueva - disponible);
        if (stockNuevo < 0) {
          throw new ErrorNegocio(
            400,
            `El ajuste dejaría el stock de ${prod.nombre} en ${stockNuevo}. Revisa primero el inventario del producto.`
          );
        }

        const { data: mov, error: errMov } = await supabase
          .from("movimiento")
          .insert([{
            tipo: "ajuste",
            cantidad: nueva,
            motivo: `Corrección del lote ${cambios.numero_lote || lote.numero_lote}`,
            id_lote: lote.id_lote,
            id_empleado: req.session.user.id_empleado
          }])
          .select()
          .single();
        if (errMov) throw errMov;

        const { error: errStock } = await supabase
          .from("producto")
          .update({ stock: stockNuevo })
          .eq("id_producto", lote.id_producto);
        if (errStock) {
          await supabase.from("movimiento").delete().eq("id_movimiento", mov.id_movimiento);
          throw errStock;
        }

        ajuste = mov;
        stockAjuste = { id_producto: prod.id_producto, stock_anterior: stockAnterior, stock_nuevo: stockNuevo };
      }
    }

    if (!Object.keys(cambios).length && !ajuste) {
      return res.status(400).json({ mensaje: "No hay campos para actualizar." });
    }

    let actualizado = lote;
    if (Object.keys(cambios).length) {
      const { data, error: errUpd } = await supabase
        .from("lote")
        .update(cambios)
        .eq("id_lote", id)
        .select()
        .single();
      if (errUpd) {
        if (ajuste) {
          await supabase.from("movimiento").delete().eq("id_movimiento", ajuste.id_movimiento);
          if (stockAjuste) {
            await supabase.from("producto").update({ stock: stockAjuste.stock_anterior }).eq("id_producto", stockAjuste.id_producto);
          }
        }
        throw errUpd;
      }
      actualizado = data;
    }

    res.json({
      lote: actualizado,
      disponible: await disponibleLote(actualizado),
      ajuste: ajuste ? { id_movimiento: ajuste.id_movimiento, tipo: ajuste.tipo, cantidad: ajuste.cantidad } : null,
      producto: stockAjuste
    });
  } catch (err) {
    res.status(err.estado || 500).json({ mensaje: err.message });
  }
});

/**
 * Anular un lote: deja su saldo en 0 con una merma auditables y descuenta el
 * stock del producto. El lote y su historial se conservan.
 */
app.post("/api/lotes/:id/anular", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { data: lote, error } = await supabase
      .from("lote")
      .select("*")
      .eq("id_lote", id)
      .maybeSingle();
    if (error) throw error;
    if (!lote) {
      return res.status(404).json({ mensaje: "Lote no encontrado." });
    }

    const disponible = await disponibleLote(lote);
    if (disponible <= 0) {
      return res.status(400).json({ mensaje: "El lote no tiene unidades disponibles para anular." });
    }

    const { data: prod, error: errProd } = await supabase
      .from("producto")
      .select("id_producto, nombre, stock")
      .eq("id_producto", lote.id_producto)
      .maybeSingle();
    if (errProd) throw errProd;
    if (!prod) throw new ErrorNegocio(404, "Producto del lote no encontrado.");

    const stockAnterior = Number(prod.stock || 0);
    const stockNuevo = stockAnterior - disponible;
    if (stockNuevo < 0) {
      throw new ErrorNegocio(
        409,
        `El stock de ${prod.nombre} es menor que las unidades del lote (${stockAnterior} vs ${disponible}). Corrige el inventario antes de anular.`
      );
    }

    const motivo = (req.body && req.body.motivo ? String(req.body.motivo).trim() : "") ||
      `Anulación del lote ${lote.numero_lote}`;

    const { data: mov, error: errMov } = await supabase
      .from("movimiento")
      .insert([{
        tipo: "merma",
        cantidad: disponible,
        motivo: motivo.slice(0, 300),
        id_lote: lote.id_lote,
        id_empleado: req.session.user.id_empleado
      }])
      .select()
      .single();
    if (errMov) throw errMov;

    const { error: errStock } = await supabase
      .from("producto")
      .update({ stock: stockNuevo })
      .eq("id_producto", lote.id_producto);
    if (errStock) {
      await supabase.from("movimiento").delete().eq("id_movimiento", mov.id_movimiento);
      throw errStock;
    }

    res.json({
      mensaje: "Lote anulado.",
      movimiento: { id_movimiento: mov.id_movimiento, tipo: mov.tipo, cantidad: mov.cantidad },
      disponible: 0,
      producto: { id_producto: prod.id_producto, stock_anterior: stockAnterior, stock_nuevo: stockNuevo }
    });
  } catch (err) {
    res.status(err.estado || 500).json({ mensaje: err.message });
  }
});

/**
 * Eliminar un lote registrado por error.
 *
 * Solo se permite si no tiene más movimientos que la entrada de producción
 * (nunca se consumió ni ajustó). Si ya tiene historial, hay que anularlo para
 * conservar la trazabilidad.
 */
app.delete("/api/lotes/:id", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { data: lote, error } = await supabase
      .from("lote")
      .select("*")
      .eq("id_lote", id)
      .maybeSingle();
    if (error) throw error;
    if (!lote) {
      return res.status(404).json({ mensaje: "Lote no encontrado." });
    }

    const { data: movs, error: errMovs } = await supabase
      .from("movimiento")
      .select("id_movimiento, tipo, motivo, cantidad")
      .eq("id_lote", id);
    if (errMovs) throw errMovs;

    const historial = movs || [];
    const otros = historial.filter(
      m => !(m.tipo === "entrada" && /^Producción del lote/i.test(m.motivo || ""))
    );
    if (otros.length) {
      return res.status(409).json({
        mensaje: "El lote ya tiene movimientos registrados; anúlalo para conservar la trazabilidad."
      });
    }

    const disponible = calcularDisponible(lote, historial);
    const { data: prod, error: errProd } = await supabase
      .from("producto")
      .select("id_producto, nombre, stock")
      .eq("id_producto", lote.id_producto)
      .maybeSingle();
    if (errProd) throw errProd;
    if (!prod) throw new ErrorNegocio(404, "Producto del lote no encontrado.");

    const stockAnterior = Number(prod.stock || 0);
    const stockNuevo = stockAnterior - disponible;
    if (stockNuevo < 0) {
      throw new ErrorNegocio(
        409,
        `El stock de ${prod.nombre} es menor que las unidades del lote (${stockAnterior} vs ${disponible}). Corrige el inventario antes de eliminarlo.`
      );
    }

    const { error: errStock } = await supabase
      .from("producto")
      .update({ stock: stockNuevo })
      .eq("id_producto", lote.id_producto);
    if (errStock) throw errStock;

    if (historial.length) {
      const { error: errDelMov } = await supabase
        .from("movimiento")
        .delete()
        .in("id_movimiento", historial.map(m => m.id_movimiento));
      if (errDelMov) {
        await supabase.from("producto").update({ stock: stockAnterior }).eq("id_producto", lote.id_producto);
        throw errDelMov;
      }
    }

    const { error: errDel } = await supabase.from("lote").delete().eq("id_lote", id);
    if (errDel) {
      // Mejor esfuerzo: reponer el stock y la entrada de producción.
      await supabase.from("producto").update({ stock: stockAnterior }).eq("id_producto", lote.id_producto);
      if (historial.length) {
        await supabase.from("movimiento").insert(historial.map(m => ({
          tipo: m.tipo,
          cantidad: m.cantidad,
          motivo: m.motivo,
          id_lote: lote.id_lote,
          id_empleado: req.session.user.id_empleado
        })));
      }
      throw errDel;
    }

    res.json({
      mensaje: "Lote eliminado.",
      lote: { id_lote: lote.id_lote, numero_lote: lote.numero_lote },
      producto: { id_producto: prod.id_producto, stock_anterior: stockAnterior, stock_nuevo: stockNuevo }
    });
  } catch (err) {
    res.status(err.estado || 500).json({ mensaje: err.message });
  }
});

/** ==================== MOVIMIENTOS ==================== */
/** Listar movimientos con lote, producto y empleado */
app.get("/api/movimientos", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("movimiento")
      .select(`
        id_movimiento,
        tipo,
        cantidad,
        motivo,
        fecha,
        id_lote,
        id_empleado,
        lote:lote!id_lote (
          id_lote,
          numero_lote,
          id_producto,
          producto:producto!id_producto (
            id_producto,
            nombre
          )
        ),
        empleado:empleado!id_empleado (
          id_empleado,
          nombres,
          apellidos
        )
      `)
      .order("fecha", { ascending: false })
      .limit(200);
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Registrar movimiento de inventario (entrada, salida, ajuste o merma) */
app.post("/api/movimientos", requireAuth, async (req, res) => {
  const TIPOS = ["entrada", "salida", "ajuste", "merma"];
  try {
    const { id_lote, tipo, cantidad, motivo } = req.body;

    if (!id_lote) {
      return res.status(400).json({ mensaje: "Debe seleccionar un lote." });
    }
    if (!TIPOS.includes(tipo)) {
      return res.status(400).json({ mensaje: "Tipo de movimiento inválido. Use entrada, salida, ajuste o merma." });
    }
    const cant = Number(cantidad);
    if (!Number.isInteger(cant) || cant <= 0) {
      return res.status(400).json({ mensaje: "La cantidad debe ser un número entero mayor a 0." });
    }
    if (!motivo || !String(motivo).trim()) {
      return res.status(400).json({ mensaje: "El motivo del movimiento es obligatorio." });
    }

    // Lote + producto asociado
    const { data: lote, error: errLote } = await supabase
      .from("lote")
      .select(`
        id_lote,
        numero_lote,
        cantidad,
        id_producto,
        producto:producto!id_producto (
          id_producto,
          nombre,
          stock
        )
      `)
      .eq("id_lote", id_lote)
      .maybeSingle();
    if (errLote) throw errLote;
    if (!lote) {
      return res.status(404).json({ mensaje: "Lote no encontrado." });
    }
    const prod = lote.producto;
    if (!prod) {
      return res.status(404).json({ mensaje: "El lote no tiene un producto asociado." });
    }

    const stockActual = Number(prod.stock || 0);
    const dispLote = await disponibleLote(lote);

    let nuevoStock;
    let dispLoteNuevo;
    if (tipo === "entrada") {
      nuevoStock = stockActual + cant;
      dispLoteNuevo = dispLote + cant;
    } else if (tipo === "salida" || tipo === "merma") {
      if (cant > dispLote) {
        return res.status(400).json({
          mensaje: `El lote ${lote.numero_lote} solo tiene ${dispLote} unidades disponibles.`
        });
      }
      if (cant > stockActual) {
        return res.status(400).json({ mensaje: `Stock insuficiente del producto. Disponible: ${stockActual}.` });
      }
      nuevoStock = stockActual - cant;
      dispLoteNuevo = dispLote - cant;
    } else {
      // ajuste: fija el disponible del lote en `cant`
      const delta = cant - dispLote;
      nuevoStock = stockActual + delta;
      if (nuevoStock < 0) {
        return res.status(400).json({
          mensaje: `El ajuste dejaría el stock del producto en negativo. Disponible: ${stockActual}.`
        });
      }
      dispLoteNuevo = cant;
    }

    // 1) Actualizar stock. Si falla el registro, se revierte.
    const { error: errStock } = await supabase
      .from("producto")
      .update({ stock: nuevoStock })
      .eq("id_producto", prod.id_producto);
    if (errStock) throw errStock;

    // 2) Registrar el movimiento en el historial.
    const { data: mov, error: errMov } = await supabase
      .from("movimiento")
      .insert([{
        tipo,
        cantidad: cant,
        motivo: String(motivo).trim(),
        id_lote: lote.id_lote,
        id_empleado: req.session.user.id_empleado
      }])
      .select()
      .single();

    if (errMov) {
      // Compensación: devolver el stock a su valor anterior.
      await supabase.from("producto").update({ stock: stockActual }).eq("id_producto", prod.id_producto);
      throw errMov;
    }

    res.status(201).json({
      movimiento: mov,
      lote: { id_lote: lote.id_lote, numero_lote: lote.numero_lote },
      producto: { id_producto: prod.id_producto, nombre: prod.nombre },
      stock_anterior: stockActual,
      stock_nuevo: nuevoStock,
      disponible_lote_anterior: dispLote,
      disponible_lote_nuevo: dispLoteNuevo
    });
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** ==================== PEDIDOS ==================== */

/** Listar clientes */
app.get("/api/clientes", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("cliente")
      .select("id_cliente, nombre, documento, telefono, direccion")
      .order("nombre", { ascending: true });
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Registrar cliente */
app.post("/api/clientes", requireAuth, async (req, res) => {
  try {
    const { nombre, documento, telefono, direccion } = req.body;

    if (!nombre || !String(nombre).trim()) {
      return res.status(400).json({ mensaje: "El nombre o razón social es obligatorio." });
    }
    if (!documento || !String(documento).trim()) {
      return res.status(400).json({ mensaje: "El documento o NIT es obligatorio." });
    }
    if (!telefono || !String(telefono).trim()) {
      return res.status(400).json({ mensaje: "El teléfono del cliente es obligatorio." });
    }
    if (String(nombre).trim().length > 100) {
      return res.status(400).json({ mensaje: "El nombre no puede superar 100 caracteres." });
    }
    if (String(documento).trim().length > 20) {
      return res.status(400).json({ mensaje: "El documento no puede superar 20 caracteres." });
    }
    if (String(telefono).trim().length > 20) {
      return res.status(400).json({ mensaje: "El teléfono no puede superar 20 caracteres." });
    }

    const { data, error } = await supabase
      .from("cliente")
      .insert([{
        nombre: String(nombre).trim(),
        documento: String(documento).trim(),
        telefono: String(telefono).trim(),
        direccion: direccion && String(direccion).trim() ? String(direccion).trim() : null
      }])
      .select("id_cliente, nombre, documento, telefono, direccion")
      .single();

    if (error) {
      if (/duplicate|unique/i.test(error.message)) {
        return res.status(409).json({ mensaje: "Ya existe un cliente con ese documento." });
      }
      throw error;
    }
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Editar un cliente (nombre, documento, teléfono o dirección) */
app.patch("/api/clientes/:id", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { nombre, documento, telefono, direccion } = req.body;
    const cambios = {};

    if (nombre !== undefined) {
      const n = String(nombre).trim();
      if (!n) {
        return res.status(400).json({ mensaje: "El nombre o razón social no puede estar vacío." });
      }
      if (n.length > 100) {
        return res.status(400).json({ mensaje: "El nombre no puede superar 100 caracteres." });
      }
      cambios.nombre = n;
    }

    if (documento !== undefined) {
      const d = String(documento).trim();
      if (!d) {
        return res.status(400).json({ mensaje: "El documento o NIT no puede estar vacío." });
      }
      if (d.length > 20) {
        return res.status(400).json({ mensaje: "El documento no puede superar 20 caracteres." });
      }
      cambios.documento = d;
    }

    if (telefono !== undefined) {
      const t = String(telefono).trim();
      if (!t) {
        return res.status(400).json({ mensaje: "El teléfono del cliente no puede estar vacío." });
      }
      if (t.length > 20) {
        return res.status(400).json({ mensaje: "El teléfono no puede superar 20 caracteres." });
      }
      cambios.telefono = t;
    }

    if (direccion !== undefined) {
      cambios.direccion = String(direccion == null ? "" : direccion).trim() || null;
    }

    if (!Object.keys(cambios).length) {
      return res.status(400).json({ mensaje: "No hay campos para actualizar." });
    }

    const { data, error } = await supabase
      .from("cliente")
      .update(cambios)
      .eq("id_cliente", id)
      .select("id_cliente, nombre, documento, telefono, direccion");

    if (error) {
      if (/duplicate|unique/i.test(error.message)) {
        return res.status(409).json({ mensaje: "Ya existe un cliente con ese documento." });
      }
      throw error;
    }
    if (!data || !data.length) {
      return res.status(404).json({ mensaje: "Cliente no encontrado." });
    }
    res.json(data[0]);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Eliminar un cliente sin pedidos asociados */
app.delete("/api/clientes/:id", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { data: cliente, error } = await supabase
      .from("cliente")
      .select("id_cliente, nombre")
      .eq("id_cliente", id)
      .maybeSingle();
    if (error) throw error;
    if (!cliente) {
      return res.status(404).json({ mensaje: "Cliente no encontrado." });
    }

    const { count, error: errPed } = await supabase
      .from("pedido")
      .select("id_pedido", { count: "exact", head: true })
      .eq("id_cliente", id);
    if (errPed) throw errPed;
    if (count > 0) {
      return res.status(409).json({
        mensaje: `El cliente tiene ${count} pedido(s) registrado(s); no se puede eliminar.`
      });
    }

    const { error: errDel } = await supabase.from("cliente").delete().eq("id_cliente", id);
    if (errDel) throw errDel;

    res.json({ mensaje: "Cliente eliminado.", cliente });
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/**
 * Copia filas quitando su clave primaria, para reinsertarlas y que la base
 * asigne un id nuevo al compensar una operación.
 */
function sinClave(rows, campo) {
  return (rows || []).map(fila => {
    const copia = { ...fila };
    delete copia[campo];
    return copia;
  });
}

/**
 * Valida y normaliza el cuerpo de un pedido (alta o edición).
 * Devuelve `{ error: { estado, mensaje } }` o `{ clienteId, fecha_entrega, lineas }`.
 */
function validarPedido(body) {
  const { id_cliente, fecha_entrega, items } = body || {};

  if (!id_cliente || !Number.isInteger(Number(id_cliente)) || Number(id_cliente) <= 0) {
    return { error: { estado: 400, mensaje: "Debe seleccionar un cliente válido." } };
  }
  if (!fecha_entrega || !/^\d{4}-\d{2}-\d{2}$/.test(String(fecha_entrega))) {
    return { error: { estado: 400, mensaje: "La fecha de entrega no es válida." } };
  }
  if (fecha_entrega < hoyISO()) {
    return { error: { estado: 400, mensaje: "La fecha de entrega no puede ser anterior a hoy." } };
  }
  if (!Array.isArray(items) || items.length === 0) {
    return { error: { estado: 400, mensaje: "Agregue al menos un producto al pedido." } };
  }

  const vistos = new Set();
  const lineas = [];
  for (const item of items) {
    const idProducto = Number(item.id_producto);
    const cant = Number(item.cantidad);
    if (!Number.isInteger(idProducto) || idProducto <= 0) {
      return { error: { estado: 400, mensaje: "Cada línea debe tener un producto válido." } };
    }
    if (vistos.has(idProducto)) {
      return { error: { estado: 400, mensaje: "Un producto no puede repetirse en el mismo pedido." } };
    }
    vistos.add(idProducto);
    if (!Number.isInteger(cant) || cant <= 0) {
      return { error: { estado: 400, mensaje: "Cada cantidad debe ser un entero mayor a 0." } };
    }
    const precio = item.precio_unitario != null ? Number(item.precio_unitario) : null;
    if (precio != null && (!Number.isFinite(precio) || precio < 0)) {
      return { error: { estado: 400, mensaje: "El precio unitario debe ser un número mayor o igual a 0." } };
    }
    lineas.push({ id_producto: idProducto, cantidad: cant, precio_unitario: precio });
  }

  return { clienteId: Number(id_cliente), fecha_entrega: String(fecha_entrega), lineas };
}

/**
 * Resuelve producto, precio y asignación FIFO por lote para cada línea.
 * Debe llamarse cuando la disponibilidad de los lotes ya está actualizada.
 */
async function planificarPedido(lineas) {
  const dispMap = await disponibilidadVendible();
  const planes = [];

  for (const linea of lineas) {
    const { data: prod, error: errProd } = await supabase
      .from("producto")
      .select("id_producto, nombre, precio, stock")
      .eq("id_producto", linea.id_producto)
      .maybeSingle();
    if (errProd) throw errProd;
    if (!prod) {
      return { error: { estado: 404, mensaje: `Producto ${linea.id_producto} no encontrado.` } };
    }

    const info = dispMap.get(prod.id_producto) || { disponible: 0, lotes: [] };
    if (info.disponible < linea.cantidad) {
      return {
        error: {
          estado: 400,
          mensaje: `No hay existencias suficientes de ${prod.nombre}. Disponible: ${info.disponible} und.`
        }
      };
    }
    if (Number(prod.stock || 0) < linea.cantidad) {
      return {
        error: {
          estado: 400,
          mensaje: `Stock insuficiente de ${prod.nombre}. Disponible: ${Number(prod.stock || 0)} und.`
        }
      };
    }

    const precio = linea.precio_unitario != null
      ? linea.precio_unitario
      : Number(prod.precio || 0);

    let restante = linea.cantidad;
    const asignaciones = [];
    for (const lote of info.lotes) {
      if (restante <= 0) break;
      const tomar = Math.min(restante, lote.disponible);
      if (tomar > 0) {
        asignaciones.push({
          id_lote: lote.id_lote,
          numero_lote: lote.numero_lote,
          cantidad: tomar
        });
        restante -= tomar;
      }
    }
    if (restante > 0) {
      return { error: { estado: 400, mensaje: `No se pudo asignar inventario de ${prod.nombre}.` } };
    }

    planes.push({
      producto: prod,
      cantidad: linea.cantidad,
      precio_unitario: Math.round(precio * 100) / 100,
      asignaciones
    });
  }

  return { planes };
}

/** Listar pedidos con cliente, empleado, detalle y factura */
app.get("/api/pedidos", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("pedido")
      .select(`
        id_pedido,
        fecha_pedido,
        fecha_entrega,
        estado,
        id_cliente,
        id_empleado,
        cliente:cliente!id_cliente (
          id_cliente,
          nombre,
          documento,
          telefono,
          direccion
        ),
        empleado:empleado!id_empleado (
          id_empleado,
          nombres,
          apellidos
        ),
        detalle_pedido (
          id_detalle,
          cantidad,
          precio_unitario,
          id_producto,
          producto:producto!id_producto (
            id_producto,
            nombre
          )
        ),
        factura (
          id_factura,
          fecha,
          total
        )
      `)
      .order("fecha_pedido", { ascending: false })
      .limit(200);
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/**
 * Registrar pedido.
 *
 * Reglas de negocio:
 * - El pedido nace en estado "pendiente".
 * - Descuenta inventario de inmediato, asignando primero los lotes que
 *   vencen antes (FIFO por fecha_vencimiento) y solo lotes vigentes.
 * - Cada asignación crea un movimiento de "salida" en el lote.
 * - Genera la factura con el total (cantidad × precio_unitario).
 * - Si algo falla, se compensa: se revierten stock, movimientos, detalle,
 *   factura y pedido.
 */
app.post("/api/pedidos", requireAuth, async (req, res) => {
  const movimientosCreados = [];
  const stocksOriginales = new Map();
  let pedidoId = null;

  try {
    const validacion = validarPedido(req.body);
    if (validacion.error) {
      return res.status(validacion.error.estado).json({ mensaje: validacion.error.mensaje });
    }
    const { clienteId: id_cliente, fecha_entrega, lineas } = validacion;

    // Cliente
    const { data: cliente, error: errCli } = await supabase
      .from("cliente")
      .select("id_cliente, nombre, documento, telefono, direccion")
      .eq("id_cliente", Number(id_cliente))
      .maybeSingle();
    if (errCli) throw errCli;
    if (!cliente) {
      return res.status(404).json({ mensaje: "Cliente no encontrado." });
    }

    // Disponibilidad por producto (solo lotes vigentes), precio y FIFO.
    const plan = await planificarPedido(lineas);
    if (plan.error) {
      return res.status(plan.error.estado).json({ mensaje: plan.error.mensaje });
    }
    const planes = plan.planes;

    // 1) Crear el pedido.
    const { data: pedido, error: errPed } = await supabase
      .from("pedido")
      .insert([{
        fecha_entrega,
        estado: "pendiente",
        id_cliente: Number(id_cliente),
        id_empleado: req.session.user.id_empleado
      }])
      .select()
      .single();
    if (errPed) throw errPed;
    pedidoId = pedido.id_pedido;

    // 2) Guardar el detalle.
    const { data: detalles, error: errDet } = await supabase
      .from("detalle_pedido")
      .insert(planes.map(p => ({
        cantidad: p.cantidad,
        precio_unitario: p.precio_unitario,
        id_pedido: pedido.id_pedido,
        id_producto: p.producto.id_producto
      })))
      .select();
    if (errDet) throw errDet;

    // 3) Registrar salidas por lote (FIFO).
    for (const plan of planes) {
      for (const asig of plan.asignaciones) {
        const { data: mov, error: errMov } = await supabase
          .from("movimiento")
          .insert([{
            tipo: "salida",
            cantidad: asig.cantidad,
            motivo: `Pedido #${pedido.id_pedido} · ${cliente.nombre}`,
            id_lote: asig.id_lote,
            id_empleado: req.session.user.id_empleado
          }])
          .select("id_movimiento")
          .single();
        if (errMov) throw errMov;
        movimientosCreados.push(mov.id_movimiento);
      }
    }

    // 4) Descontar stock del producto.
    for (const plan of planes) {
      stocksOriginales.set(plan.producto.id_producto, Number(plan.producto.stock || 0));
    }
    for (const plan of planes) {
      const { error: errStock } = await supabase
        .from("producto")
        .update({ stock: stocksOriginales.get(plan.producto.id_producto) - plan.cantidad })
        .eq("id_producto", plan.producto.id_producto);
      if (errStock) throw errStock;
    }

    // 5) Generar la factura.
    const total = Math.round(
      planes.reduce((s, p) => s + p.cantidad * p.precio_unitario, 0) * 100
    ) / 100;

    const { data: factura, error: errFac } = await supabase
      .from("factura")
      .insert([{ total, id_pedido: pedido.id_pedido }])
      .select()
      .single();
    if (errFac) throw errFac;

    res.status(201).json({
      pedido: { ...pedido, cliente, detalles, factura },
      resumen: {
        unidades: planes.reduce((s, p) => s + p.cantidad, 0),
        total,
        asignaciones: planes.map(p => ({
          producto: p.producto.nombre,
          lotes: p.asignaciones
        }))
      }
    });
  } catch (err) {
    // Compensación: dejar la base como estaba antes del intento.
    try {
      if (pedidoId) {
        await supabase.from("factura").delete().eq("id_pedido", pedidoId);
        await supabase.from("detalle_pedido").delete().eq("id_pedido", pedidoId);
      }
      if (movimientosCreados.length) {
        await supabase.from("movimiento").delete().in("id_movimiento", movimientosCreados);
      }
      for (const [idProd, stock] of stocksOriginales) {
        await supabase.from("producto").update({ stock }).eq("id_producto", idProd);
      }
      if (pedidoId) {
        await supabase.from("pedido").delete().eq("id_pedido", pedidoId);
      }
    } catch (e) {
      // Compensación de mejor esfuerzo.
    }
    res.status(500).json({ mensaje: err.message });
  }
});

/**
 * Editar un pedido pendiente.
 *
 * La edición se trata como una nueva versión del pedido:
 * 1. Repone el inventario de la versión anterior con movimientos de entrada.
 * 2. Marca sus salidas como "(anulado)" para que no se vuelvan a contar.
 * 3. Descuenta la nueva versión con FIFO y actualiza detalle, factura y stock.
 *
 * Una operación fallida se compensa y deja el pedido como estaba.
 */
app.patch("/api/pedidos/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  const movimientosCreados = [];
  const stocksBase = new Map();
  const salidasAnuladas = [];
  let detalleAnterior = [];
  let facturaAnterior = null;
  let pedidoAnterior = null;
  let mutado = false;

  try {
    const validacion = validarPedido(req.body);
    if (validacion.error) {
      throw new ErrorNegocio(validacion.error.estado, validacion.error.mensaje);
    }
    const { clienteId, fecha_entrega, lineas } = validacion;

    const { data: pedido, error: errPed } = await supabase
      .from("pedido")
      .select("id_pedido, estado, id_cliente, fecha_entrega")
      .eq("id_pedido", id)
      .maybeSingle();
    if (errPed) throw errPed;
    if (!pedido) throw new ErrorNegocio(404, "Pedido no encontrado.");
    if (pedido.estado !== "pendiente") {
      throw new ErrorNegocio(409, `Solo se pueden editar pedidos pendientes. Este pedido está ${pedido.estado}.`);
    }
    pedidoAnterior = pedido;

    const { data: cliente, error: errCli } = await supabase
      .from("cliente")
      .select("id_cliente, nombre, documento, telefono, direccion")
      .eq("id_cliente", clienteId)
      .maybeSingle();
    if (errCli) throw errCli;
    if (!cliente) throw new ErrorNegocio(404, "Cliente no encontrado.");

    // Guardar la versión anterior para poder compensar.
    const { data: det, error: errDet } = await supabase
      .from("detalle_pedido")
      .select("*")
      .eq("id_pedido", id);
    if (errDet) throw errDet;
    detalleAnterior = det || [];

    const { data: fac, error: errFac } = await supabase
      .from("factura")
      .select("*")
      .eq("id_pedido", id)
      .maybeSingle();
    if (errFac) throw errFac;
    facturaAnterior = fac || null;

    // Reponer el inventario de la versión anterior.
    const prefijo = `Pedido #${pedido.id_pedido} · `;
    const { data: salidas, error: errSal } = await supabase
      .from("movimiento")
      .select("id_movimiento, cantidad, id_lote, motivo, lote:lote!id_lote (id_producto)")
      .eq("tipo", "salida")
      .like("motivo", prefijo + "%");
    if (errSal) throw errSal;
    if (!salidas || !salidas.length) {
      throw new ErrorNegocio(409, "No se encontraron movimientos de inventario para este pedido; no se puede editar.");
    }

    const porProducto = new Map();
    for (const s of salidas) {
      const idProd = s.lote && s.lote.id_producto;
      const cant = Number(s.cantidad || 0);
      if (!idProd || cant <= 0) continue;
      porProducto.set(idProd, (porProducto.get(idProd) || 0) + cant);
    }
    if (!porProducto.size) {
      throw new ErrorNegocio(409, "No se pudieron reconstruir las unidades del pedido.");
    }

    for (const idProd of porProducto.keys()) {
      const { data: prod, error } = await supabase
        .from("producto")
        .select("stock")
        .eq("id_producto", idProd)
        .single();
      if (error) throw error;
      stocksBase.set(idProd, Number(prod.stock || 0));
    }
    mutado = true;
    for (const [idProd, cant] of porProducto) {
      const { error } = await supabase
        .from("producto")
        .update({ stock: stocksBase.get(idProd) + cant })
        .eq("id_producto", idProd);
      if (error) throw error;
    }

    const { data: creadas, error: errEnt } = await supabase
      .from("movimiento")
      .insert(salidas.map(s => ({
        tipo: "entrada",
        cantidad: Number(s.cantidad),
        motivo: `Edición del pedido #${pedido.id_pedido}`,
        id_lote: s.id_lote,
        id_empleado: req.session.user.id_empleado
      })))
      .select("id_movimiento");
    if (errEnt) throw errEnt;
    (creadas || []).forEach(m => movimientosCreados.push(m.id_movimiento));

    for (const s of salidas) {
      const nuevoMotivo = String(s.motivo || "").replace(
        prefijo,
        `Pedido #${pedido.id_pedido} (anulado) · `
      );
      const { error } = await supabase
        .from("movimiento")
        .update({ motivo: nuevoMotivo })
        .eq("id_movimiento", s.id_movimiento);
      if (error) throw error;
      salidasAnuladas.push({ id_movimiento: s.id_movimiento, motivo: s.motivo });
    }

    // Planificar la nueva versión con la disponibilidad ya repuesta.
    const plan = await planificarPedido(lineas);
    if (plan.error) {
      throw new ErrorNegocio(plan.error.estado, plan.error.mensaje);
    }
    const planes = plan.planes;

    // Reemplazar el detalle y los datos del pedido.
    const { error: errDelDet } = await supabase
      .from("detalle_pedido")
      .delete()
      .eq("id_pedido", id);
    if (errDelDet) throw errDelDet;

    const { data: detalles, error: errDetNuevo } = await supabase
      .from("detalle_pedido")
      .insert(planes.map(p => ({
        cantidad: p.cantidad,
        precio_unitario: p.precio_unitario,
        id_pedido: pedido.id_pedido,
        id_producto: p.producto.id_producto
      })))
      .select();
    if (errDetNuevo) throw errDetNuevo;

    const { error: errUpdPed } = await supabase
      .from("pedido")
      .update({ fecha_entrega, id_cliente: clienteId })
      .eq("id_pedido", id);
    if (errUpdPed) throw errUpdPed;

    for (const p of planes) {
      for (const asig of p.asignaciones) {
        const { data: mov, error } = await supabase
          .from("movimiento")
          .insert([{
            tipo: "salida",
            cantidad: asig.cantidad,
            motivo: `Pedido #${pedido.id_pedido} · ${cliente.nombre}`,
            id_lote: asig.id_lote,
            id_empleado: req.session.user.id_empleado
          }])
          .select("id_movimiento")
          .single();
        if (error) throw error;
        movimientosCreados.push(mov.id_movimiento);
      }
    }

    for (const p of planes) {
      const idProd = p.producto.id_producto;
      if (!stocksBase.has(idProd)) {
        stocksBase.set(idProd, Number(p.producto.stock || 0));
      }
      const { error } = await supabase
        .from("producto")
        .update({ stock: Number(p.producto.stock || 0) - p.cantidad })
        .eq("id_producto", idProd);
      if (error) throw error;
    }

    const total = Math.round(
      planes.reduce((s, p) => s + p.cantidad * p.precio_unitario, 0) * 100
    ) / 100;

    if (facturaAnterior) {
      const { error } = await supabase
        .from("factura")
        .update({ total })
        .eq("id_factura", facturaAnterior.id_factura);
      if (error) throw error;
    } else {
      const { error } = await supabase
        .from("factura")
        .insert([{ total, id_pedido: pedido.id_pedido }]);
      if (error) throw error;
    }

    res.json({
      pedido: {
        ...pedido,
        id_cliente: clienteId,
        fecha_entrega,
        cliente,
        detalles,
        factura: facturaAnterior
          ? { ...facturaAnterior, total }
          : { id_pedido: pedido.id_pedido, total }
      },
      resumen: {
        unidades: planes.reduce((s, p) => s + p.cantidad, 0),
        total,
        asignaciones: planes.map(p => ({
          producto: p.producto.nombre,
          lotes: p.asignaciones
        }))
      }
    });
  } catch (err) {
    // Compensación de mejor esfuerzo: dejar el pedido como estaba.
    try {
      if (movimientosCreados.length) {
        await supabase.from("movimiento").delete().in("id_movimiento", movimientosCreados);
      }
      for (const s of salidasAnuladas) {
        await supabase
          .from("movimiento")
          .update({ motivo: s.motivo })
          .eq("id_movimiento", s.id_movimiento);
      }
      if (mutado && pedidoAnterior) {
        await supabase.from("detalle_pedido").delete().eq("id_pedido", id);
        if (detalleAnterior.length) {
          await supabase
            .from("detalle_pedido")
            .insert(sinClave(detalleAnterior, "id_detalle"));
        }
        await supabase
          .from("pedido")
          .update({
            id_cliente: pedidoAnterior.id_cliente,
            fecha_entrega: pedidoAnterior.fecha_entrega,
            estado: pedidoAnterior.estado
          })
          .eq("id_pedido", id);
        if (facturaAnterior) {
          await supabase
            .from("factura")
            .update({ total: facturaAnterior.total, fecha: facturaAnterior.fecha })
            .eq("id_factura", facturaAnterior.id_factura);
        } else {
          await supabase.from("factura").delete().eq("id_pedido", id);
        }
      }
      for (const [idProd, stock] of stocksBase) {
        await supabase.from("producto").update({ stock }).eq("id_producto", idProd);
      }
    } catch (e) {
      // Compensación de mejor esfuerzo.
    }
    res.status(err.estado || 500).json({ mensaje: err.message });
  }
});

/**
 * Eliminar un pedido pendiente.
 * Repone el inventario en sus lotes con movimientos de entrada y borra
 * factura, detalle y pedido. Los pedidos entregados o cancelados se conservan
 * como historial.
 */
app.delete("/api/pedidos/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  const entradasCreadas = [];
  const stocksOriginales = new Map();
  let detalleAnterior = [];
  let facturaAnterior = null;
  let mutado = false;

  try {
    const { data: pedido, error: errPed } = await supabase
      .from("pedido")
      .select("id_pedido, estado, id_cliente, fecha_entrega")
      .eq("id_pedido", id)
      .maybeSingle();
    if (errPed) throw errPed;
    if (!pedido) throw new ErrorNegocio(404, "Pedido no encontrado.");
    if (pedido.estado !== "pendiente") {
      throw new ErrorNegocio(409, `Solo se pueden eliminar pedidos pendientes. Este pedido está ${pedido.estado}.`);
    }

    const { data: det, error: errDet } = await supabase
      .from("detalle_pedido")
      .select("*")
      .eq("id_pedido", id);
    if (errDet) throw errDet;
    detalleAnterior = det || [];

    const { data: fac, error: errFacAnt } = await supabase
      .from("factura")
      .select("*")
      .eq("id_pedido", id)
      .maybeSingle();
    if (errFacAnt) throw errFacAnt;
    facturaAnterior = fac || null;

    const prefijo = `Pedido #${pedido.id_pedido} · `;
    const { data: salidas, error: errSal } = await supabase
      .from("movimiento")
      .select("id_movimiento, cantidad, id_lote, lote:lote!id_lote (id_producto)")
      .eq("tipo", "salida")
      .like("motivo", prefijo + "%");
    if (errSal) throw errSal;
    if (!salidas || !salidas.length) {
      throw new ErrorNegocio(409, "No se encontraron movimientos de inventario para este pedido; no se puede eliminar.");
    }

    const porProducto = new Map();
    for (const s of salidas) {
      const idProd = s.lote && s.lote.id_producto;
      const cant = Number(s.cantidad || 0);
      if (!idProd || cant <= 0) continue;
      porProducto.set(idProd, (porProducto.get(idProd) || 0) + cant);
    }
    if (!porProducto.size) {
      throw new ErrorNegocio(409, "No se pudieron reconstruir las unidades del pedido.");
    }

    for (const idProd of porProducto.keys()) {
      const { data: prod, error } = await supabase
        .from("producto")
        .select("stock")
        .eq("id_producto", idProd)
        .single();
      if (error) throw error;
      stocksOriginales.set(idProd, Number(prod.stock || 0));
    }
    mutado = true;

    const { data: creadas, error: errEnt } = await supabase
      .from("movimiento")
      .insert(salidas.map(s => ({
        tipo: "entrada",
        cantidad: Number(s.cantidad),
        motivo: `Eliminación del pedido #${pedido.id_pedido}`,
        id_lote: s.id_lote,
        id_empleado: req.session.user.id_empleado
      })))
      .select("id_movimiento");
    if (errEnt) throw errEnt;
    (creadas || []).forEach(m => entradasCreadas.push(m.id_movimiento));

    for (const [idProd, cant] of porProducto) {
      const { error } = await supabase
        .from("producto")
        .update({ stock: stocksOriginales.get(idProd) + cant })
        .eq("id_producto", idProd);
      if (error) throw error;
    }

    const { error: errDelFac } = await supabase.from("factura").delete().eq("id_pedido", id);
    if (errDelFac) throw errDelFac;
    const { error: errDelDet } = await supabase.from("detalle_pedido").delete().eq("id_pedido", id);
    if (errDelDet) throw errDelDet;
    const { error: errDel } = await supabase.from("pedido").delete().eq("id_pedido", id);
    if (errDel) throw errDel;

    res.json({ mensaje: "Pedido eliminado.", pedido: { id_pedido: pedido.id_pedido } });
  } catch (err) {
    // Compensación de mejor esfuerzo si no se pudo completar la eliminación.
    try {
      if (entradasCreadas.length) {
        await supabase.from("movimiento").delete().in("id_movimiento", entradasCreadas);
      }
      for (const [idProd, stock] of stocksOriginales) {
        await supabase.from("producto").update({ stock }).eq("id_producto", idProd);
      }
      if (mutado) {
        await supabase.from("detalle_pedido").delete().eq("id_pedido", id);
        if (detalleAnterior.length) {
          await supabase
            .from("detalle_pedido")
            .insert(sinClave(detalleAnterior, "id_detalle"));
        }
        await supabase.from("factura").delete().eq("id_pedido", id);
        if (facturaAnterior) {
          await supabase.from("factura").insert(sinClave([facturaAnterior], "id_factura")[0]);
        }
      }
    } catch (e) {
      // Compensación de mejor esfuerzo.
    }
    res.status(err.estado || 500).json({ mensaje: err.message });
  }
});

/**
 * Cambiar el estado de un pedido.
 * Flujo: pendiente → alistamiento → salida → entregado
 * cancelado: disponible desde pendiente, alistamiento o salida (repone inventario).
 */
app.patch("/api/pedidos/:id/estado", requireAuth, async (req, res) => {
  // Estados y transiciones permitidas
  const TRANSICIONES = {
    pendiente: ["alistamiento", "cancelado"],
    alistamiento: ["salida", "cancelado"],
    salida: ["entregado", "cancelado"],
    entregado: [],          // estado final
    cancelado: []           // estado final
  };

  const { id } = req.params;
  const { estado } = req.body;

  if (!estado) {
    return res.status(400).json({ mensaje: "Indique el nuevo estado." });
  }

  const entradasCreadas = [];
  const stocksOriginales = new Map();

  try {
    const { data: pedido, error: errPed } = await supabase
      .from("pedido")
      .select("id_pedido, estado, id_cliente, cliente:cliente!id_cliente (nombre)")
      .eq("id_pedido", id)
      .maybeSingle();
    if (errPed) throw errPed;
    if (!pedido) {
      return res.status(404).json({ mensaje: "Pedido no encontrado." });
    }

    const actual = pedido.estado;
    if (!TRANSICIONES[actual]?.includes(estado)) {
      return res.status(409).json({
        mensaje: `No se puede cambiar de "${actual}" a "${estado}". Transiciones válidas: ${TRANSICIONES[actual]?.join(", ") || "ninguna"}`
      });
    }

    // Si se cancela, reponer inventario (desde cualquier estado no final)
    if (estado === "cancelado") {
      const prefijo = `Pedido #${pedido.id_pedido} · `;
      const { data: salidas, error: errSal } = await supabase
        .from("movimiento")
        .select("id_movimiento, cantidad, id_lote, lote:lote!id_lote (id_producto)")
        .eq("tipo", "salida")
        .like("motivo", prefijo + "%");
      if (errSal) throw errSal;
      if (!salidas || !salidas.length) {
        return res.status(409).json({
          mensaje: "No se encontraron movimientos de inventario para este pedido; no se puede cancelar."
        });
      }

      const porProducto = new Map();
      const entradas = [];
      for (const s of salidas) {
        const idProd = s.lote && s.lote.id_producto;
        const cant = Number(s.cantidad || 0);
        if (!idProd || cant <= 0) continue;
        porProducto.set(idProd, (porProducto.get(idProd) || 0) + cant);
        entradas.push({
          tipo: "entrada",
          cantidad: cant,
          motivo: `Cancelación del pedido #${pedido.id_pedido}`,
          id_lote: s.id_lote,
          id_empleado: req.session.user.id_empleado
        });
      }
      if (!entradas.length) {
        return res.status(409).json({ mensaje: "No se pudieron reconstruir las unidades del pedido." });
      }

      for (const idProd of porProducto.keys()) {
        const { data: prod, error: errProd } = await supabase
          .from("producto")
          .select("stock")
          .eq("id_producto", idProd)
          .single();
        if (errProd) throw errProd;
        stocksOriginales.set(idProd, Number(prod.stock || 0));
      }

      const { data: creadas, error: errEnt } = await supabase
        .from("movimiento")
        .insert(entradas)
        .select("id_movimiento");
      if (errEnt) throw errEnt;
      (creadas || []).forEach(m => entradasCreadas.push(m.id_movimiento));

      for (const [idProd, cant] of porProducto) {
        const { error: errStock } = await supabase
          .from("producto")
          .update({ stock: stocksOriginales.get(idProd) + cant })
          .eq("id_producto", idProd);
        if (errStock) throw errStock;
      }
    }

    const { data: actualizado, error: errUpd } = await supabase
      .from("pedido")
      .update({ estado })
      .eq("id_pedido", id)
      .select()
      .single();
    if (errUpd) throw errUpd;

    res.json({ pedido: actualizado });
  } catch (err) {
    // Compensación de mejor esfuerzo si falló la cancelación.
    try {
      if (entradasCreadas.length) {
        await supabase.from("movimiento").delete().in("id_movimiento", entradasCreadas);
      }
      for (const [idProd, stock] of stocksOriginales) {
        await supabase.from("producto").update({ stock }).eq("id_producto", idProd);
      }
    } catch (e) {
      // Compensación de mejor esfuerzo.
    }
    res.status(500).json({ mensaje: err.message });
  }
});

/** ==================== REPORTES Y EXPORTACIÓN ==================== */

/** Campos de pedido usados por los reportes (cliente, líneas y factura). */
const PEDIDO_REPORTE_SELECT = `
  id_pedido,
  fecha_pedido,
  fecha_entrega,
  estado,
  id_cliente,
  cliente:cliente!id_cliente (
    id_cliente,
    nombre,
    documento
  ),
  detalle_pedido (
    cantidad,
    precio_unitario,
    id_producto,
    producto:producto!id_producto (
      id_producto,
      nombre
    )
  ),
  factura (
    total
  )
`;

/** Toma el primer elemento cuando Supabase devuelve una relación como arreglo. */
function uno(valor) {
  return Array.isArray(valor) ? valor[0] : valor;
}

/**
 * Agrega los pedidos de un período en resumen, por día, por producto y por
 * cliente. Los pedidos cancelados se cuentan aparte y no suman a las ventas
 * (su inventario fue repuesto).
 */
function agregarReportes(pedidos) {
  const resumen = {
    pedidos: 0,
    vendidos: 0,
    pendientes: 0,
    entregados: 0,
    cancelados: 0,
    unidades: 0,
    total: 0,
    ticketPromedio: 0
  };
  const dias = new Map();
  const productos = new Map();
  const clientes = new Map();

  for (const p of pedidos || []) {
    resumen.pedidos += 1;
    if (p.estado === "cancelado") {
      resumen.cancelados += 1;
      continue;
    }
    if (p.estado === "entregado") resumen.entregados += 1;
    else if (p.estado === "pendiente") resumen.pendientes += 1;
    resumen.vendidos += 1;

    const lineas = Array.isArray(p.detalle_pedido) ? p.detalle_pedido : [];
    const factura = uno(p.factura);
    const totalPedido = factura && factura.total != null
      ? Number(factura.total)
      : lineas.reduce((s, l) => s + Number(l.cantidad || 0) * Number(l.precio_unitario || 0), 0);
    const unidadesPedido = lineas.reduce((s, l) => s + Number(l.cantidad || 0), 0);

    resumen.unidades += unidadesPedido;
    resumen.total += totalPedido;

    const dia = fechaLocalDe(p.fecha_pedido);
    const d = dias.get(dia) || { fecha: dia, pedidos: 0, unidades: 0, total: 0 };
    d.pedidos += 1;
    d.unidades += unidadesPedido;
    d.total += totalPedido;
    dias.set(dia, d);

    const cliente = uno(p.cliente);
    if (cliente) {
      const c = clientes.get(cliente.id_cliente) || {
        id_cliente: cliente.id_cliente,
        nombre: cliente.nombre,
        documento: cliente.documento,
        pedidos: 0,
        unidades: 0,
        total: 0
      };
      c.pedidos += 1;
      c.unidades += unidadesPedido;
      c.total += totalPedido;
      clientes.set(cliente.id_cliente, c);
    }

    for (const linea of lineas) {
      const prod = uno(linea.producto);
      const clave = prod ? prod.id_producto : linea.id_producto;
      const reg = productos.get(clave) || {
        id_producto: clave,
        nombre: prod ? prod.nombre : "Producto " + linea.id_producto,
        pedidos: 0,
        unidades: 0,
        total: 0,
        _pedidos: new Set()
      };
      reg.unidades += Number(linea.cantidad || 0);
      reg.total += Number(linea.cantidad || 0) * Number(linea.precio_unitario || 0);
      reg._pedidos.add(p.id_pedido);
      productos.set(clave, reg);
    }
  }

  resumen.total = redondear(resumen.total);
  resumen.ticketPromedio = resumen.vendidos ? redondear(resumen.total / resumen.vendidos) : 0;

  const listaProductos = Array.from(productos.values()).map(r => {
    const { _pedidos, ...resto } = r;
    return { ...resto, pedidos: _pedidos.size, total: redondear(resto.total) };
  });

  return {
    resumen,
    porDia: Array.from(dias.values())
      .map(d => ({ ...d, total: redondear(d.total) }))
      .sort((a, b) => (a.fecha < b.fecha ? 1 : -1)),
    porProducto: listaProductos.sort((a, b) => b.unidades - a.unidades),
    porCliente: Array.from(clientes.values())
      .map(c => ({ ...c, total: redondear(c.total) }))
      .sort((a, b) => b.total - a.total)
  };
}

/** Reporte de ventas por período, producto y cliente. */
app.get("/api/reportes", requireAuth, async (req, res) => {
  try {
    const rango = rangoReporte(req.query);
    if (rango.error) {
      return res.status(rango.error.estado).json({ mensaje: rango.error.mensaje });
    }

    const { data, error } = await supabase
      .from("pedido")
      .select(PEDIDO_REPORTE_SELECT)
      .gte("fecha_pedido", rango.inicio)
      .lt("fecha_pedido", rango.fin)
      .order("fecha_pedido", { ascending: false });
    if (error) throw error;

    res.json({
      rango: { desde: rango.desde, hasta: rango.hasta },
      ...agregarReportes(data)
    });
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** CSV de inventario: producto, stock, precio y unidades en lotes vigentes. */
app.get("/api/exportar/inventario.csv", requireAuth, async (req, res) => {
  try {
    const hoy = hoyISO();

    const { data: productos, error } = await supabase
      .from("producto")
      .select("id_producto, nombre, descripcion, precio, stock")
      .order("nombre", { ascending: true });
    if (error) throw error;

    const { data: lotes, error: errLotes } = await supabase
      .from("lote")
      .select("id_lote, id_producto, cantidad, fecha_vencimiento")
      .gte("fecha_vencimiento", hoy);
    if (errLotes) throw errLotes;

    const { data: movs, error: errMov } = await supabase
      .from("movimiento")
      .select("id_lote, tipo, cantidad, motivo")
      .order("id_movimiento", { ascending: true });
    if (errMov) throw errMov;

    const porProducto = new Map();
    for (const lote of lotes || []) {
      const disp = calcularDisponible(lote, movs || []);
      if (disp <= 0) continue;
      const reg = porProducto.get(lote.id_producto) || { lotes: 0, unidades: 0 };
      reg.lotes += 1;
      reg.unidades += disp;
      porProducto.set(lote.id_producto, reg);
    }

    const filas = (productos || []).map(p => {
      const r = porProducto.get(p.id_producto) || { lotes: 0, unidades: 0 };
      return {
        id_producto: p.id_producto,
        nombre: p.nombre,
        descripcion: p.descripcion || "",
        precio: Number(p.precio || 0),
        stock: Number(p.stock || 0),
        lotes_vigentes: r.lotes,
        unidades_en_lotes: r.unidades
      };
    });

    const csv = generarCSV([
      { titulo: "ID", campo: "id_producto" },
      { titulo: "Producto", campo: "nombre" },
      { titulo: "Descripción", campo: "descripcion" },
      { titulo: "Precio unitario", campo: "precio" },
      { titulo: "Stock", campo: "stock" },
      { titulo: "Lotes vigentes", campo: "lotes_vigentes" },
      { titulo: "Unidades en lotes", campo: "unidades_en_lotes" }
    ], filas);

    enviarCSV(res, `inventario-${hoy}.csv`, csv);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** CSV de pedidos del período con cliente, estado, unidades y total. */
app.get("/api/exportar/pedidos.csv", requireAuth, async (req, res) => {
  try {
    const rango = rangoReporte(req.query);
    if (rango.error) {
      return res.status(rango.error.estado).json({ mensaje: rango.error.mensaje });
    }

    const { data, error } = await supabase
      .from("pedido")
      .select(`
        id_pedido,
        fecha_pedido,
        fecha_entrega,
        estado,
        cliente:cliente!id_cliente (nombre, documento),
        detalle_pedido (cantidad),
        factura (total)
      `)
      .gte("fecha_pedido", rango.inicio)
      .lt("fecha_pedido", rango.fin)
      .order("fecha_pedido", { ascending: true });
    if (error) throw error;

    const filas = (data || []).map(p => {
      const cliente = uno(p.cliente);
      const factura = uno(p.factura);
      const lineas = Array.isArray(p.detalle_pedido) ? p.detalle_pedido : [];
      return {
        id_pedido: p.id_pedido,
        fecha: fechaLocalDe(p.fecha_pedido),
        cliente: cliente ? cliente.nombre : "",
        documento: cliente ? cliente.documento : "",
        entrega: p.fecha_entrega || "",
        estado: p.estado,
        unidades: lineas.reduce((s, l) => s + Number(l.cantidad || 0), 0),
        total: redondear(factura ? factura.total : 0)
      };
    });

    const csv = generarCSV([
      { titulo: "ID", campo: "id_pedido" },
      { titulo: "Fecha", campo: "fecha" },
      { titulo: "Cliente", campo: "cliente" },
      { titulo: "Documento", campo: "documento" },
      { titulo: "Entrega", campo: "entrega" },
      { titulo: "Estado", campo: "estado" },
      { titulo: "Unidades", campo: "unidades" },
      { titulo: "Total", campo: "total" }
    ], filas);

    enviarCSV(res, `pedidos-${rango.desde}-a-${rango.hasta}.csv`, csv);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** CSV de movimientos del período con lote, producto y responsable. */
app.get("/api/exportar/movimientos.csv", requireAuth, async (req, res) => {
  try {
    const rango = rangoReporte(req.query);
    if (rango.error) {
      return res.status(rango.error.estado).json({ mensaje: rango.error.mensaje });
    }

    const { data, error } = await supabase
      .from("movimiento")
      .select(`
        id_movimiento,
        tipo,
        cantidad,
        motivo,
        fecha,
        lote:lote!id_lote (
          numero_lote,
          producto:producto!id_producto (nombre)
        ),
        empleado:empleado!id_empleado (nombres, apellidos)
      `)
      .gte("fecha", rango.inicio)
      .lt("fecha", rango.fin)
      .order("fecha", { ascending: true });
    if (error) throw error;

    const filas = (data || []).map(m => {
      const lote = uno(m.lote);
      const prod = lote ? uno(lote.producto) : null;
      const emp = uno(m.empleado);
      return {
        id_movimiento: m.id_movimiento,
        fecha: fechaLocalDe(m.fecha),
        tipo: m.tipo,
        cantidad: Number(m.cantidad || 0),
        lote: lote ? lote.numero_lote : "",
        producto: prod ? prod.nombre : "",
        motivo: m.motivo || "",
        empleado: emp ? `${emp.nombres} ${emp.apellidos}`.trim() : ""
      };
    });

    const csv = generarCSV([
      { titulo: "ID", campo: "id_movimiento" },
      { titulo: "Fecha", campo: "fecha" },
      { titulo: "Tipo", campo: "tipo" },
      { titulo: "Cantidad", campo: "cantidad" },
      { titulo: "Lote", campo: "lote" },
      { titulo: "Producto", campo: "producto" },
      { titulo: "Motivo", campo: "motivo" },
      { titulo: "Empleado", campo: "empleado" }
    ], filas);

    enviarCSV(res, `movimientos-${rango.desde}-a-${rango.hasta}.csv`, csv);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** ==================== EMPLEADOS ==================== */

const SQL_COLUMNA_ACTIVO =
  "ALTER TABLE empleado ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE;";

/**
 * La columna `empleado.activo` es opcional y se crea con un ALTER manual.
 * Se detecta una sola vez y se recuerda. Si la consulta falla por red no se
 * memoriza, para reintentarla en la siguiente petición.
 */
let soporteActivoEmpleado;
async function soportaActivoEmpleado() {
  if (soporteActivoEmpleado !== undefined) return soporteActivoEmpleado;
  const { error } = await supabase.from("empleado").select("activo").limit(1);
  if (!error) {
    soporteActivoEmpleado = true;
    return true;
  }
  if (/activo|column|does not exist/i.test(error.message || "")) {
    soporteActivoEmpleado = false;
    return false;
  }
  throw error;
}

/** Resuelve un cargo por id o por nombre; lo crea si el nombre no existe. */
async function resolverCargoId(cargo, idCargo) {
  let cargoId = idCargo != null ? Number(idCargo) : null;
  if (!cargoId && cargo) {
    const { data: found } = await supabase
      .from("cargo")
      .select("id_cargo")
      .ilike("nombre", String(cargo).trim())
      .maybeSingle();
    if (found) {
      cargoId = found.id_cargo;
    } else {
      const { data: nuevo, error: errCargo } = await supabase
        .from("cargo")
        .insert([{ nombre: String(cargo).trim() }])
        .select("id_cargo")
        .single();
      if (errCargo) throw errCargo;
      cargoId = nuevo.id_cargo;
    }
  }
  return cargoId || null;
}

/** Lista empleados con el nombre del cargo (sin exponer el hash). */
async function listarEmpleados() {
  const conActivo = await soportaActivoEmpleado();
  const campos = [
    "id_empleado",
    "nombres",
    "apellidos",
    "cedula",
    "fecha_nacimiento",
    "correo",
    "id_cargo",
    "creado_en"
  ]
    .concat(conActivo ? ["activo"] : [])
    .join(", ");

  const [empleados, cargos] = await Promise.all([
    supabase.from("empleado").select(campos).order("nombres", { ascending: true }),
    supabase.from("cargo").select("id_cargo, nombre")
  ]);
  if (empleados.error) throw empleados.error;

  const nombreCargo = new Map(
    (cargos.data || []).map(c => [c.id_cargo, c.nombre])
  );
  return (empleados.data || []).map(e =>
    Object.assign({}, e, { cargo: nombreCargo.get(e.id_cargo) || null })
  );
}

/** Devuelve el empleado con su cargo o null si no existe. */
async function empleadoConCargo(id) {
  const conActivo = await soportaActivoEmpleado();
  const campos = "id_empleado, id_cargo" + (conActivo ? ", activo" : "");
  const { data: emp, error } = await supabase
    .from("empleado")
    .select(campos)
    .eq("id_empleado", id)
    .maybeSingle();
  if (error) throw error;
  if (!emp) return null;

  const { data: cargo } = await supabase
    .from("cargo")
    .select("nombre")
    .eq("id_cargo", emp.id_cargo)
    .maybeSingle();

  return Object.assign({}, emp, { cargo: cargo ? cargo.nombre : null });
}

/** Cantidad de empleados activos con el mismo cargo. */
async function activosDelCargo(idCargo) {
  const { data, error } = await supabase
    .from("empleado")
    .select("id_empleado")
    .eq("id_cargo", idCargo)
    .or("activo.is.null,activo.eq.true");
  if (error) throw error;
  return (data || []).length;
}

/** Listar cargos disponibles (requiere sesión) */
app.get("/api/cargos", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase.from("cargo").select("id_cargo, nombre").order("nombre");
    if (error) throw error;
    res.json({ cargos: data || [] });
  } catch (err) {
    res.status(500).json({ mensaje: "Error al cargar cargos." });
  }
});

/** Registrar empleado con contraseña (requiere sesión) */
app.post("/api/empleados", requireAuth, async (req, res) => {
  try {
    const { nombres, apellidos, cedula, fecha_nacimiento, correo, clave, cargo, id_cargo } = req.body;
    if (!nombres || !apellidos || !cedula || !fecha_nacimiento || !correo || !clave) {
      return res.status(400).json({ mensaje: "Complete todos los campos obligatorios." });
    }
    if (String(clave).length < 8) {
      return res.status(400).json({ mensaje: "La contraseña debe tener mínimo 8 caracteres." });
    }

    // Resolver cargo por id o por nombre (crear si no existe)
    const cargoId = await resolverCargoId(cargo, id_cargo);
    if (!cargoId) {
      return res.status(400).json({ mensaje: "Seleccione un cargo válido." });
    }

    const password_hash = await bcrypt.hash(String(clave), 10);

    const { data, error } = await supabase
      .from("empleado")
      .insert([{
        nombres: String(nombres).trim(),
        apellidos: String(apellidos).trim(),
        cedula: String(cedula).trim(),
        fecha_nacimiento,
        correo: String(correo).trim().toLowerCase(),
        id_cargo: cargoId,
        password_hash
      }])
      .select("id_empleado, nombres, apellidos, cedula, correo, id_cargo, creado_en")
      .single();
    if (error) {
      if (/duplicate|unique/i.test(error.message)) {
        return res.status(409).json({ mensaje: "Ya existe un empleado con ese correo o cédula." });
      }
      throw error;
    }
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Listar empleados (requiere sesión) */
app.get("/api/empleados", requireAuth, async (req, res) => {
  try {
    res.json(await listarEmpleados());
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Editar los datos de un empleado (sin tocar la contraseña ni el estado) */
app.patch("/api/empleados/:id", requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ mensaje: "Identificador de empleado no válido." });
    }

    const { nombres, apellidos, cedula, fecha_nacimiento, correo, cargo, id_cargo } = req.body || {};
    const cambios = {};

    if (nombres !== undefined) {
      const valor = String(nombres).trim();
      if (!valor || valor.length > 100) {
        return res.status(400).json({ mensaje: "Los nombres deben tener entre 1 y 100 caracteres." });
      }
      cambios.nombres = valor;
    }
    if (apellidos !== undefined) {
      const valor = String(apellidos).trim();
      if (!valor || valor.length > 100) {
        return res.status(400).json({ mensaje: "Los apellidos deben tener entre 1 y 100 caracteres." });
      }
      cambios.apellidos = valor;
    }
    if (cedula !== undefined) {
      const valor = String(cedula).trim();
      if (!/^\d{6,10}$/.test(valor)) {
        return res.status(400).json({ mensaje: "La cédula debe tener entre 6 y 10 dígitos." });
      }
      cambios.cedula = valor;
    }
    if (fecha_nacimiento !== undefined) {
      const valor = String(fecha_nacimiento).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(valor) || Number.isNaN(Date.parse(valor + "T00:00:00"))) {
        return res.status(400).json({ mensaje: "La fecha de nacimiento no es válida." });
      }
      cambios.fecha_nacimiento = valor;
    }
    if (correo !== undefined) {
      const valor = String(correo).trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(valor)) {
        return res.status(400).json({ mensaje: "Escriba un correo válido." });
      }
      cambios.correo = valor;
    }
    if (cargo !== undefined || id_cargo !== undefined) {
      const cargoId = await resolverCargoId(cargo, id_cargo);
      if (!cargoId) {
        return res.status(400).json({ mensaje: "Seleccione un cargo válido." });
      }
      cambios.id_cargo = cargoId;
    }

    if (!Object.keys(cambios).length) {
      return res.status(400).json({ mensaje: "No hay cambios para guardar." });
    }

    const { data, error } = await supabase
      .from("empleado")
      .update(cambios)
      .eq("id_empleado", id)
      .select("id_empleado, nombres, apellidos, cedula, fecha_nacimiento, correo, id_cargo, creado_en")
      .maybeSingle();
    if (error) {
      if (/duplicate|unique/i.test(error.message)) {
        return res.status(409).json({ mensaje: "Ya existe un empleado con ese correo o cédula." });
      }
      throw error;
    }
    if (!data) {
      return res.status(404).json({ mensaje: "Empleado no encontrado." });
    }
    res.json(data);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Cambiar la contraseña de un empleado (requiere sesión) */
app.patch("/api/empleados/:id/clave", requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ mensaje: "Identificador de empleado no válido." });
    }
    const { clave } = req.body || {};
    if (!clave || String(clave).length < 8) {
      return res.status(400).json({ mensaje: "La contraseña debe tener mínimo 8 caracteres." });
    }

    const password_hash = await bcrypt.hash(String(clave), 10);
    const { data, error } = await supabase
      .from("empleado")
      .update({ password_hash })
      .eq("id_empleado", id)
      .select("id_empleado")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return res.status(404).json({ mensaje: "Empleado no encontrado." });
    }
    res.json({ mensaje: "Contraseña actualizada.", id_empleado: data.id_empleado });
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Activar o desactivar un empleado */
app.patch("/api/empleados/:id/estado", requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ mensaje: "Identificador de empleado no válido." });
    }
    const { activo } = req.body || {};
    if (typeof activo !== "boolean") {
      return res.status(400).json({ mensaje: "Indique el estado con activo: true o false." });
    }
    if (!activo && id === req.session.user.id_empleado) {
      return res.status(400).json({ mensaje: "No puede desactivar su propia cuenta." });
    }
    if (!(await soportaActivoEmpleado())) {
      return res.status(409).json({
        mensaje: "Falta la columna empleado.activo. Ejecute en Supabase: " + SQL_COLUMNA_ACTIVO
      });
    }

    const emp = await empleadoConCargo(id);
    if (!emp) {
      return res.status(404).json({ mensaje: "Empleado no encontrado." });
    }
    if (!activo && /administrador/i.test(emp.cargo || "")) {
      const restantes = await activosDelCargo(emp.id_cargo);
      if (restantes <= 1) {
        return res.status(409).json({ mensaje: "Debe quedar al menos un administrador activo." });
      }
    }

    const { data, error } = await supabase
      .from("empleado")
      .update({ activo })
      .eq("id_empleado", id)
      .select("id_empleado, activo")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return res.status(404).json({ mensaje: "Empleado no encontrado." });
    }
    res.json({
      mensaje: activo ? "Empleado activado." : "Empleado desactivado.",
      id_empleado: data.id_empleado,
      activo: data.activo
    });
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Eliminar un empleado que no tenga historial */
app.delete("/api/empleados/:id", requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ mensaje: "Identificador de empleado no válido." });
    }
    if (id === req.session.user.id_empleado) {
      return res.status(400).json({ mensaje: "No puede eliminar su propia cuenta." });
    }

    const emp = await empleadoConCargo(id);
    if (!emp) {
      return res.status(404).json({ mensaje: "Empleado no encontrado." });
    }

    const [movimientos, pedidos] = await Promise.all([
      supabase.from("movimiento").select("id_movimiento", { count: "exact", head: true }).eq("id_empleado", id),
      supabase.from("pedido").select("id_pedido", { count: "exact", head: true }).eq("id_empleado", id)
    ]);
    if (movimientos.error) throw movimientos.error;
    if (pedidos.error) throw pedidos.error;
    if ((movimientos.count || 0) > 0 || (pedidos.count || 0) > 0) {
      return res.status(409).json({
        mensaje: "El empleado tiene movimientos o pedidos registrados; desactívelo en lugar de eliminarlo."
      });
    }

    if (/administrador/i.test(emp.cargo || "")) {
      const conActivo = await soportaActivoEmpleado();
      let activosTotales;
      if (conActivo) {
        activosTotales = await activosDelCargo(emp.id_cargo);
      } else {
        const { data: admins, error } = await supabase
          .from("empleado")
          .select("id_empleado")
          .eq("id_cargo", emp.id_cargo);
        if (error) throw error;
        activosTotales = (admins || []).length;
      }
      // Si el empleado a eliminar está activo, se resta 1 porque se va a borrar.
      // Nunca debe quedar menos de 1 administrador activo (se necesita uno para ingresar).
      const activosRestantes = activosTotales - (emp.activo !== false ? 1 : 0);
      if (activosRestantes < 1) {
        return res.status(409).json({ mensaje: "Debe quedar al menos un administrador activo." });
      }
    }

    const { data, error } = await supabase
      .from("empleado")
      .delete()
      .eq("id_empleado", id)
      .select("id_empleado")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return res.status(404).json({ mensaje: "Empleado no encontrado." });
    }
    res.json({ mensaje: "Empleado eliminado.", id_empleado: data.id_empleado });
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`control del pan funcionando en http://localhost:${PORT}`);
});