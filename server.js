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

// Sesión: cookie httpOnly. El secreto se configura por entorno.
app.use(session({
  secret: process.env.SESSION_SECRET || "control-del-pan-dev-secret-cambiar",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 8 * 60 * 60 * 1000 // 8 horas
  }
}));

/** Exige sesión iniciada para endpoints de API. */
function requireAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  return res.status(401).json({ mensaje: "No autenticado. Inicie sesión." });
}

/** Páginas internas que requieren sesión. */
const PAGINAS_PROTEGIDAS = [
  "/inventario.html",
  "/lote.html",
  "/movimiento.html",
  "/pedido.html",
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
    const { correo, clave } = req.body;
    if (!correo || !clave) {
      return res.status(400).json({ mensaje: "Correo y contraseña son obligatorios." });
    }

    const { data: emp, error } = await supabase
      .from("empleado")
      .select("id_empleado, nombres, apellidos, correo, id_cargo, password_hash")
      .ilike("correo", correo.trim())
      .maybeSingle();
    if (error) throw error;

    // Mensaje genérico: no revelar si el correo existe.
    if (!emp || !emp.password_hash) {
      return res.status(401).json({ mensaje: "Correo o contraseña incorrectos." });
    }

    const okPass = await bcrypt.compare(String(clave), emp.password_hash);
    if (!okPass) {
      return res.status(401).json({ mensaje: "Correo o contraseña incorrectos." });
    }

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

/** Listar lotes con info de producto */
app.get("/api/lotes", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("lote")
      .select(`
        *,
        producto:producto!id_producto (
          id_producto,
          nombre
        )
      `)
      .order("created_at", { ascending: false });
    if (error) throw error;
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

    // Transacción lógica: 1) insertar lote, 2) actualizar stock producto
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

    // Actualizar stock (entrada)
    const actual = Number(prod.stock || 0);
    const nuevo = actual + cant;
    const { error: errStock } = await supabase
      .from("producto")
      .update({ stock: nuevo })
      .eq("id_producto", id_producto);
    if (errStock) throw errStock;

    res.status(201).json({
      lote,
      producto: { ...prod, stock_anterior: actual, stock_nuevo: nuevo }
    });
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** ==================== EMPLEADOS ==================== */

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
    let cargoId = id_cargo != null ? Number(id_cargo) : null;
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

app.listen(PORT, () => {
  console.log(`control del pan funcionando en http://localhost:${PORT}`);
});