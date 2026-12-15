/**
 * Capturas de pantalla de los procedimientos — Control del Pan.
 *
 * Recorre la aplicación con una sesión real y guarda las imágenes en
 * `docs/img/procedimientos/`. Sirve para documentar los flujos sin tener que
 * repetir los pasos a mano cada vez que cambia la interfaz.
 *
 * Uso:
 *   npm start                  # en otra terminal
 *   node scripts/capturas.js   # escritorio + móvil
 *
 * Variables opcionales:
 *   BASE_URL          (por defecto http://localhost:3000)
 *   CAPTURA_CORREO    (por defecto la cuenta semilla)
 *   CAPTURA_CLAVE     (por defecto la clave semilla)
 *   CHROME_PATH       ruta al ejecutable de Chrome/Edge
 *   SOLO              filtra por prefijo de archivo, ej. SOLO=05
 *   REPO_URL          repositorio para las capturas 19–22 (por defecto el de GitHub)
 *
 * No crea pedidos ni lotes: solo un cliente temporal `Restaurante Demo`
 * que se elimina al terminar.
 */
const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer-core");

const BASE = process.env.BASE_URL || "http://localhost:3000";
const CORREO = process.env.CAPTURA_CORREO || "admin@controlpan.com";
const CLAVE = process.env.CAPTURA_CLAVE || "Admin1234";
const SOLO = process.env.SOLO || "";
const SALIDA = path.join(__dirname, "..", "docs", "img", "procedimientos");
const SALIDA_GITHUB = path.join(__dirname, "..", "docs", "img", "publicacion");
const REPO_URL = process.env.REPO_URL || "https://github.com/marroquinandres26/control-del-pan";

const CANDIDATOS = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
];

const capturadas = [];

function rutaChrome() {
  const encontrado = CANDIDATOS.filter(Boolean).find(function (ruta) {
    try {
      return fs.existsSync(ruta);
    } catch (e) {
      return false;
    }
  });
  if (!encontrado) {
    throw new Error("No se encontró Chrome ni Edge. Define CHROME_PATH.");
  }
  return encontrado;
}

function esperar(ms) {
  return new Promise(function (r) { setTimeout(r, ms); });
}

async function captura(page, nombre, opciones) {
  const opts = opciones || {};
  if (SOLO && nombre.indexOf(SOLO) !== 0) return;
  const carpeta = opts.carpeta || SALIDA;
  fs.mkdirSync(carpeta, { recursive: true });
  const destino = path.join(carpeta, nombre + ".png");
  await page.screenshot({
    path: destino,
    fullPage: Boolean(opts.fullPage),
    captureBeyondViewport: Boolean(opts.fullPage)
  });
  capturadas.push(path.basename(destino));
  console.log("  ✓ " + path.basename(destino));
}

/** Abre una página interna esperando a que el guard de sesión no redirija. */
async function abrir(page, ruta, selector) {
  await page.goto(BASE + ruta, { waitUntil: "load" });
  if (page.url().indexOf("index.html") !== -1) {
    throw new Error("La sesión se perdió al abrir " + ruta);
  }
  if (selector) await page.waitForSelector(selector, { visible: true, timeout: 20000 });
  await esperar(400);
}

async function login(page) {
  await page.goto(BASE + "/index.html", { waitUntil: "load" });
  await page.waitForSelector("#correo", { visible: true });
  await esperar(300);
  await captura(page, "01-inicio-sesion");
  await page.type("#correo", CORREO);
  await page.type("#clave", CLAVE);
  await Promise.all([
    page.waitForNavigation({ waitUntil: "load", timeout: 20000 }),
    page.click('form[data-api="true"] button[type="submit"]')
  ]);
  await page.waitForSelector("#kpis", { visible: true, timeout: 20000 });
  await esperar(800);
}

/**
 * Cliente temporal para que el formulario de pedido se vea completo.
 * Usa un documento fijo `CAP-DEMO`; informa si lo creó ahora para borrarlo
 * solo en ese caso.
 */
async function clienteDemo(page) {
  return page.evaluate(async function () {
    const res = await fetch("/api/clientes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nombre: "Restaurante Demo",
        documento: "CAP-DEMO",
        telefono: "3001234567",
        direccion: "Calle 1 #2-3"
      })
    });
    if (res.ok) {
      const data = await res.json();
      return { id: data.id_cliente || null, creado: true };
    }
    // Ya existía de una captura anterior: se reutiliza sin borrarlo.
    const lista = await fetch("/api/clientes").then(function (r) { return r.json(); });
    const existente = (lista || []).filter(function (c) { return c.documento === "CAP-DEMO"; })[0];
    return existente ? { id: existente.id_cliente, creado: false } : null;
  });
}

/**
 * Capturas del repositorio publicado en GitHub (páginas públicas).
 * Documentan la entrega: repositorio, historial de commits, documentación y
 * la carpeta de capturas.
 */
async function capturasGitHub(browser) {
  const pagina = await browser.newPage();
  await pagina.setViewport({ width: 1440, height: 950, deviceScaleFactor: 1 });
  pagina.setDefaultTimeout(45000);

  const destinos = [
    ["19-github-repositorio", REPO_URL],
    ["20-github-commits", REPO_URL + "/commits/main"],
    ["21-github-documentos", REPO_URL + "/tree/main/docs"],
    ["22-github-capturas", REPO_URL + "/tree/main/docs/img/procedimientos"]
  ];

  try {
    console.log("");
    console.log("Repositorio: " + REPO_URL);
    for (const par of destinos) {
      await pagina.goto(par[1], { waitUntil: "domcontentloaded" });
      await esperar(2500);
      await captura(pagina, par[0], { carpeta: SALIDA_GITHUB });
    }
  } finally {
    await pagina.close();
  }
}

async function main() {
  fs.mkdirSync(SALIDA, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: rutaChrome(),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--lang=es-CO", "--font-render-hinting=none"]
  });

  const page = await browser.newPage();
  page.setDefaultTimeout(25000);
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

  let demo = null;

  try {
    console.log("Sesión como " + CORREO + " en " + BASE);
    await login(page);

    // 02 · Panel de inventario
    await captura(page, "02-panel-inventario");
    await captura(page, "03-panel-inventario-completo", { fullPage: true });

    // 04 · Nuevo producto
    await abrir(page, "/inventario.html", "#nuevo-producto");
    await page.$eval("#nuevo-producto", function (el) { el.scrollIntoView({ block: "center" }); });
    await esperar(300);
    await captura(page, "04-nuevo-producto");

    // 05 · Registrar lote (con un producto elegido para la vista)
    await abrir(page, "/lote.html", "#nlote");
    await page.waitForFunction(function () {
      const sel = document.querySelector("#producto");
      return sel && sel.options.length > 1;
    }, { timeout: 20000 }).catch(function () {});
    await page.evaluate(function () {
      const sel = document.querySelector("#producto");
      if (sel && sel.options.length > 1) {
        sel.selectedIndex = 1;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    await esperar(200);
    await captura(page, "05-registrar-lote");

    // 06 · Lotes registrados con acciones
    await page.$eval("#ll", function (el) { el.scrollIntoView({ block: "start" }); });
    await page.waitForSelector("#cuerpo-lotes tr", { timeout: 20000 }).catch(function () {});
    await esperar(400);
    await captura(page, "06-lotes-registrados");
    await captura(page, "07-lotes-registrados-completo", { fullPage: true });

    // 08 · Diálogo de edición de lote
    const hayLote = await page.$("#cuerpo-lotes tr .acciones-lote button");
    if (hayLote) {
      await page.click("#cuerpo-lotes tr .acciones-lote button");
      await page.waitForSelector("#dlg-lote[open]", { timeout: 10000 });
      await esperar(400);
      await captura(page, "08-editar-lote");
      await page.$eval("#dlg-lote", function (d) { d.close(); });
      await esperar(200);
    }

    // 09 · Movimientos
    await abrir(page, "/movimiento.html", "#lt");
    await captura(page, "09-movimientos");
    await captura(page, "10-movimientos-completo", { fullPage: true });

    // 11 · Pedidos (con un cliente temporal para que el formulario se vea completo)
    demo = await clienteDemo(page);
    await abrir(page, "/pedido.html", "#cli");
    await page.waitForFunction(function () {
      const sel = document.querySelector("#cli");
      return sel && sel.options.length > 1;
    }, { timeout: 20000 });
    if (demo && demo.id) await page.select("#cli", String(demo.id));
    const manana = new Date(Date.now() + 86400000);
    const fechaEntrega = manana.getFullYear() + "-" + String(manana.getMonth() + 1).padStart(2, "0") + "-" + String(manana.getDate()).padStart(2, "0");
    await page.$eval("#fe", function (el, valor) {
      el.value = valor;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, fechaEntrega);
    await page.click("#agregar");
    await page.waitForSelector("#lineas [data-linea]", { timeout: 10000 });
    await esperar(300);
    await page.evaluate(function () {
      const linea = document.querySelector("#lineas [data-linea]");
      const prod = linea.querySelector(".lp-prod");
      const cant = linea.querySelector(".lp-cant");
      const precio = linea.querySelector(".lp-precio");
      if (prod && prod.options.length > 1) {
        prod.selectedIndex = 1;
        prod.dispatchEvent(new Event("change", { bubbles: true }));
      }
      if (cant) {
        cant.value = "2";
        cant.dispatchEvent(new Event("input", { bubbles: true }));
        cant.dispatchEvent(new Event("change", { bubbles: true }));
      }
      if (precio) {
        precio.value = "7200";
        precio.dispatchEvent(new Event("input", { bubbles: true }));
        precio.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    await esperar(600);
    await captura(page, "11-pedidos");
    await captura(page, "12-pedidos-completo", { fullPage: true });

    // 13 · Reportes
    await abrir(page, "/reportes.html", "#kpis");
    await esperar(800);
    await captura(page, "13-reportes");
    await captura(page, "14-reportes-completo", { fullPage: true });

    // 15 · Empleados
    await abrir(page, "/empleado.html", "#nom");
    await captura(page, "15-empleados");

    // ---------- Móvil ----------
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await abrir(page, "/inventario.html", "#kpis");
    await esperar(600);
    await captura(page, "16-movil-inventario");
    await abrir(page, "/lote.html", "#ll");
    await page.waitForSelector("#cuerpo-lotes tr", { timeout: 20000 }).catch(function () {});
    await page.$eval("#ll", function (el) { el.scrollIntoView({ block: "start" }); });
    await esperar(400);
    await captura(page, "17-movil-lotes");
    await abrir(page, "/reportes.html", "#kpis");
    await esperar(600);
    await captura(page, "18-movil-reportes");

    // 19–22 · Repositorio en GitHub
    await capturasGitHub(browser);
  } finally {
    // Limpieza: el cliente temporal no debe quedar en la base.
    if (demo && demo.id && demo.creado) {
      try {
        await page.setViewport({ width: 1440, height: 900 });
        await page.evaluate(async function (id) {
          await fetch("/api/clientes/" + id, { method: "DELETE" });
        }, demo.id);
        console.log("  · cliente temporal eliminado");
      } catch (e) {
        console.warn("  ! no se pudo eliminar el cliente temporal: " + e.message);
      }
    }
    await browser.close();
  }

  console.log("");
  const enProcedimientos = capturadas.filter(function (n) { return /^\d\d-(?!github)/.test(n); }).length;
  const enPublicacion = capturadas.filter(function (n) { return /github/.test(n); }).length;
  console.log(
    capturadas.length + " capturas guardadas: " + enProcedimientos + " en docs/img/procedimientos/ y " +
    enPublicacion + " en docs/img/publicacion/"
  );
}

main().catch(function (e) {
  console.error("Error: " + (e && e.message ? e.message : e));
  process.exitCode = 1;
});
