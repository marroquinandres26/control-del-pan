require('dotenv').config();
const express = require("express");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/salud", (req, res) => {
  res.json({
    estado: "ok",
    sistema: "control del pan ",
    fecha: new Date().toISOString()
  });
});

app.get("/api/productos", async (req, res) => {
  try {
    const { data, error } = await supabase.from("producto").select("*");
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ mensaje: err.message });
  }
});

/** Crear un producto con su stock inicial */
app.post("/api/productos", async (req, res) => {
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
app.patch("/api/productos/:id/stock", async (req, res) => {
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

app.listen(PORT, () => {
  console.log(`control del pan funcionando en http://localhost:${PORT}`);
});