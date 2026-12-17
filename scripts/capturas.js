/**
 * Capturas de pantalla de los procedimientos — Control del Pan.
 *
 * Recorre la aplicación con una sesión real y guarda 19 imágenes en
 * `docs/img/procedimientos/` (escritorio y móvil), 4 del repositorio en
 * GitHub y 2 de la configuración de Git en `docs/img/publicacion/`.
 *
 * Uso:
 *   npm start                # en otra terminal
 *   npm run capturas         # o: node scripts/capturas.js
 *
 * Variables opcionales:
 *   BASE_URL          (por defecto http://localhost:3000)
 *   CAPTURA_CORREO    (por defecto la cuenta semilla)
 *   CAPTURA_CLAVE     (por defecto la clave semilla)
 *   CHROME_PATH       ruta al ejecutable de Chrome/Edge
 *   SOLO              filtra por prefijo de archivo, ej. SOLO=05
 *   REPO_URL          repositorio para las capturas 19–22 (por defecto el de GitHub)
 *
 * No crea pedidos ni lotes: solo un cliente y un empleado temporales que se
 * eliminan al terminar.
 */
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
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
  const objetivo = opts.selector ? await page.$(opts.selector) : page;
  if (!objetivo) throw new Error("No se encontró el selector " + opts.selector);
  await objetivo.screenshot({
    path: destino,
    fullPage: Boolean(opts.fullPage && !opts.selector),
    captureBeyondViewport: Boolean(opts.fullPage && !opts.selector)
  });
  capturadas.push({ nombre: path.basename(destino), carpeta: path.basename(carpeta) });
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
 * Empleado temporal para que la tabla de gestión tenga más de una fila.
 * Si ya existe (de una captura anterior) se reutiliza.
 */
async function empleadoDemo(page) {
  return page.evaluate(async function () {
    const correo = "cap-demo@controlpan.com";
    const lista = await fetch("/api/empleados").then(function (r) { return r.json(); });
    const existente = (Array.isArray(lista) ? lista : []).filter(function (e) {
      return String(e.correo || "").toLowerCase() === correo;
    })[0];
    if (existente) return { id: existente.id_empleado, creado: false };

    const res = await fetch("/api/empleados", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nombres: "Empleado",
        apellidos: "Demo",
        cedula: "1000000000",
        fecha_nacimiento: "1992-05-10",
        correo: correo,
        clave: "Demo12345",
        cargo: "Almacenista"
      })
    });
    if (res.ok) {
      const data = await res.json();
      return { id: data.id_empleado || null, creado: true };
    }
    return null;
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

/** Ejecuta un comando de Git y devuelve su salida real (sin credenciales). */
function salidaGit(comando) {
  try {
    return execSync(comando, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    return String((e && e.message) || e);
  }
}

function escaparHTML(texto) {
  return String(texto == null ? "" : texto).replace(/[&<>]/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c];
  });
}

/** Página HTML con aspecto de consola de PowerShell. */
function htmlTerminal(comando, salida) {
  return "<!DOCTYPE html><html lang=\"es\"><head><meta charset=\"utf-8\"><style>" +
    "*{box-sizing:border-box}html,body{margin:0;background:#1e1e1e;font-family:Consolas,'Cascadia Mono','Courier New',monospace}" +
    "body{padding:24px}.win{width:1040px;border-radius:8px;overflow:hidden;box-shadow:0 12px 34px rgba(0,0,0,.45);border:1px solid #333}" +
    ".bar{display:flex;align-items:center;gap:8px;height:38px;padding:0 14px;background:#2b2b2b;color:#d4d4d4;font:13px 'Segoe UI',sans-serif}" +
    ".dot{width:11px;height:11px;border-radius:50%;display:inline-block}" +
    ".tab{margin-left:10px;background:#1e1e1e;color:#e8e8e8;padding:5px 14px;border-radius:6px 6px 0 0;font:13px 'Segoe UI',sans-serif}" +
    ".term{margin:0;padding:22px 24px 26px;background:#0c0c0c;color:#e6e6e6;font-size:19px;line-height:1.65;min-height:190px;white-space:pre-wrap}" +
    ".prompt{color:#f2c94c;font-weight:700}.cmd{color:#8fd3ff}.out{color:#e6e6e6}" +
    "</style></head><body><div class=\"win\"><div class=\"bar\">" +
    "<span class=\"dot\" style=\"background:#ff5f56\"></span><span class=\"dot\" style=\"background:#ffbd2e\"></span><span class=\"dot\" style=\"background:#27c93f\"></span>" +
    "<span class=\"tab\">Windows PowerShell · Control del Pan</span></div>" +
    "<pre class=\"term\"><span class=\"prompt\">PS C:\\Proyectos\\control-del-pan&gt;</span> <span class=\"cmd\">" +
    escaparHTML(comando) + "</span>\n<span class=\"out\">" + escaparHTML(salida) + "</span></pre></div></body></html>";
}

/**
 * Capturas de la configuración de Git en esta máquina (versión y configuración
 * global). Se renderizan como consola a partir de la salida real de los
 * comandos; no incluyen credenciales ni tokens.
 */
async function capturasGit(browser) {
  const pagina = await browser.newPage();
  await pagina.setViewport({ width: 1100, height: 380, deviceScaleFactor: 1 });

  const comandos = [
    ["23-git-version", "git --version"],
    ["24-git-config-global", "git config --global --list"]
  ];

  try {
    console.log("");
    console.log("Configuración de Git");
    for (const par of comandos) {
      const salida = salidaGit(par[1]);
      await pagina.setContent(htmlTerminal(par[1], salida), { waitUntil: "load" });
      await esperar(250);
      await captura(pagina, par[0], { carpeta: SALIDA_GITHUB, selector: ".win" });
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
  let empleado = null;

  try {
    console.log("Sesión como " + CORREO + " en " + BASE);
    await login(page);

    // 02 · Panel de inventario
    await captura(page, "02-panel-inventario");
    await captura(page, "03-panel-inventario-completo", { fullPage: true });

    // 04 · Nuevo producto
    await abrir(page, "/inventario.html");
    await page.click("[data-nuevo-producto]");
    await page.waitForFunction(function () {
      var d = document.getElementById("dlg-nuevo");
      return d && d.open;
    });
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

    // 15b · Gestión de empleados (con un empleado temporal en la tabla)
    empleado = await empleadoDemo(page);
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("#cuerpo-empleados tr", { timeout: 20000 }).catch(function () {});
    await page.$eval("#le", function (el) { el.scrollIntoView({ block: "start" }); });
    await esperar(500);
    await captura(page, "15b-empleados-gestion");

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

    // 23–24 · Configuración de Git
    await capturasGit(browser);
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
    if (empleado && empleado.id && empleado.creado) {
      try {
        await page.evaluate(async function (id) {
          await fetch("/api/empleados/" + id, { method: "DELETE" });
        }, empleado.id);
        console.log("  · empleado temporal eliminado");
      } catch (e) {
        console.warn("  ! no se pudo eliminar el empleado temporal: " + e.message);
      }
    }
    await browser.close();
  }

  console.log("");
  const enProcedimientos = capturadas.filter(function (c) { return c.carpeta === "procedimientos"; }).length;
  const enPublicacion = capturadas.filter(function (c) { return c.carpeta === "publicacion"; }).length;
  console.log(
    capturadas.length + " capturas guardadas: " + enProcedimientos + " en docs/img/procedimientos/ y " +
    enPublicacion + " en docs/img/publicacion/"
  );
}

main().catch(function (e) {
  console.error("Error: " + (e && e.message ? e.message : e));
  process.exitCode = 1;
});
