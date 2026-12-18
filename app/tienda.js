"use client";

import Escalera from "./escalera";
import ArmadorBox from "./armador-box";
import { useEffect, useMemo, useRef, useState } from "react";
import { CONDICIONES } from "@/lib/condiciones";
import { estadoEscalones, textoBeneficio } from "./escalones";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { costoEnvio, enlaceMapa } from "@/lib/envio";
import { supabase } from "@/lib/supabase";
import { ahorroPorCantidad, armarCatalogo, disponible, formatoCantidad, money, normalizarTexto, precioPorCantidad, promoNxM, sugerenciaTramo, totalPorCantidad } from "@/lib/catalogo";

// El mapa se descarga recién cuando el cliente elige envío a domicilio: no pesa en la carga normal.
const MapaEnvio = dynamic(() => import("./mapa-envio"), {
  ssr: false,
  loading: () => <div className="fixed inset-0 z-[60] bg-white/80 flex items-center justify-center text-sm font-semibold">Cargando mapa…</div>,
});

const TODOS = "__todos";
const CLAVE_CARRITO = "nuezco_carrito_v1";
const CLAVE_BOXES = "nuezco_boxes_v1"; // boxes armados por el cliente (duran 2 horas)
const PASO_KG = 0.05; // se suma/resta de a 50 g
const ATAJOS_KG = [0.1, 0.25, 0.5, 1, 2];

// Cada producto al peso puede venderse de a 50 g (libre), 100 g, 250 g, 500 g o 1 kg: lo define el sistema.
function pasoDe(row) {
  if (row.unidad !== "kg") return 1;
  const p = Number(row.paso_venta);
  return p > 0 ? p : PASO_KG;
}
const por100 = (precioKg) => money(precioKg / 10) + " /100 g";
const textoPaso = (paso) => (paso >= 1 ? "de a 1 kg" : "de a " + formatoCantidad(paso, "kg"));

function redondear(n) {
  return Math.round(n * 1000) / 1000;
}

// Si pegaron el enlace sin "https://", se lo agregamos para que no se rompa.
function normalizarEnlace(url) {
  const u = String(url || "").trim();
  if (!u) return "#";
  if (/^(https?:|mailto:|tel:|whatsapp:)/i.test(u) || u.startsWith("/") || u.startsWith("#")) return u;
  return "https://" + u;
}
// Dominios propios de la tienda: un enlace a cualquiera de ellos (con o sin www) se considera "interno".
const DOMINIOS_PROPIOS = ["nuezco.com.ar", "nuezco.shop"];
const sinWww = (h) => String(h || "").toLowerCase().replace(/^www\./, "");
function urlInterna(url) {
  const u = normalizarEnlace(url);
  if (u.startsWith("/") || u.startsWith("#")) return new URL(u, window.location.origin);
  if (!/^https?:/i.test(u)) return null;
  try {
    const x = new URL(u);
    const h = sinWww(x.host);
    if (h === sinWww(window.location.host) || DOMINIOS_PROPIOS.includes(h)) return x;
  } catch (e) {
    // enlace raro: se trata como externo
  }
  return null;
}
function esExterno(url) {
  return /^https?:/i.test(normalizarEnlace(url)) && !urlInterna(url);
}

function IconoCarrito({ className = "w-6 h-6" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M3 4h2l2.2 11.2a1 1 0 0 0 1 .8h8.6a1 1 0 0 0 1-.76L20 8H6.2" />
      <circle cx="9.5" cy="20" r="1.3" />
      <circle cx="17" cy="20" r="1.3" />
    </svg>
  );
}

function IconoMenu() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="w-7 h-7">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

function IconoLupa() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="w-5 h-5">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  );
}

export default function Tienda({ productos, banners, destacados = [], config, fotosCategorias = {}, hayError }) {
  // La bolsa de regalo no se vende como producto del catálogo: se ofrece dentro del carrito (ver "bolsa" más abajo).
  const bolsaId = config.bolsa && config.bolsa.productoId ? config.bolsa.productoId : "";
  // Stock en vivo: la página puede tener hasta ~1 minuto de atraso, así que se consulta el stock real
  // al abrir la tienda, al volver a la pestaña, cada tanto, al abrir un producto/carrito y antes de enviar el pedido.
  const [vivo, setVivo] = useState({});
  // Boxes personalizados que armó este cliente: entran al carrito pero nunca se muestran en el catálogo.
  const [extras, setExtras] = useState([]);
  const [extrasCargados, setExtrasCargados] = useState(false);
  const [armador, setArmador] = useState(false);
  const [mostrador, setMostrador] = useState(null); // modo mostrador (solo con link de vendedor): { token, nombre }
  const [giftAviso, setGiftAviso] = useState(""); // código de gift card que llegó por el link del mail
  const [armadorNuevo, setArmadorNuevo] = useState(false); // versión con vista previa de la bandeja (en prueba: ?armar=1&nuevo=1)
  const extrasRef = useRef([]);
  extrasRef.current = extras;
  const productosVivos = useMemo(() => [...productos, ...extras].map((p) => (vivo[p.id] ? { ...p, ...vivo[p.id] } : p)), [productos, extras, vivo]);
  const { items, porId } = useMemo(() => {
    const c = armarCatalogo(productosVivos);
    const sinBox = c.items.filter((i) => !i.combo_personalizado);
    return { ...c, items: bolsaId ? sinBox.filter((i) => String(i.id) !== bolsaId) : sinBox };
  }, [productosVivos, bolsaId]);

  useEffect(() => {
    try {
      const g = JSON.parse(window.localStorage.getItem(CLAVE_BOXES) || "[]");
      const vigentes = g.filter((x) => x && x.row && Date.now() - Number(x.t) < 2 * 3600 * 1000);
      setExtras(vigentes.map((x) => x.row));
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("armar")) setArmador(true);
      if (sp.get("nuevo")) setArmadorNuevo(true);
      const tm = String(sp.get("mostrador") || "").replace(/[^a-z0-9]/gi, "").slice(0, 80);
      if (tm) {
        supabase.rpc("mostrador_validar", { p_token: tm }).then(({ data }) => {
          if (data) {
            setMostrador({ token: tm, nombre: data });
            setArmador(true);
          }
        });
      }
      const gc = String(sp.get("gift") || "").replace(/\D/g, "").slice(0, 20);
      if (gc) {
        window.sessionStorage.setItem("nuezco_gift", gc);
        setGiftAviso(gc);
      }
    } catch (e) {
      // sin boxes guardados
    }
    setExtrasCargados(true);
  }, []);

  function agregarBox(row) {
    try {
      const car = JSON.parse(window.localStorage.getItem(CLAVE_CARRITO) || "{}");
      car[row.id] = 1;
      window.localStorage.setItem(CLAVE_CARRITO, JSON.stringify(car));
      const g = JSON.parse(window.localStorage.getItem(CLAVE_BOXES) || "[]").filter((x) => x && x.row && Date.now() - Number(x.t) < 2 * 3600 * 1000);
      g.push({ t: Date.now(), row });
      window.localStorage.setItem(CLAVE_BOXES, JSON.stringify(g));
    } catch (e) {
      // sin almacenamiento: queda solo en esta sesión
    }
    setExtras((prev) => (prev.some((x) => x.id === row.id) ? prev : [...prev, row]));
    setCarrito((prev) => ({ ...prev, [row.id]: 1 }));
    setArmador(false);
    setCarritoAbierto(true);
  }
  const [carrito, setCarrito] = useState({}); // { productoId: cantidad }
  const [listo, setListo] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const [categoria, setCategoria] = useState("");
  const [condicionesSel, setCondicionesSel] = useState([]); // filtros rápidos: sin gluten, vegano, sin azúcar
  const [orden, setOrden] = useState("destacados"); // destacados | az | menor | mayor
  const [soloStock, setSoloStock] = useState(false);
  const [precioDesde, setPrecioDesde] = useState("");
  const [precioHasta, setPrecioHasta] = useState("");
  const [panel, setPanel] = useState(""); // "" | "orden" | "filtrar"
  const [seccion, setSeccion] = useState(""); // sección abierta dentro de Filtrar: categoria | caract | precio
  // Con un panel abierto, la página de atrás no se mueve (evita que el scroll "se escape" al llegar al final).
  useEffect(() => {
    if (!panel) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [panel]);
  const [carritoAbierto, setCarritoAbierto] = useState(false);
  const [detalle, setDetalle] = useState(null); // producto abierto
  const [aviso, setAviso] = useState("");
  const [vista, setVista] = useState("inicio"); // "inicio" o "tienda"
  const [menuAbierto, setMenuAbierto] = useState(false);

  // Categorías temporales (Fiestas, etc.): vienen del POS, con fechas. Se identifican con una clave que no choca con las categorías reales.
  const colecciones = config.colecciones || [];
  const claveCol = (c) => "__col_" + c.id;
  const colPorClave = (k) => colecciones.find((c) => claveCol(c) === k) || null;
  const enCol = (c, i) => c.ids.includes(String(i.id)) || (i.variantes || []).some((v) => c.ids.includes(String(v.id)));
  const claveDesdeNombre = (n) => {
    const c = colecciones.find((x) => x.nombre.toLowerCase() === String(n || "").toLowerCase());
    return c ? claveCol(c) : n;
  };

  // Enlaces directos (por ejemplo desde un banner): ?categoria=Granolas, ?buscar=yerba o ?producto=12
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const cat = sp.get("categoria");
      const bus = sp.get("buscar");
      const prod = sp.get("producto");
      if (cat) {
        setCategoria(claveDesdeNombre(cat));
        setVista("tienda");
      }
      if (bus) {
        setBusqueda(bus);
        setVista("tienda");
      }
      if (prod) {
        const it = items.find((i) => String(i.id) === prod || (i.variantes || []).some((v) => String(v.id) === prod));
        if (it) setDetalle(it);
      }
    } catch (e) {
      // sin parámetros
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mantiene la dirección del navegador al día (?categoria=…, ?producto=…, ?buscar=…) para poder copiar y compartir el link.
  // Usa replaceState: no recarga ni agrega pasos al historial. La primera pasada se saltea para no borrar el link con el que se entró.
  const urlInicial = useRef(true);
  useEffect(() => {
    if (urlInicial.current) {
      urlInicial.current = false;
      return;
    }
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete("categoria");
      u.searchParams.delete("buscar");
      u.searchParams.delete("producto");
      if (categoria && categoria !== TODOS) u.searchParams.set("categoria", (colPorClave(categoria) || {}).nombre || categoria);
      if (busqueda.trim()) u.searchParams.set("buscar", busqueda.trim());
      if (detalle && detalle.id !== undefined) u.searchParams.set("producto", String(detalle.id));
      const nuevo = u.pathname + (u.search || "") + u.hash;
      if (nuevo !== window.location.pathname + window.location.search + window.location.hash) {
        window.history.replaceState(null, "", nuevo);
      }
    } catch (e) {
      // si el navegador no lo permite, la tienda sigue funcionando igual
    }
  }, [categoria, busqueda, detalle]);

  // Recupera el carrito guardado en este celular (y lo ajusta a lo que hay hoy).
  useEffect(() => {
    if (!extrasCargados) return;
    try {
      const guardado = JSON.parse(window.localStorage.getItem(CLAVE_CARRITO) || "{}");
      const limpio = {};
      Object.entries(guardado).forEach(([id, c]) => {
        const row = porId[id];
        const max = row ? disponible(row) : 0;
        const cant = Math.min(Number(c) || 0, max);
        if (row && cant > 0) limpio[id] = redondear(cant);
      });
      setCarrito(limpio);
    } catch (e) {
      // sin carrito guardado
    }
    setListo(true);
  }, [porId, extrasCargados]);

  useEffect(() => {
    if (!listo) return;
    try {
      window.localStorage.setItem(CLAVE_CARRITO, JSON.stringify(carrito));
    } catch (e) {
      // el carrito funciona igual aunque no se pueda guardar
    }
  }, [carrito, listo]);

  useEffect(() => {
    document.body.style.overflow = carritoAbierto || detalle || menuAbierto ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [carritoAbierto, detalle, menuAbierto]);

  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(""), 2200);
    return () => clearTimeout(t);
  }, [aviso]);

  const carritoRef = useRef({});
  carritoRef.current = carrito;
  const refrescando = useRef(null);
  const ultimoRefresco = useRef(0);

  // Trae el stock real ahora. Devuelve los ajustes que hizo al carrito: [{ nombre, max }].
  async function refrescarStock(forzar) {
    if (refrescando.current) return refrescando.current;
    if (!forzar && Date.now() - ultimoRefresco.current < 4000) return [];
    refrescando.current = (async () => {
      const ajustes = [];
      try {
        const { data, error } = await supabase.from("tienda_productos").select("id, stock_total, stock_ingrediente");
        if (error || !Array.isArray(data)) return ajustes;
        ultimoRefresco.current = Date.now();
        const mapa = {};
        data.forEach((r) => (mapa[r.id] = { stock_total: r.stock_total, stock_ingrediente: r.stock_ingrediente }));
        // Si no cambió nada, no se vuelve a dibujar la tienda.
        setVivo((prev) => {
          const igual = data.every((r) => prev[r.id] && prev[r.id].stock_total === r.stock_total && prev[r.id].stock_ingrediente === r.stock_ingrediente);
          return igual && Object.keys(prev).length === data.length ? prev : mapa;
        });
        // Ajusta el carrito a lo que realmente hay.
        const base = {};
        productos.forEach((p) => (base[p.id] = { ...p, ...(mapa[p.id] || {}) }));
        // Un box armado que ya no existe en la base (se limpió) se considera agotado.
        extrasRef.current.forEach((p) => (base[p.id] = { ...p, ...(mapa[p.id] || { stock_total: 0, stock_ingrediente: null }) }));
        const nuevo = { ...carritoRef.current };
        let cambio = false;
        Object.entries(nuevo).forEach(([id, c]) => {
          const row = base[id];
          const max = row ? disponible(row) : 0;
          if (!row || Number(c) > max + 1e-9) {
            ajustes.push({ nombre: row ? row.nombre : "un producto", max });
            if (max > 0) nuevo[id] = redondear(max);
            else delete nuevo[id];
            cambio = true;
          }
        });
        if (cambio) {
          setCarrito(nuevo);
          const a = ajustes[0];
          setAviso(a.max > 0 ? `Actualizamos tu pedido: de ${a.nombre} quedan ${a.max}` : `${a.nombre} se agotó y lo sacamos de tu pedido`);
        }
      } catch (e) {
        // sin señal: se sigue con el stock que ya había
      } finally {
        refrescando.current = null;
      }
      return ajustes;
    })();
    return refrescando.current;
  }

  useEffect(() => {
    refrescarStock(true);
    const alVolver = () => document.visibilityState === "visible" && refrescarStock(false);
    document.addEventListener("visibilitychange", alVolver);
    window.addEventListener("focus", alVolver);
    const t = setInterval(() => document.visibilityState === "visible" && refrescarStock(false), 30000);
    return () => {
      document.removeEventListener("visibilitychange", alVolver);
      window.removeEventListener("focus", alVolver);
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Al abrir un producto o el carrito, se pide el stock otra vez.
  useEffect(() => {
    if (detalle || carritoAbierto) refrescarStock(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detalle, carritoAbierto]);

  function agregar(id, cantidad) {
    const row = porId[id];
    if (!row) return;
    setCarrito((prev) => {
      const nueva = Math.min(redondear((prev[id] || 0) + cantidad), disponible(row));
      if (nueva <= 0.0001) {
        const { [id]: _quitado, ...resto } = prev;
        return resto;
      }
      return { ...prev, [id]: nueva };
    });
  }

  function quitar(id) {
    setCarrito((prev) => {
      const { [id]: _quitado, ...resto } = prev;
      return resto;
    });
  }

  const lineas = Object.entries(carrito)
    .map(([id, cantidad]) => {
      const row = porId[id];
      if (!row) return null;
      const precio = precioPorCantidad(row, cantidad);
      return { id, row, cantidad, precio, subtotal: totalPorCantidad(row, cantidad) };
    })
    .filter(Boolean);
  const total = lineas.reduce((a, l) => a + l.subtotal, 0);
  const cantidadLineas = lineas.length;

  // Orden de categorías: primero las que se eligieron en el sistema (en ese orden), después el resto de la A a la Z.
  const ordenElegido = config.categoriasOrden || [];
  function compararCategorias(a, b) {
    const ia = ordenElegido.indexOf(a);
    const ib = ordenElegido.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.localeCompare(b);
  }

  const categorias = useMemo(() => {
    const set = new Set();
    items.forEach((i) => i.categoria && set.add(i.categoria));
    return [...set].sort(compararCategorias);
  }, [items, config.categoriasOrden]);

  const condicionesDisponibles = CONDICIONES.filter((c) => items.some((i) => (i.condiciones || []).includes(c.id)));

  const q = normalizarTexto(busqueda).trim();
  const palabras = q ? q.split(/\s+/) : [];
  const precioMostrado = (i) => (i.tipo === "variantes" ? Math.min(...i.variantes.map((v) => v.precio_venta)) : i.tipo === "peso" ? i.precio_venta / 10 : i.precio_venta);
  const pDesde = Number(String(precioDesde).replace(/\D/g, "")) || 0;
  const pHasta = Number(String(precioHasta).replace(/\D/g, "")) || 0;
  const hayFiltros = condicionesSel.length > 0 || soloStock || pDesde > 0 || pHasta > 0;
  const visibles = items
    .filter((i) => {
      if (categoria && categoria !== TODOS) {
        const col = colPorClave(categoria);
        if (col ? !enCol(col, i) : i.categoria !== categoria) return false;
      }
      if (condicionesSel.length > 0 && !condicionesSel.every((c) => (i.condiciones || []).includes(c))) return false;
      if (soloStock && !i.hayStock) return false;
      if (pDesde > 0 || pHasta > 0) {
        const pm = precioMostrado(i);
        if (pDesde > 0 && pm < pDesde) return false;
        if (pHasta > 0 && pm > pHasta) return false;
      }
      if (palabras.length === 0) return true;
      const texto = normalizarTexto(i.nombre + " " + (i.categoria || ""));
      return palabras.every((w) => texto.includes(w));
    })
    .sort((a, b) => {
      const stock = Number(b.hayStock) - Number(a.hayStock);
      if (orden === "menor") return stock || precioMostrado(a) - precioMostrado(b) || a.nombre.localeCompare(b.nombre);
      if (orden === "mayor") return stock || precioMostrado(b) - precioMostrado(a) || a.nombre.localeCompare(b.nombre);
      return stock || a.nombre.localeCompare(b.nombre);
    });

  // "Inicio" = sin categoría elegida ni búsqueda. "Todos" muestra el catálogo completo agrupado por categoría.
  // Editor visual del POS: permite cambiar entre inicio y tienda sin tocar botones.
  useEffect(() => {
    let enIframe = false;
    try { enIframe = window.parent !== window; } catch { enIframe = true; }
    if (!enIframe || new URLSearchParams(window.location.search).get("preview") !== "1") return;
    const alRecibir = (e) => {
      if (e.source === window.parent && e.data && e.data.tipo === "nz-vista" && (e.data.vista === "inicio" || e.data.vista === "tienda")) {
        setVista(e.data.vista);
        window.scrollTo({ top: 0 });
      }
    };
    window.addEventListener("message", alRecibir);
    return () => window.removeEventListener("message", alRecibir);
  }, []);
  const esInicio = vista === "inicio";
  // Botón de WhatsApp: aparece al bajar en el inicio y se esconde al subir.
  const [verWsp, setVerWsp] = useState(false);
  useEffect(() => {
    if (!esInicio) { setVerWsp(false); return; }
    let ultimo = window.scrollY;
    const alScroll = () => {
      const y = window.scrollY;
      if (y < 300) setVerWsp(false);
      else if (y > ultimo + 4) setVerWsp(true);
      else if (y < ultimo - 4) setVerWsp(false);
      ultimo = y;
    };
    window.addEventListener("scroll", alScroll, { passive: true });
    return () => window.removeEventListener("scroll", alScroll);
  }, [esInicio]);
  const bannersPrincipal = (banners || []).filter((b) => (b.zona || "principal") === "principal");
  const bannersInicio = (banners || []).filter((b) => b.zona === "inicio");
  const productosDestacados = useMemo(() => {
    const vistos = new Set();
    const lista = [];
    destacados.forEach((id) => {
      const it = items.find((i) => String(i.id) === id || (i.variantes || []).some((v) => String(v.id) === id));
      if (it && it.hayStock && !vistos.has(it.id)) {
        vistos.add(it.id);
        lista.push(it);
      }
    });
    return lista;
  }, [destacados, items]);
  const enlaceUbicacion =
    config.ubicacionLink ||
    (config.sucursal
      ? `https://www.google.com/maps?q=${config.sucursal.lat},${config.sucursal.lng}`
      : config.direccion
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(config.direccion)}`
      : "");

  function irAInicio() {
    setCategoria("");
    setBusqueda("");
    setMenuAbierto(false);
    setVista("inicio");
    window.scrollTo({ top: 0 });
  }

  // Enlaces de banners que apuntan a la propia tienda: se resuelven acá, sin recargar y sin importar el dominio.
  function abrirEnlace(e, url) {
    let x = null;
    try {
      x = urlInterna(url);
    } catch (err) {
      x = null;
    }
    if (!x) return; // externo: el enlace normal se abre en otra pestaña
    const cat = x.searchParams.get("categoria");
    const bus = x.searchParams.get("buscar");
    const prod = x.searchParams.get("producto");
    const armar = x.searchParams.get("armar") || /^\/armar-box\/?$/.test(x.pathname);
    const esHome = /^\/?$/.test(x.pathname);
    if (!cat && !bus && !prod && !armar && !esHome) return; // otra página: se abre normal
    e.preventDefault();
    if (armar) {
      setArmador(true);
      return;
    }
    if (cat || bus) {
      setCategoria(claveDesdeNombre(cat || ""));
      setBusqueda(bus || "");
      setVista("tienda");
      window.scrollTo({ top: 0 });
    } else if (!prod) {
      irAInicio();
    }
    if (prod) {
      const it = items.find((i) => String(i.id) === prod || (i.variantes || []).some((v) => String(v.id) === prod));
      if (it) setDetalle(it);
    }
  }

  function irATienda() {
    setCategoria("");
    setBusqueda("");
    setMenuAbierto(false);
    setVista("tienda");
    window.scrollTo({ top: 0 });
  }

  const enlaceInstagram = config.instagram
    ? /^https?:\/\//i.test(config.instagram.trim())
      ? config.instagram.trim()
      : `https://instagram.com/${config.instagram.trim().replace(/^@/, "").replace(/^(www\.)?instagram\.com\//i, "")}`
    : "";
  const enlaceContacto = config.whatsapp ? `https://wa.me/${config.whatsapp}?text=${encodeURIComponent(`Hola ${config.nombre}! Quería hacerles una consulta.`)}` : "";

  // Oferta de la bolsa de regalo en el carrito: solo si está activada, existe y hay stock.
  const bolsaRow = bolsaId ? porId[bolsaId] : null;
  const bolsa =
    config.bolsa && config.bolsa.activa && bolsaRow && disponible(bolsaRow) > 0
      ? { id: bolsaId, precio: Number(bolsaRow.precio_venta) || 0, foto: config.bolsa.foto || bolsaRow.foto_url || "" }
      : null;

  // Cinta superior: los mensajes elegidos en el POS (uno por renglón). Si no hay, se arma sola con envío gratis o la dirección.
  const mensajesEscalones = (config.escalones || []).map(
    (e) => e.mensaje || (e.tipo === "envio_gratis" ? `Envío gratis a domicilio desde ${money(e.desde)}` : `${textoBeneficio(e, money).replace(/^./, (c) => c.toUpperCase())} en compras desde ${money(e.desde)}`)
  );
  const mensajesCinta = [...mensajesEscalones, ...(config.cinta || [])].slice(0, 9);
  if (mensajesCinta.length === 0 && config.direccion) mensajesCinta.push(`Retiro en sucursal: ${config.direccion}`);
  // Velocidad elegida en el POS (1 lenta ... 10 rápida). El 4 es la velocidad de siempre.
  const multiplicadorCinta = [0.4, 0.6, 0.8, 1, 1.3, 1.6, 2, 2.5, 3, 4][Math.min(10, Math.max(1, config.cintaVelocidad || 4)) - 1];

  let grupos;
  if (categoria && categoria !== TODOS) {
    const colSel = colPorClave(categoria);
    grupos = [{ titulo: colSel ? colSel.nombre : categoria, icono: colSel ? colSel.icono : "", items: visibles }];
  } else if (q) {
    grupos = [{ titulo: "Resultados", items: visibles }];
  } else if (orden !== "destacados" || hayFiltros) {
    grupos = [{ titulo: "Productos", items: visibles }];
  } else {
    const mapa = {};
    visibles.filter((i) => !colecciones.some((c) => enCol(c, i))).forEach((i) => {
      const k = i.categoria || "Otros";
      (mapa[k] = mapa[k] || []).push(i);
    });
    const gruposCol = colecciones
      .map((c) => ({ titulo: c.nombre, icono: c.icono, items: visibles.filter((i) => enCol(c, i)) }))
      .filter((g) => g.items.length > 0);
    grupos = [
      ...gruposCol,
      ...Object.entries(mapa)
        .sort(([a], [b]) => (a === "Otros" ? 1 : b === "Otros" ? -1 : compararCategorias(a, b)))
        .map(([titulo, its]) => ({ titulo, items: its })),
    ];
  }

  // Bloques de la página de inicio: el orden y cuáles se ven se eligen en el POS (Tienda online).
  const ORDEN_BASE = ["destacados", "banners", "nosotros", "visitanos"];
  const cfgB = config.bloquesInicio || {};
  const ordenInicio = [...(Array.isArray(cfgB.orden) ? cfgB.orden.filter((b) => ORDEN_BASE.includes(b)) : []), ...ORDEN_BASE].filter((b, i, a) => a.indexOf(b) === i);
  const ocultos = Array.isArray(cfgB.ocultos) ? cfgB.ocultos : [];
  const bloquesInicio = {
    destacados: (
      <>
        {esInicio && productosDestacados.length > 0 && (
          <section className="mt-6 rev">
            <div className="flex items-center justify-between gap-3 mb-3">
              <h2 className="esc-tl text-lg font-bold text-[var(--verde)]"><Escalera texto={config.destacadosTitulo} /></h2>
              <button onClick={irATienda} className="btn-tienda shrink-0 h-9 px-4 rounded-full border-2 border-[var(--verde)] bg-[var(--acento)] text-[var(--sobre-acento)] text-sm font-semibold active:scale-[0.93] transition-transform">
                Ir a la tienda
              </button>
            </div>
            <CarruselFavoritos items={productosDestacados} carrito={carrito} abrir={(item) => setDetalle(item)} />
          </section>
        )}
        {esInicio && productosDestacados.length === 0 && (
          <div className="mt-6 text-center">
            <button onClick={irATienda} className="btn-tienda h-12 px-8 rounded-full border-2 border-[var(--verde)] bg-[var(--acento)] text-[var(--sobre-acento)] font-semibold">
              Ir a la tienda
            </button>
          </div>
        )}
        {esInicio && config.giftActivo && (
          <section className="mt-6 rev" data-bloque="gift_card">
            <div className="rounded-3xl border border-[var(--borde)] bg-[var(--fondo-suave)] px-4 py-4 text-center">
              <svg className="mx-auto text-[var(--verde)]" width="56" height="38" viewBox="0 0 56 38" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2" y="5" width="52" height="30" rx="5" />
                <line x1="2" y1="20" x2="54" y2="20" />
                <line x1="36" y1="5" x2="36" y2="35" />
                <path d="M36 20c-3-6-11-6-10-2s7 3 10 2Z" fill="currentColor" />
                <path d="M36 20c3-6 11-6 10-2s-7 3-10 2Z" fill="currentColor" />
              </svg>
              <h2 className="esc-tl text-lg font-bold text-[var(--verde)] mt-2">{config.giftTextos.titulo}</h2>
              <p className="text-sm text-[var(--tinta-suave)] leading-snug mt-1 max-w-xs mx-auto">{config.giftTextos.texto}</p>
              <a href="/regalar" className="btn-tienda inline-block mt-3 leading-[2.75rem] h-11 px-7 rounded-full border-2 border-[var(--verde)] bg-[var(--acento)] text-[var(--sobre-acento)] font-semibold">
                {config.giftTextos.boton} →
              </a>
            </div>
          </section>
        )}
      </>
    ),
    banners: (
      <>
        {esInicio && bannersInicio.length > 0 && <div className="rev"><Banners banners={bannersInicio} sinBienvenida onEnlace={abrirEnlace} /></div>}
      </>
    ),
    nosotros: (
      <>
        {esInicio && config.nosotros && config.nosotros.activo && (config.nosotros.texto || config.nosotros.foto || config.nosotros.subtitulo) && (
          <Nosotros datos={config.nosotros} />
        )}
      </>
    ),
    visitanos: (
      <>
        {esInicio && (config.direccion || enlaceUbicacion || enlaceContacto || enlaceInstagram) && (
          <section className="mt-10 text-center text-[var(--verde)] rev">
            <h2 className="esc-tl text-xl font-extrabold"><Escalera texto="Visitá nuestra tienda" /></h2>
            {config.direccion && <p className="text-base font-semibold mt-1">{config.direccion}</p>}
            {enlaceUbicacion && (
              <a
                href={enlaceUbicacion}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-tienda mt-4 inline-flex items-center gap-2 h-11 px-5 rounded-full border-2 border-[var(--verde)] bg-[var(--acento)] text-[var(--sobre-acento)] text-sm font-semibold active:scale-[0.93] transition-transform"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
                  <circle cx="12" cy="10" r="3" />
                </svg>
                Cómo llegar
              </a>
            )}
            {(enlaceInstagram || enlaceContacto) && (
              <div className="mt-5 flex items-center justify-center gap-5">
                {enlaceInstagram && (
                  <a href={enlaceInstagram} target="_blank" rel="noopener noreferrer" aria-label="Instagram" className="active:scale-90 transition-transform">
                    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="2" y="2" width="20" height="20" rx="5" />
                      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
                    </svg>
                  </a>
                )}
                {enlaceContacto && (
                  <a href={enlaceContacto} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp" className="active:scale-90 transition-transform">
                    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21" />
                      <path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1" />
                    </svg>
                  </a>
                )}
              </div>
            )}
          </section>
        )}
      </>
    ),
  };

  return (
    <div className="min-h-screen pb-28 bg-[var(--fondo)]">
      {mensajesCinta.length > 0 && (
        <div className="bg-[var(--verde)] text-white text-xs font-medium py-2 overflow-hidden whitespace-nowrap">
          <CintaMensajes mensajes={mensajesCinta} pausaMs={Math.round(Math.min(7000, Math.max(1800, 3600 / multiplicadorCinta)))} />
        </div>
      )}

      <div className={`cab-tienda ${esInicio && !ocultos.includes("banner") && bannersPrincipal.length > 0 ? "cab-sobre-banner " : ""}max-w-5xl mx-auto px-4 md:max-w-none md:px-10`}>
        <div className="cab-grid grid grid-cols-[44px_1fr_44px] md:grid-cols-[1fr_auto_1fr] items-center py-3">
          <div className="flex items-center">
            <button
              onClick={() => setMenuAbierto(true)}
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--verde)] md:hidden"
              aria-label="Abrir menú"
            >
              <IconoMenu />
            </button>
            {/* En computadora no hay menú hamburguesa: se ven los títulos directamente. */}
            <nav className="hidden md:flex items-center gap-8 text-[var(--verde)] font-semibold">
              <button onClick={irAInicio} className="hover:opacity-70 transition-opacity">Inicio</button>
              <button onClick={irATienda} className="hover:opacity-70 transition-opacity">Productos</button>
              {enlaceContacto ? (
                <a href={enlaceContacto} target="_blank" rel="noopener noreferrer" className="hover:opacity-70 transition-opacity">Contacto</a>
              ) : null}
            </nav>
          </div>
          <button onClick={irAInicio} aria-label="Ir al inicio" className="justify-self-center">
            {config.logo ? (
              <img src={config.logo} alt={config.nombre} className="cab-logo h-11 w-auto max-w-[200px] object-contain" />
            ) : (
              <h1 className="text-2xl font-extrabold text-[var(--verde)] tracking-tight">{config.nombre}</h1>
            )}
          </button>
          <button
            onClick={() => setCarritoAbierto(true)}
            className="relative w-11 h-11 rounded-full text-[var(--verde)] flex items-center justify-center justify-self-end"
            aria-label="Ver pedido"
          >
            <IconoCarrito className="w-7 h-7" />
            {cantidadLineas > 0 && (
              <span key={cantidadLineas} className="salto absolute top-0 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-[var(--acento)] text-[var(--sobre-acento)] text-xs font-bold flex items-center justify-center">
                {cantidadLineas}
              </span>
            )}
          </button>
        </div>
      </div>

      {!esInicio && (
      <div className="sticky top-0 z-30 bg-[var(--fondo)]">
        <div className="max-w-5xl mx-auto px-4 pt-2 pb-2">
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--verde)]">
              <IconoLupa />
            </span>
            <input
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar productos…"
              className="buscador-tienda w-full h-12 pl-12 pr-4 rounded-full bg-transparent border-2 border-[var(--verde)] text-[var(--verde)] font-semibold placeholder:text-[var(--verde)] placeholder:opacity-70 placeholder:font-medium outline-none text-base"
            />
          </div>
        </div>
      </div>
      )}

      {esInicio && !ocultos.includes("banner") && (
        <div className="banner-principal px-4 md:px-0" data-bloque="banner">
          <Banners banners={bannersPrincipal} nombre={config.nombre} bienvenida={config.bienvenida} grande onEnlace={abrirEnlace} />
        </div>
      )}
      {esInicio && (
        <div className="px-4 mt-3 text-center">
          <button onClick={irATienda} className="btn-tienda w-full max-w-sm h-12 rounded-full border-2 border-[var(--verde)] bg-[var(--acento)] text-[var(--sobre-acento)] font-bold text-base active:scale-[0.97] transition-transform">
            Ir a la tienda
          </button>
        </div>
      )}

      <main className="max-w-5xl mx-auto px-4">
        {!esInicio && categorias.length > 0 && (
          <FilaCategorias>
            {colecciones.map((c) => (
              <CirculoCategoria key={claveCol(c)} nombre={c.nombre} icono={c.icono} activo={categoria === claveCol(c)} onClick={() => setCategoria(claveCol(c))} />
            ))}
            <CirculoCategoria nombre="Todos" activo={!categoria || categoria === TODOS} onClick={() => setCategoria(TODOS)} />
            {categorias.map((c) => (
              <CirculoCategoria key={c} nombre={c} activo={categoria === c} onClick={() => setCategoria(c)} />
            ))}
          </FilaCategorias>
        )}
        {!esInicio && (
          <div className="flex items-center gap-2 mt-3 mb-1">
            <button onClick={() => setPanel("orden")} className="chip-tienda flex-1 h-11 rounded-full border-2 border-[var(--verde)] text-[var(--verde)] text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.97] transition-transform">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" /></svg>
              Ordenar
            </button>
            <button onClick={() => { setSeccion("caract"); setPanel("filtrar"); }} className="chip-tienda flex-1 h-11 rounded-full border-2 border-[var(--verde)] text-[var(--verde)] text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.97] transition-transform">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4-2v-4L3 5Z" /></svg>
              Filtrar{hayFiltros ? ` (${condicionesSel.length + (soloStock ? 1 : 0) + (pDesde > 0 || pHasta > 0 ? 1 : 0)})` : ""}
            </button>
          </div>
        )}
        {!esInicio && (
          <p className="text-xs text-[var(--tinta-suave)] mb-1">{visibles.length} {visibles.length === 1 ? "producto" : "productos"}</p>
        )}

        {esInicio && giftAviso && (
          <div className="mt-4 rounded-2xl bg-[var(--verde-claro)] px-4 py-3 text-sm text-[var(--verde)] font-semibold text-center">
            🎁 Tu gift card ···{giftAviso.slice(-4)} está lista. Armá tu pedido y la aplicás al finalizar (ya te dejamos el código cargado).
          </div>
        )}

        {esInicio && config.armador && !ocultos.includes("armar_box") && (
          <section className="mt-6 rev" data-bloque="armar_box">
            <div className="rounded-3xl border border-[var(--borde)] bg-[var(--fondo-suave)] px-4 py-3.5 text-center">
              <svg className="mx-auto text-[var(--verde)]" width="40" height="40" viewBox="0 0 56 56" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="28" cy="28" r="26" />
                <circle cx="28" cy="28" r="9" />
                <line x1="22.7" y1="20.7" x2="13.9" y2="8.6" />
                <line x1="33.3" y1="20.7" x2="42.1" y2="8.6" />
                <line x1="36.6" y1="30.8" x2="50.8" y2="35.4" />
                <line x1="28.0" y1="37.0" x2="28.0" y2="52.0" />
                <line x1="19.4" y1="30.8" x2="5.2" y2="35.4" />
              </svg>
              <h2 className="esc-tl text-lg font-bold text-[var(--verde)] mt-1"><Escalera texto={(config.armadorTextos && config.armadorTextos.titulo) || "Armá tu propio box"} /></h2>
              <p className="text-sm text-[var(--tinta-suave)] leading-snug mt-1 max-w-xs mx-auto">
                {(config.armadorTextos && config.armadorTextos.texto) || "Elegí vos qué lleva cada espacio de la bandeja. Ideal para regalar o para darte un gusto."}
              </p>
              <button onClick={() => setArmador(true)} className="btn-tienda mt-3 h-11 px-7 rounded-full border-2 border-[var(--verde)] bg-[var(--acento)] text-[var(--sobre-acento)] font-semibold active:scale-[0.93] transition-transform">
                {(config.armadorTextos && config.armadorTextos.boton) || "Armar mi box"}
              </button>
            </div>
          </section>
        )}

        {esInicio && colecciones.map((c) => {
          const its = items.filter((i) => enCol(c, i));
          if (its.length === 0) return null;
          return (
            <section key={claveCol(c)} className="mt-6 rev" data-bloque="coleccion">
              <div className="flex items-center justify-between gap-3 mb-3">
                <h2 className="esc-tl text-lg font-bold text-[var(--verde)] flex items-center gap-2">
                  {c.icono === "pino" && <IconoPino className="w-6 h-6 shrink-0" />}
                  <Escalera texto={c.nombre} />
                </h2>
                <button onClick={() => { irATienda(); setCategoria(claveCol(c)); }} className="btn-tienda shrink-0 h-9 px-4 rounded-full border-2 border-[var(--verde)] bg-[var(--acento)] text-[var(--sobre-acento)] text-sm font-semibold active:scale-[0.93] transition-transform">
                  Ver todo
                </button>
              </div>
              <CarruselFavoritos items={its.slice(0, 12)} carrito={carrito} abrir={(item) => setDetalle(item)} />
            </section>
          );
        })}

        {ordenInicio.filter((b) => !ocultos.includes(b)).map((b) => (
          <div key={b} data-bloque={b}>{bloquesInicio[b]}</div>
        ))}

        {hayError && (
          <p className="my-6 text-center text-sm text-[var(--tinta-suave)]">
            No pudimos cargar los productos en este momento. Probá de nuevo en unos minutos.
          </p>
        )}

        {!esInicio && grupos.map((g) =>
          g.items.length === 0 ? null : (
            <section key={g.titulo} className="mt-6">
              <h2 className="esc-tl text-lg font-bold text-[var(--verde)] mb-3 flex items-center gap-2">{g.icono === "pino" && <IconoPino className="w-6 h-6 shrink-0" />}<Escalera texto={g.titulo} /></h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-5 gap-y-7">
                {g.items.map((item, i) => (
                  <div key={item.id} className="casc flex" style={{ animationDelay: `${Math.min(i, 8) * 60}ms` }}>
                    <Tarjeta item={item} carrito={carrito} abrir={() => setDetalle(item)} variante={i} />
                  </div>
                ))}
              </div>
            </section>
          )
        )}
        {!hayError && !esInicio && visibles.length === 0 && (
          <p className="my-10 text-center text-[var(--tinta-suave)]">No encontramos productos con esa búsqueda.</p>
        )}

        {!esInicio && (
          <footer className="mt-12 mb-4 text-center text-xs text-[var(--tinta-suave)] space-y-1">
            {config.direccion && <p>Retiro en sucursal: {config.direccion}</p>}
            {config.horario && <p>{config.horario}</p>}
          </footer>
        )}
        {(config.paginas || []).length > 0 && (
          <nav className="mt-10 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm font-semibold text-[var(--verde)]" aria-label="Información">
            {config.paginas.map((pg) => (
              <a key={pg.slug} href={`/info/${pg.slug}`} className="underline underline-offset-4">{pg.titulo}</a>
            ))}
          </nav>
        )}
        <NewsletterCaja />
        <div className="logo-final mt-12 mb-8 flex flex-col items-center text-center">
          {config.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={config.logo} alt={config.nombre} className="h-36 w-auto max-w-[85%] object-contain" />
          ) : (
            <span className="text-5xl font-extrabold text-[var(--verde)]">{config.nombre}</span>
          )}
          <span className="mt-3 text-sm font-semibold tracking-[0.1em] text-[var(--verde)]">© {new Date().getFullYear()} Nuez Co</span>
        </div>
      </main>

      {cantidadLineas > 0 && !carritoAbierto && !detalle && (
        <div className="fixed bottom-0 inset-x-0 z-40 p-3 bg-gradient-to-t from-[var(--fondo)] via-[var(--fondo)] to-transparent">
          <button
            onClick={() => setCarritoAbierto(true)}
            className="btn-tienda max-w-5xl mx-auto w-full h-14 rounded-2xl bg-[var(--acento)] text-[var(--sobre-acento)] flex items-center justify-between px-5 shadow-lg active:scale-[0.99]"
          >
            <span className="font-semibold">
              Ver pedido ({cantidadLineas} {cantidadLineas === 1 ? "producto" : "productos"})
            </span>
            <span className="font-bold">{money(total)}</span>
          </button>
        </div>
      )}

      {enlaceContacto && esInicio && !carritoAbierto && !detalle && (
        <a
          href={enlaceContacto}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Escribinos por WhatsApp"
          className={`fixed right-4 z-30 h-14 w-14 rounded-full bg-[var(--verde)] text-white flex items-center justify-center shadow-lg active:scale-90 transition-all duration-300 ${cantidadLineas > 0 ? "bottom-36" : "bottom-16"} ${verWsp ? "opacity-100 translate-y-0" : "opacity-0 translate-y-6 pointer-events-none"}`}
          tabIndex={verWsp ? 0 : -1}
        >
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21" />
            <path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1" />
          </svg>
        </a>
      )}

      {aviso && (
        <div className="fixed top-4 inset-x-0 z-[70] flex justify-center px-4 pointer-events-none">
          <div className="bg-[var(--tinta)] text-white text-sm font-medium rounded-full px-5 py-2.5 shadow-lg">{aviso}</div>
        </div>
      )}

      {panel && !esInicio && (
        <div className="fixed inset-0 z-[55]" onClick={() => setPanel("")}>
          <div className="absolute inset-0 bg-black/40 fundir" />
          <div className="absolute left-0 right-0 bottom-0 mx-auto max-w-lg max-h-[85vh] overflow-y-auto overscroll-contain rounded-t-3xl bg-[var(--fondo)] shadow-xl p-5 pb-6" style={{ animation: "subir 0.28s cubic-bezier(0.2,0.7,0.2,1) both" }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-lg font-extrabold text-[var(--verde)]">{panel === "orden" ? "Ordenar por" : "Filtrar"}</h2>
              <button onClick={() => setPanel("")} className="w-10 h-10 rounded-full text-lg text-[var(--verde)]" aria-label="Cerrar">✕</button>
            </div>
            {panel === "orden" && (
              <div>
                {[["destacados", "Como los mostramos (por categoría)"], ["az", "Nombre de la A a la Z"], ["menor", "Menor precio"], ["mayor", "Mayor precio"]].map(([k, t]) => (
                  <button key={k} onClick={() => { setOrden(k); setPanel(""); }} className="w-full text-left flex items-center justify-between py-3.5 border-b border-[var(--borde)] text-[var(--verde)] font-semibold">
                    <span>{t}</span>
                    <span className={`w-5 h-5 rounded-full border-2 border-[var(--verde)] ${orden === k ? "bg-[var(--acento)]" : ""}`} />
                  </button>
                ))}
              </div>
            )}
            {panel === "filtrar" && (
              <div className="text-[var(--verde)]">
                {(() => {
                  const cab = (id, titulo, resumen) => (
                    <button onClick={() => setSeccion((v) => (v === id ? "" : id))} className="w-full flex items-center justify-between py-3.5 text-left" aria-expanded={seccion === id}>
                      <span className="text-sm font-extrabold tracking-wide">{titulo}{resumen ? <span className="font-semibold opacity-70 normal-case tracking-normal"> · {resumen}</span> : null}</span>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: seccion === id ? "rotate(180deg)" : "none", transition: "transform .2s" }}><path d="m6 9 6 6 6-6" /></svg>
                    </button>
                  );
                  const nombresCond = condicionesDisponibles.filter((c) => condicionesSel.includes(c.id)).map((c) => c.nombre).join(", ");
                  return (
                    <>
                      <div className="border-b border-[var(--borde)]">
                        {cab("categoria", "CATEGORÍA", categoria && categoria !== TODOS ? (colPorClave(categoria) || {}).nombre || categoria : "")}
                        {seccion === "categoria" && (
                          <div className="pb-2">
                            {[TODOS, ...colecciones.map(claveCol), ...categorias].map((c) => {
                              const act = c === TODOS ? !categoria || categoria === TODOS : categoria === c;
                              return (
                                <button key={c} onClick={() => setCategoria(c)} className="w-full text-left flex items-center justify-between py-2.5 font-semibold">
                                  <span>{c === TODOS ? "Todas" : (colPorClave(c) || {}).nombre || c}</span>
                                  <span className={`w-5 h-5 rounded-full border-2 border-[var(--verde)] ${act ? "bg-[var(--acento)]" : ""}`} />
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      {condicionesDisponibles.length > 0 && (
                        <div className="border-b border-[var(--borde)]">
                          {cab("caract", "CARACTERÍSTICAS", nombresCond)}
                          {seccion === "caract" && (
                            <div className="pb-2">
                              {condicionesDisponibles.map((c) => {
                                const act = condicionesSel.includes(c.id);
                                return (
                                  <button key={c.id} onClick={() => setCondicionesSel((prev) => (prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]))} className="w-full text-left flex items-center justify-between py-2.5 font-semibold" aria-pressed={act}>
                                    <span>{c.nombre}</span>
                                    <span className={`w-5 h-5 rounded-md border-2 border-[var(--verde)] ${act ? "bg-[var(--acento)]" : ""}`} />
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="border-b border-[var(--borde)]">
                        <button onClick={() => setSoloStock((v) => !v)} className="w-full flex items-center justify-between py-3.5 text-left" aria-pressed={soloStock}>
                          <span className="text-sm font-extrabold tracking-wide">SOLO CON STOCK</span>
                          <span className={`w-5 h-5 rounded-md border-2 border-[var(--verde)] ${soloStock ? "bg-[var(--acento)]" : ""}`} />
                        </button>
                      </div>
                      <div className="border-b border-[var(--borde)] mb-5">
                        {cab("precio", "PRECIO", pDesde > 0 || pHasta > 0 ? `${pDesde > 0 ? "desde " + money(pDesde) : ""}${pDesde > 0 && pHasta > 0 ? " " : ""}${pHasta > 0 ? "hasta " + money(pHasta) : ""}` : "")}
                        {seccion === "precio" && (
                          <div className="flex gap-2 pb-3">
                            <input value={precioDesde} onChange={(e) => setPrecioDesde(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder="Desde $" className="w-1/2 h-11 px-4 rounded-full border-2 border-[var(--verde)] bg-transparent outline-none text-base" />
                            <input value={precioHasta} onChange={(e) => setPrecioHasta(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder="Hasta $" className="w-1/2 h-11 px-4 rounded-full border-2 border-[var(--verde)] bg-transparent outline-none text-base" />
                          </div>
                        )}
                      </div>
                    </>
                  );
                })()}
                <div className="flex gap-2">
                  <button onClick={() => { setCondicionesSel([]); setSoloStock(false); setPrecioDesde(""); setPrecioHasta(""); setCategoria(TODOS); }} className="flex-1 h-12 rounded-full border-2 border-[var(--verde)] font-bold">Limpiar</button>
                  <button onClick={() => setPanel("")} className="btn-tienda flex-[2] h-12 rounded-full border-2 border-[var(--verde)] bg-[var(--acento)] text-[var(--sobre-acento)] font-bold">Ver {visibles.length} {visibles.length === 1 ? "producto" : "productos"}</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {menuAbierto && (
        <div className="fixed inset-0 z-[55]" onClick={() => setMenuAbierto(false)}>
          <div className="absolute inset-0 bg-black/40 fundir" />
          <nav className="deslizar-izq absolute left-0 top-0 bottom-0 w-72 max-w-[80%] bg-[var(--fondo)] shadow-xl p-5 flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              {config.logo ? <img src={config.logo} alt={config.nombre} className="h-9 w-auto max-w-[160px] object-contain" /> : <span className="text-xl font-extrabold text-[var(--verde)]">{config.nombre}</span>}
              <button onClick={() => setMenuAbierto(false)} className="w-10 h-10 rounded-full text-lg text-[var(--verde)]" aria-label="Cerrar menú">
                ✕
              </button>
            </div>
            <button onClick={irAInicio} className="text-left text-lg font-semibold py-4 linea-menu text-[var(--verde)]">
              Inicio
            </button>
            <button onClick={irATienda} className="text-left text-lg font-semibold py-4 linea-menu text-[var(--verde)]">
              Productos
            </button>
            {(config.paginas || []).map((pg) => (
              <a key={pg.slug} href={`/info/${pg.slug}`} className="text-lg font-semibold py-4 linea-menu text-[var(--verde)]">
                {pg.titulo}
              </a>
            ))}
            {config.giftActivo && (
              <a href="/regalar" onClick={() => setMenuAbierto(false)} className="text-lg font-semibold py-4 linea-menu text-[var(--verde)]">
                {config.giftTextos.menu}
              </a>
            )}
            {enlaceContacto ? (
              <a href={enlaceContacto} target="_blank" rel="noopener noreferrer" onClick={() => setMenuAbierto(false)} className="text-lg font-semibold py-4 linea-menu text-[var(--verde)]">
                Contactanos por WhatsApp
              </a>
            ) : (
              <span className="text-lg font-semibold py-4 linea-menu text-[var(--verde)] opacity-50">Contactanos por WhatsApp</span>
            )}
          </nav>
        </div>
      )}

      {armador && <ArmadorBox cerrar={() => setArmador(false)} alAgregar={agregarBox} mostrador={mostrador} />}

      {detalle && (
        <Detalle
          item={items.find((i) => i.id === detalle.id) || detalle}
          porId={porId}
          carrito={carrito}
          cerrar={() => setDetalle(null)}
          onAgregar={(id, cantidad) => {
            agregar(id, cantidad);
            setDetalle(null);
            setAviso("Agregado al carrito ✓");
          }}
        />
      )}

      {carritoAbierto && (
        <Pedido
          bolsa={bolsa}
          lineas={lineas}
          total={total}
          config={config}
          agregar={agregar}
          quitar={quitar}
          vaciar={() => setCarrito({})}
          refrescarStock={() => refrescarStock(true)}
          cerrar={() => setCarritoAbierto(false)}
        />
      )}
    </div>
  );
}

function Nosotros({ datos }) {
  const [abierto, setAbierto] = useState(false);
  const largo = (datos.texto || "").length > 140 || (datos.texto || "").includes("\n");
  return (
    <section className="mt-6 rev md:max-w-3xl md:mx-auto">
      <h2 className="esc-tl text-lg font-bold text-[var(--verde)] mb-3"><Escalera texto={datos.titulo} /></h2>
      <div className="rounded-2xl overflow-hidden bg-[var(--fondo-suave)]">
        {datos.foto && (
          <div className="overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={datos.foto} alt={datos.subtitulo || datos.titulo} loading="lazy" decoding="async" className="zoom-lento w-full max-h-80 object-cover" />
          </div>
        )}
        <div className="p-5 text-[var(--verde)] rev">
          {datos.subtitulo && <h3 className="esc-tl text-xl font-extrabold leading-snug"><Escalera texto={datos.subtitulo} /></h3>}
          {datos.texto && (
            <p className={`txt-desc esc-tl text-sm mt-2 leading-relaxed whitespace-pre-line opacity-90 ${abierto ? "" : "line-clamp-3"}`}><Escalera texto={datos.texto} activo={!abierto} /></p>
          )}
          {datos.texto && largo && (
            <button onClick={() => setAbierto(!abierto)} className="mt-3 h-10 px-5 rounded-full border-2 border-[var(--verde)] text-sm font-semibold" aria-expanded={abierto}>
              {abierto ? "Leer menos" : "Leer más"}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

// Fila de categorías que se desliza de costado. En computadora suma flechas ‹ › (con el mouse no se puede deslizar).
// Condiciones del producto. En la tarjeta: íconos sutiles (color de la tienda, medio transparentes) centrados abajo de la foto.
// En la ficha del producto: logos más grandes abajo a la izquierda de la foto.
function LogosCondiciones({ condiciones, grande }) {
  const lista = CONDICIONES.filter((c) => (condiciones || []).includes(c.id));
  if (lista.length === 0) return null;
  return (
    <div
      className={`absolute flex items-center gap-2 pointer-events-none ${grande ? "left-4 bottom-3" : "inset-x-0 bottom-0 justify-center"}`}
      style={{ opacity: 0.6, color: "var(--verde)" }}
    >
      {lista.map((c) =>
        c.mascara ? (
          <span
            key={c.id}
            role="img"
            aria-label={c.nombre}
            title={c.nombre}
            style={{
              display: "inline-block",
              height: (grande ? 46 : 24) * c.alto,
              width: (grande ? 46 : 24) * c.alto,
              backgroundColor: "currentColor",
              WebkitMaskImage: `url(${c.mascara})`,
              maskImage: `url(${c.mascara})`,
              WebkitMaskRepeat: "no-repeat",
              maskRepeat: "no-repeat",
              WebkitMaskSize: "contain",
              maskSize: "contain",
              WebkitMaskPosition: "center",
              maskPosition: "center",
            }}
          />
        ) : grande ? null : (
          <span key={c.id} className="text-[8px] font-semibold uppercase tracking-wide leading-[1.1] max-w-[58px]">
            {c.nombre}
          </span>
        )
      )}
    </div>
  );
}

function FilaCategorias({ children }) {
  const fila = useRef(null);
  const [puedeIzq, setPuedeIzq] = useState(false);
  const [puedeDer, setPuedeDer] = useState(false);

  function medir() {
    const el = fila.current;
    if (!el) return;
    setPuedeIzq(el.scrollLeft > 2);
    setPuedeDer(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }

  useEffect(() => {
    medir();
    window.addEventListener("resize", medir);
    return () => window.removeEventListener("resize", medir);
  }, []);

  const mover = (dir) => fila.current && fila.current.scrollBy({ left: dir * fila.current.clientWidth * 0.7, behavior: "smooth" });
  const flecha =
    "hidden absolute top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full border-2 border-[var(--verde)] bg-[var(--fondo)] text-[var(--verde)] text-2xl leading-none items-center justify-center hover:bg-[var(--acento)] transition-colors";

  return (
    <div className="relative mt-3">
      <div ref={fila} onScroll={medir} className="flex gap-2.5 overflow-x-auto sin-barra -mx-4 px-4 pb-1 md:mx-12 md:px-0">
        {children}
      </div>
      {puedeIzq && (
        <button onClick={() => mover(-1)} aria-label="Categorías anteriores" className={flecha + " md:flex left-0"}>
          ‹
        </button>
      )}
      {puedeDer && (
        <button onClick={() => mover(1)} aria-label="Más categorías" className={flecha + " md:flex right-0"}>
          ›
        </button>
      )}
    </div>
  );
}

function IconoPino({ className = "w-5 h-5" }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2.5 7.5 9h2.2L5.5 14.5h3L4 20h16l-4.5-5.5h3L14.3 9h2.2L12 2.5Z" />
      <path d="M12 20v2" />
    </svg>
  );
}

function CirculoCategoria({ nombre, activo, onClick, icono }) {
  const ref = useRef(null);
  useEffect(() => {
    if (activo && ref.current) ref.current.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [activo]);
  return (
    <button
      ref={ref}
      onClick={onClick}
      className={`chip-tienda shrink-0 h-11 px-5 rounded-full border-2 border-[var(--verde)] font-extrabold text-[15px] whitespace-nowrap transition-colors ${
        activo ? "bg-[var(--acento)] text-[var(--sobre-acento)]" : "bg-transparent text-[var(--verde)]"
      }`}
    >
      {icono === "pino" && <IconoPino className="w-5 h-5 mr-1.5 -ml-1 inline-block align-[-3px]" />}
      {nombre}
    </button>
  );
}

function Banners({ banners, nombre, bienvenida, sinBienvenida, grande, onEnlace }) {
  const contenedor = useRef(null);
  const [actual, setActual] = useState(0);
  const pausaHasta = useRef(0);

  useEffect(() => {
    if (!banners || banners.length < 2) return;
    const t = setInterval(() => {
      const el = contenedor.current;
      if (!el || Date.now() < pausaHasta.current) return;
      const siguiente = (Math.round(el.scrollLeft / el.clientWidth) + 1) % banners.length;
      el.scrollTo({ left: siguiente * el.clientWidth, behavior: "smooth" });
    }, 3000);
    return () => clearInterval(t);
  }, [banners]);

  if (!banners || banners.length === 0) {
    if (sinBienvenida) return null;
    return (
      <div className="mt-4 rounded-2xl bg-[var(--verde-claro)] px-5 py-7 text-center">
        <p className="text-xl font-bold text-[var(--verde)]">Bienvenido a {nombre}</p>
        <p className="txt-desc esc-tl text-sm text-[var(--tinta-suave)] mt-1"><Escalera texto={bienvenida || "Elegí tus productos y cerrá el pedido por WhatsApp."} /></p>
      </div>
    );
  }

  // Si todos los banners tienen imagen ancha para computadora, en la compu se muestran a lo ancho.
  const ancho = banners.every((b) => b.imagen_escritorio_url);

  return (
    <div className={`${grande ? "bn-caja " : ""}mt-4 ${ancho ? "md:mt-0 md:max-w-none" : grande ? "md:max-w-[460px]" : "md:max-w-2xl"} md:mx-auto`}>
      <div
        ref={contenedor}
        onScroll={(e) => setActual(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
        onTouchStart={() => (pausaHasta.current = Date.now() + 6000)}
        className={`${grande ? "bn-pista " : ""}flex overflow-x-auto snap-x snap-mandatory sin-barra rounded-2xl ${ancho && grande ? "md:rounded-none" : ""} ${grande ? "encoge" : ""}`}
      >
        {banners.map((b, idx) => {
          const img = (
            <img
              src={b.imagen_url}
              alt={b.titulo || "Promoción"}
              loading={idx === 0 ? "eager" : "lazy"}
              decoding="async"
              className="w-full h-full object-cover"
            />
          );
          // Cada banner usa su propia imagen ancha en la compu si la tiene (aunque otro banner no la tenga todavía).
          const imagen = b.imagen_escritorio_url ? (
            <picture>
              <source media="(min-width: 768px)" srcSet={b.imagen_escritorio_url} />
              {img}
            </picture>
          ) : (
            img
          );
          return (
            <div key={b.id} className={`${grande ? "bn-slide " : ""}snap-center shrink-0 w-full bg-[var(--fondo-suave)] ${grande ? "aspect-[4/5]" : "aspect-[3/2]"} ${ancho ? "md:aspect-[12/5]" : ""}`}>
              {b.enlace ? (
                <a
                  href={normalizarEnlace(b.enlace)}
                  target={esExterno(b.enlace) ? "_blank" : undefined}
                  rel={esExterno(b.enlace) ? "noopener noreferrer" : undefined}
                  onClick={(e) => onEnlace && onEnlace(e, b.enlace)}
                  className="block w-full h-full"
                >
                  {imagen}
                </a>
              ) : (
                imagen
              )}
            </div>
          );
        })}
      </div>
      {banners.length > 1 && (
        <div className="flex justify-center gap-1.5 mt-2">
          {banners.map((b, idx) => (
            <span key={b.id} className={`h-1.5 rounded-full transition-all ${idx === actual ? "w-4 bg-[var(--verde)]" : "w-1.5 bg-[var(--borde)]"}`} />
          ))}
        </div>
      )}
    </div>
  );
}

// Carrusel de favoritos "sin fin": el producto del medio se agranda, los de los costados se achican,
// avanza solo uno a uno y el último se conecta con el primero. Se frena si la persona lo toca.
function CarruselFavoritos({ items, carrito, abrir }) {
  const n = items.length;
  const veces = n >= 2 ? Math.ceil(7 / n) : 1; // con pocos productos se repiten para que el giro se vea continuo
  const lista = [];
  for (let k = 0; k < veces; k++) items.forEach((it) => lista.push(it));
  const m = lista.length;
  const [indice, setIndice] = useState(0);
  const pausaHasta = useRef(0);
  const inicioX = useRef(null);

  useEffect(() => {
    if (m < 2) return;
    // Avanza siempre (también con el ahorro de batería / "quitar animaciones" del celular): es un movimiento suave y corto.
    const t = setInterval(() => {
      if (document.hidden || Date.now() < pausaHasta.current) return;
      setIndice((i) => (i + 1) % m);
    }, 2500);
    return () => clearInterval(t);
  }, [m]);

  const frenar = () => (pausaHasta.current = Date.now() + 6000);
  const mover = (delta) => setIndice((i) => (i + delta + m) % m);

  if (m === 1) {
    return (
      <div className="flex justify-center">
        <div className="w-44 flex">
          <Tarjeta item={items[0]} carrito={carrito} abrir={() => abrir(items[0])} />
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative -mx-4 overflow-hidden py-5"
      onPointerEnter={(e) => e.pointerType === "mouse" && frenar()}
      onPointerMove={(e) => e.pointerType === "mouse" && frenar()}
      onTouchStart={(e) => {
        frenar();
        inicioX.current = e.touches[0].clientX;
      }}
      onTouchEnd={(e) => {
        if (inicioX.current === null) return;
        const dx = e.changedTouches[0].clientX - inicioX.current;
        inicioX.current = null;
        if (Math.abs(dx) > 40) mover(dx < 0 ? 1 : -1);
      }}
      style={{ touchAction: "pan-y" }}
    >
      {/* Flechas: solo en computadora (con el mouse no se puede deslizar) */}
      <button
        onClick={() => {
          frenar();
          mover(-1);
        }}
        aria-label="Anterior"
        className="hidden md:flex absolute left-6 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full border-2 border-[var(--verde)] bg-[var(--fondo)] text-[var(--verde)] text-2xl leading-none items-center justify-center hover:bg-[var(--acento)] transition-colors"
      >
        ‹
      </button>
      <button
        onClick={() => {
          frenar();
          mover(1);
        }}
        aria-label="Siguiente"
        className="hidden md:flex absolute right-6 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full border-2 border-[var(--verde)] bg-[var(--fondo)] text-[var(--verde)] text-2xl leading-none items-center justify-center hover:bg-[var(--acento)] transition-colors"
      >
        ›
      </button>
      {/* copia invisible: da el alto al carrusel */}
      <div className="invisible w-40 mx-auto pointer-events-none" aria-hidden="true">
        <Tarjeta item={items[0]} carrito={carrito} abrir={() => {}} />
      </div>
      {lista.map((item, i) => {
        let d = (((i - indice) % m) + m) % m;
        if (d > m / 2) d -= m;
        const visible = Math.abs(d) <= 2;
        const centro = d === 0;
        return (
          <div
            key={i}
            className="absolute top-5 flex"
            style={{
              left: "50%",
              width: 160,
              marginLeft: -80,
              transform: `translateX(${d * 178}px) scale(${centro ? 1.08 : 0.82})`,
              opacity: visible ? (centro ? 1 : 0.85) : 0,
              zIndex: 10 - Math.abs(d),
              pointerEvents: visible ? "auto" : "none",
              transition: "transform 0.6s cubic-bezier(0.22, 0.8, 0.3, 1), opacity 0.45s ease",
              willChange: "transform, opacity",
            }}
          >
            <Tarjeta item={item} carrito={carrito} abrir={() => (centro ? abrir(item) : (frenar(), setIndice(i)))} variante={i} />
          </div>
        );
      })}
    </div>
  );
}

// Cuánto se ahorra comprando el combo en vez de llevar cada producto por separado.
function ahorroDeCombo(row) {
  if (!row || !row.es_combo || !Array.isArray(row.combo_detalle)) return { separado: 0, ahorro: 0 };
  const separado = Math.round(row.combo_detalle.reduce((a, c) => a + (Number(c.precio) || 0) * (Number(c.cantidad) || 0), 0));
  const ahorro = separado - Math.round(Number(row.precio_venta) || 0);
  return { separado, ahorro: ahorro > 0 ? ahorro : 0 };
}

function Tarjeta({ item, carrito, abrir, variante = 0 }) {
  const [avisoAbierto, setAvisoAbierto] = useState(false);
  const combo = ahorroDeCombo(item);
  const tieneTramos = (item.tramos || []).length > 0;
  const opciones = item.tipo === "variantes" ? item.variantes : [item];
  const enCarrito = opciones.some((o) => carrito[o.id] > 0);
  const etiqueta = item.etiqueta || (opciones.find((o) => o.etiqueta) || {}).etiqueta;
  const abajo = etiqueta || item.pct_online > 0 ? "top-10" : "top-2";

  let precioTexto = "";
  let precioSufijo = "";
  if (item.tipo === "variantes") precioTexto = "Desde " + money(Math.min(...item.variantes.map((v) => v.precio_venta)));
  else if (item.tipo === "peso") {
    precioTexto = money(item.precio_venta / 10);
    precioSufijo = "/ 100 g";
  } else precioTexto = money(item.precio_venta);
  const listaTarjeta = item.precio_lista && item.tipo !== "variantes" ? (item.tipo === "peso" ? money(item.precio_lista / 10) : money(item.precio_lista)) : "";

  return (
    <>
    <button
      onClick={item.hayStock ? abrir : () => setAvisoAbierto(true)}
      data-v={variante % 3}
      className={`tarjeta-prod text-left bg-transparent flex flex-col gap-1 w-full active:scale-[0.97] transition-transform`}
    >
      <div className={`aspect-square bg-transparent relative p-0.5 ${item.hayStock ? "" : "opacity-60"}`}>
        {item.foto_url ? (
          <img src={item.foto_url} alt={item.nombre} loading="lazy" decoding="async" className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-4xl">🌰</div>
        )}
        <LogosCondiciones condiciones={item.condiciones} />
        {etiqueta && (
          <span className="absolute top-2 left-2 text-xs font-extrabold bg-[var(--verde)] text-[var(--fondo)] px-3 py-1 rounded-full">{etiqueta}</span>
        )}
        {!etiqueta && item.pct_online > 0 && item.hayStock && (
          item.en_promo ? (
            <span className="absolute top-2 left-2 text-[11px] font-semibold bg-[var(--amarillo)] text-[var(--tinta)] px-2 py-1 rounded-full">Beneficio especial</span>
          ) : (
            <span className="absolute top-2 left-2 text-xs font-extrabold bg-[var(--verde)] text-[var(--fondo)] px-3 py-1 rounded-full">{item.pct_online}% OFF</span>
          )
        )}
        {!item.hayStock && <span className={`absolute ${abajo} left-2 text-[11px] font-semibold bg-[var(--tinta)] text-white px-2 py-1 rounded-full`}>Agotado</span>}
        {item.hayStock && promoNxM(item) && (
          <span className={`absolute ${abajo} left-2 text-[11px] font-extrabold bg-[var(--amarillo)] text-[var(--tinta)] px-2 py-1 rounded-full`}>{promoNxM(item).texto}</span>
        )}
        {item.hayStock && !promoNxM(item) && tieneTramos && (
          <span className={`absolute ${abajo} left-2 text-[11px] font-semibold bg-[var(--amarillo)] text-[var(--tinta)] px-2 py-1 rounded-full`}>Precio por cantidad</span>
        )}
        {item.hayStock && combo.ahorro > 0 && (
          <span className={`absolute ${abajo} left-2 text-[11px] font-semibold bg-[var(--amarillo)] text-[var(--tinta)] px-2 py-1 rounded-full`}>Ahorrás {money(combo.ahorro)}</span>
        )}
        {enCarrito && (
          <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-[var(--acento)] text-[var(--sobre-acento)] text-xs flex items-center justify-center">✓</span>
        )}
      </div>
      <div className="info-tarjeta px-1 flex flex-col gap-1 flex-1 text-[var(--verde)]">
        <div className={`min-h-[2.5rem] flex items-end ${item.hayStock ? "" : "opacity-60"}`}>
          <p className="t-titulo text-[15px] font-light leading-snug line-clamp-2" style={{ fontWeight: 300 }}>{item.nombre}</p>
        </div>
        <div className="flex items-center justify-between">
          <p className={`precio-tarjeta min-w-0 whitespace-nowrap text-[15px] font-extrabold ${item.hayStock ? "" : "opacity-60"}`}>
            {item.en_promo && item.pct_online > 0 ? (
              <span className="inline-flex items-start gap-2 align-top">
                <span>{precioTexto}{listaTarjeta && <span className="block text-[12px] font-medium line-through opacity-60 leading-tight">{listaTarjeta}</span>}</span>
                <span className="mt-0.5 rounded-lg bg-[#d7472f] text-white text-[12px] font-extrabold px-2 py-0.5">{item.pct_online}%</span>
              </span>
            ) : precioTexto}
            {!(item.en_promo && item.pct_online > 0) && listaTarjeta && (item.en_promo
              ? <span className="block text-[12px] font-medium line-through opacity-60 leading-tight">{listaTarjeta}</span>
              : <span className="ml-1.5 text-[12px] font-medium line-through opacity-60">{listaTarjeta}</span>)}
            {combo.ahorro > 0 && <span className="ml-1.5 text-[12px] font-medium line-through opacity-60">{money(combo.separado)}</span>}
            {precioSufijo && <span className="ml-1 text-[12px] font-medium opacity-80">{precioSufijo}</span>}
          </p>
          {item.hayStock ? (
            <span className="mas-tarjeta w-9 h-9 shrink-0 rounded-full bg-[var(--acento)] text-[var(--sobre-acento)] text-xl font-normal flex items-center justify-center">+</span>
          ) : (
            <span className="shrink-0 rounded-full bg-[var(--acento)] text-[var(--sobre-acento)] text-[12px] font-bold px-3 py-1.5">🔔 Avisarme</span>
          )}
        </div>
      </div>
    </button>
    {avisoAbierto && <AvisoStock item={item} cerrar={() => setAvisoAbierto(false)} />}
    </>
  );
}

// Pedido de aviso cuando un producto agotado vuelve a tener stock (el mail sale solo, desde la base de datos).
function AvisoStock({ item, cerrar }) {
  const [email, setEmail] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [novedades, setNovedades] = useState(false);
  const [estado, setEstado] = useState("form"); // form | enviando | ok | error
  const [msg, setMsg] = useState("");
  const [montado, setMontado] = useState(false);

  useEffect(() => {
    setMontado(true);
    try {
      const g = localStorage.getItem("aviso_email");
      if (g) setEmail(g);
    } catch {}
  }, []);

  async function enviar(e) {
    e.preventDefault();
    setEstado("enviando");
    setMsg("");
    const { data, error } = await supabase.rpc("pedir_aviso_stock", { p_producto: item.id, p_email: email, p_whatsapp: whatsapp || null });
    if (error || !data) {
      setEstado("form");
      setMsg("No pudimos guardar tu pedido. Probá de nuevo en un rato.");
      return;
    }
    if (data === "ok") {
      if (novedades) {
        try {
          await supabase.rpc("suscribir_newsletter", { p_email: email, p_whatsapp: whatsapp || null, p_origen: "aviso-stock" });
        } catch {}
      }
      try {
        localStorage.setItem("aviso_email", email.trim());
      } catch {}
      setEstado("ok");
      return;
    }
    setEstado("form");
    setMsg(
      data === "email_invalido" ? "Revisá el mail, parece que le falta algo." :
      data === "whatsapp_invalido" ? "Revisá el número de WhatsApp." :
      data === "limite" ? "Llegaste al máximo de avisos por ahora." :
      "No pudimos guardar tu pedido."
    );
  }

  if (!montado) return null;
  return createPortal(
    <div className="fixed inset-0 z-[70] bg-black/50 flex items-end sm:items-center justify-center" onClick={cerrar}>
      <div className="w-full sm:max-w-sm bg-[var(--fondo)] rounded-t-3xl sm:rounded-3xl p-5 text-[var(--verde)]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 mb-1">
          <p className="font-extrabold text-lg leading-snug">{estado === "ok" ? "¡Listo!" : "Avisame cuando vuelva"}</p>
          <button onClick={cerrar} aria-label="Cerrar" className="text-xl leading-none px-1">✕</button>
        </div>
        {estado === "ok" ? (
          <>
            <p className="text-sm mb-4">Te mandamos un mail apenas haya stock de <b>{item.nombre}</b>.</p>
            <button onClick={cerrar} className="w-full h-11 rounded-full bg-[var(--acento)] text-[var(--sobre-acento)] font-bold">Seguir mirando</button>
          </>
        ) : (
          <form onSubmit={enviar} className="space-y-3">
            <p className="text-sm">{item.nombre}</p>
            <input
              type="email"
              required
              inputMode="email"
              autoComplete="email"
              placeholder="Tu mail"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full h-11 px-4 rounded-full border border-[var(--verde)] border-opacity-30 bg-[var(--fondo)] text-[var(--verde)] placeholder:text-[var(--verde)] placeholder:opacity-50 outline-none"
            />
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="WhatsApp (opcional)"
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)}
              className="w-full h-11 px-4 rounded-full border border-[var(--verde)] border-opacity-30 bg-[var(--fondo)] text-[var(--verde)] placeholder:text-[var(--verde)] placeholder:opacity-50 outline-none"
            />
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" checked={novedades} onChange={(e) => setNovedades(e.target.checked)} className="mt-0.5" />
              <span>Quiero recibir novedades y ofertas de Nuez Co</span>
            </label>
            {msg && <p className="text-sm text-red-600">{msg}</p>}
            <button type="submit" disabled={estado === "enviando"} className="w-full h-11 rounded-full bg-[var(--acento)] text-[var(--sobre-acento)] font-bold disabled:opacity-60">
              {estado === "enviando" ? "Guardando..." : "Avisarme"}
            </button>
          </form>
        )}
      </div>
    </div>,
    document.querySelector(".nz-tema") || document.body
  );
}

// Cinta superior: los mensajes se deslizan de a uno (arrancan despacio, aceleran y frenan suave al llegar al centro).
function CintaMensajes({ mensajes, pausaMs }) {
  const n = mensajes.length;
  const [pos, setPos] = useState(0);
  const [anima, setAnima] = useState(true);
  useEffect(() => {
    if (n < 2) return;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      setAnima(true);
      setPos((p) => p + 1);
    }, pausaMs + 1000);
    return () => clearInterval(t);
  }, [n, pausaMs]);
  // Al llegar al duplicado del primero, vuelve al verdadero sin que se note.
  function alTerminar() {
    if (pos >= n) {
      setAnima(false);
      setPos(0);
    }
  }
  if (n === 0) return null;
  const lista = n > 1 ? [...mensajes, mensajes[0]] : mensajes;
  return (
    <div
      className="cinta-desliza"
      style={{ transform: `translateX(-${pos * 100}%)`, transition: anima ? "transform 1000ms cubic-bezier(0.7, 0, 0.15, 1)" : "none" }}
      onTransitionEnd={alTerminar}
    >
      {lista.map((m, i) => (
        <div key={i} className="cinta-msg">{m}</div>
      ))}
    </div>
  );
}

function Contador({ valor, etiqueta, onMenos, onMas, deshabilitarMenos, deshabilitarMas }) {
  return (
    <div className="flex items-center justify-between rounded-2xl border border-[var(--borde)] bg-white h-14">
      <button
        onClick={onMenos}
        disabled={deshabilitarMenos}
        className="w-14 h-14 text-2xl font-semibold text-[var(--verde)] disabled:opacity-30"
        aria-label="Quitar"
      >
        −
      </button>
      <span className="text-lg font-bold">{etiqueta || valor}</span>
      <button
        onClick={onMas}
        disabled={deshabilitarMas}
        className="w-14 h-14 text-2xl font-semibold text-[var(--verde)] disabled:opacity-30"
        aria-label="Agregar"
      >
        +
      </button>
    </div>
  );
}

function Detalle({ item, porId, carrito, cerrar, onAgregar }) {
  const opciones = item.tipo === "variantes" ? item.variantes.filter((v) => disponible(v) > 0) : [item];
  const [opcionId, setOpcionId] = useState(opciones[0]?.id);
  const opcion = porId[opcionId] || item;
  const esPeso = opcion.unidad === "kg";
  const paso = pasoDe(opcion);
  const max = disponible(opcion);
  const yaEnCarrito = carrito[opcion.id] || 0;
  const inicial = esPeso ? Math.min(Math.max(paso, 0.1 - ((0.1 % paso) || 0)), max) : 1;
  const [cant, setCant] = useState(inicial);
  // Si el stock baja mientras el cliente mira el producto, la cantidad elegida se ajusta sola.
  useEffect(() => {
    if (max > 0 && cant > max + 1e-9) setCant(max);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [max]);
  const [verMas, setVerMas] = useState(false);

  function elegirOpcion(id) {
    setOpcionId(id);
    const o = porId[id];
    setCant(o?.unidad === "kg" ? Math.min(Math.max(pasoDe(o), 0.1 - ((0.1 % pasoDe(o)) || 0)), disponible(o)) : 1);
  }

  // El precio por cantidad cuenta lo que ya hay en el carrito + lo que se está agregando.
  const precio = precioPorCantidad(opcion, redondear(yaEnCarrito + cant));
  const promo = promoNxM(opcion);
  // Con promo NxM el precio del botón es lo que suma esta compra al pedido (total con lo que ya hay menos total que ya había).
  const subtotal = promo ? totalPorCantidad(opcion, redondear(yaEnCarrito + cant)) - totalPorCantidad(opcion, yaEnCarrito) : precio * cant;
  const tramos = [...(opcion.tramos || [])].sort((a, b) => a.desde - b.desde);
  const unidadPrecio = esPeso ? " /100 g" : "";
  const atajos = ATAJOS_KG.filter((m) => m <= max + 1e-9 && m >= paso - 1e-9 && Math.abs(m / paso - Math.round(m / paso)) < 1e-6);
  const mostrar = (p) => (esPeso ? money(p / 10) : money(p));
  const totalCant = redondear(yaEnCarrito + cant);
  const ahorroActual = ahorroPorCantidad(opcion, totalCant);
  const sugerencia = tramos.length > 0 && !promo ? sugerenciaTramo(opcion, totalCant, cant, paso, max) : null;

  return (
    <div className="fundir fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={cerrar}>
      <div className="subir bg-[var(--fondo)] w-full sm:max-w-md max-h-[92vh] max-h-[92dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="relative shrink-0 aspect-[4/3] max-h-[34vh] max-h-[34dvh] w-full bg-[var(--fondo)]">
          {item.foto_url ? (
            <img src={item.foto_url} alt={item.nombre} decoding="async" className="w-full h-full object-contain" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-6xl">🌰</div>
          )}
          <LogosCondiciones condiciones={[...(item.condiciones || []), ...(opcion.condiciones || [])]} grande />
          <button onClick={cerrar} className="absolute top-4 right-3 w-10 h-10 rounded-full bg-white/90 text-lg shadow" aria-label="Cerrar">
            ✕
          </button>
        </div>

        <div className="p-5 pb-3 overflow-y-auto min-h-0 flex-1">
          {opcion.en_promo && (
            <span className="inline-block text-[11px] font-semibold bg-[var(--amarillo)] text-[var(--tinta)] px-3 py-1 rounded-full mb-2">Beneficio especial</span>
          )}
          <h2 className="t-titulo text-2xl font-light leading-snug" style={{ fontWeight: 300 }}>{item.nombre}</h2>
          {(() => {
            const cs = CONDICIONES.filter((c) => [...(item.condiciones || []), ...(opcion.condiciones || [])].includes(c.id));
            if (cs.length === 0) return null;
            return (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {cs.map((c) => (
                  <span key={c.id} className="text-[11px] font-semibold rounded-full bg-[var(--verde-claro)] text-[var(--verde)] px-3 py-1 flex items-center gap-1.5">
                    {c.nombre}
                  </span>
                ))}
              </div>
            );
          })()}
          {(() => {
            const texto = item.descripcion || (opciones.find((o) => o.descripcion) || {}).descripcion;
            if (!texto) return null;
            const larga = texto.length > 110;
            return (
              <div className="mt-1.5">
                <p
                  className="txt-desc text-sm text-[var(--tinta-suave)] leading-snug"
                  style={!verMas && larga ? { display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" } : undefined}
                >
                  {texto}
                </p>
                {larga && (
                  <button onClick={() => setVerMas((v) => !v)} className="text-xs font-semibold text-[var(--tinta-suave)] underline underline-offset-2 mt-1">
                    {verMas ? "Leer menos" : "Leer más"}
                  </button>
                )}
              </div>
            );
          })()}

          {item.es_combo && Array.isArray(item.combo_detalle) && item.combo_detalle.length > 0 && (
            <div className="mt-3 rounded-xl bg-[var(--fondo-suave,rgba(0,0,0,0.04))] p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--tinta-suave)] mb-1.5">Incluye</p>
              <ul className="text-sm space-y-0.5">
                {item.combo_detalle.map((c, i) => (
                  <li key={i}>
                    • {c.unidad === "kg" ? formatoCantidad(Number(c.cantidad), "kg") : Number(c.cantidad) + " ×"} {c.nombre}
                  </li>
                ))}
              </ul>
              {(() => {
                const c = ahorroDeCombo(item);
                if (c.ahorro <= 0) return null;
                return (
                  <p className="text-sm mt-2 text-[var(--verde)]">
                    Por separado: <span className="line-through">{money(c.separado)}</span> · Combo: <b>{money(item.precio_venta)}</b>
                    <br />
                    <b>¡Ahorrás {money(c.ahorro)}!</b>
                  </p>
                );
              })()}
            </div>
          )}

          {item.tipo === "variantes" && (
            <div className="flex flex-wrap gap-2 mt-3">
              {opciones.map((v) => {
                const etiqueta = Number(v.cantidad_por_unidad) > 0 ? formatoCantidad(Number(v.cantidad_por_unidad), "kg") : v.nombre;
                const activo = v.id === opcionId;
                return (
                  <button
                    key={v.id}
                    onClick={() => elegirOpcion(v.id)}
                    className={`h-11 px-4 rounded-xl text-sm font-semibold border ${activo ? "bg-[var(--acento)] text-[var(--sobre-acento)] border-[var(--verde)]" : "bg-white border-[var(--borde)]"}`}
                  >
                    {etiqueta} · {money(precioPorCantidad(v, 1))}
                  </button>
                );
              })}
            </div>
          )}

          {(() => {
            const conLista = opcion.precio_lista > 0 && Math.abs(precio - opcion.precio_venta) < 1e-6;
            return (
              <>
                <div className="flex items-center flex-wrap gap-x-3 gap-y-1 mt-4">
                  <p className="text-3xl font-extrabold text-[var(--verde)]">
                    {money(subtotal)}
                    <span className="text-sm font-semibold text-[var(--tinta-suave)]"> · {esPeso ? formatoCantidad(cant, "kg") : cant === 1 ? "1 unidad" : cant + " unidades"}</span>
                  </p>
                  {conLista && (
                    <span className="text-lg font-medium line-through opacity-60">{money(subtotal * (opcion.precio_lista / opcion.precio_venta))}</span>
                  )}
                  {conLista && opcion.pct_online > 0 && (
                    <span className="rounded-full bg-[#d7472f] text-white text-sm font-extrabold px-3 py-1">{opcion.pct_online}%</span>
                  )}
                </div>
                <p className="text-xs text-[var(--tinta-suave)] mt-0.5">{mostrar(precio)}{esPeso ? " cada 100 g" : " cada uno"}</p>
                {opcion.en_promo && opcion.promo_hasta && (
                  <p className="text-xs text-[var(--tinta-suave)] mt-1">
                    Válido hasta {new Date(opcion.promo_hasta).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Cordoba" })}
                  </p>
                )}
              </>
            );
          })()}
          {promo && (
            <p className="text-sm font-bold text-[var(--verde)] mt-1">
              Promo {promo.texto}: llevando {promo.lleva} pagás {promo.paga}
            </p>
          )}
          {tramos.length > 0 && !promo && (
            <p className="text-xs text-[var(--tinta-suave)] mt-1">
              Llevando más, baja el precio:{" "}
              {tramos.map((t) => `desde ${formatoCantidad(Number(t.desde), esPeso ? "kg" : "un")} ${mostrar(t.precio)}${unidadPrecio}`).join(" · ")}
            </p>
          )}

          <div className="mt-4">
            {esPeso && (
              <p className="text-sm font-semibold mb-2">
                ¿Cuánto te preparamos?
                {paso > PASO_KG + 1e-9 && <span className="font-normal text-[var(--tinta-suave)]"> · {textoPaso(paso)}</span>}
              </p>
            )}
            <Contador
              etiqueta={esPeso ? formatoCantidad(cant, "kg") : String(cant)}
              onMenos={() => setCant((c) => Math.max(redondear(c - paso), paso))}
              onMas={() => setCant((c) => Math.min(redondear(c + paso), max))}
              deshabilitarMenos={cant <= paso + 1e-9}
              deshabilitarMas={cant + paso > max + 1e-9}
            />
            {esPeso && atajos.length > 1 && (
              <div className="flex gap-2 mt-2">
                {atajos.map((m) => (
                  <button
                    key={m}
                    onClick={() => setCant(m)}
                    className={`flex-1 h-10 rounded-xl text-sm font-semibold border ${Math.abs(cant - m) < 1e-6 ? "bg-[var(--verde-claro)] border-[var(--verde)] text-[var(--verde)]" : "bg-white border-[var(--borde)]"}`}
                  >
                    {formatoCantidad(m, "kg")}
                  </button>
                ))}
              </div>
            )}
            {ahorroActual > 0 && (
              <p className="text-xs text-[var(--verde)] font-semibold mt-2">
                {promo ? `¡Promo ${promo.texto} aplicada! Ahorrás ${money(ahorroActual)}` : `¡Con esta cantidad ya ahorrás ${money(ahorroActual)}!`}
              </p>
            )}
            {promo && totalCant % promo.lleva !== 0 && (() => {
              const falta = promo.lleva - (totalCant % promo.lleva);
              if (cant + falta > max + 1e-9) return null;
              return (
                <button onClick={() => setCant(cant + falta)} className="mt-2 w-full text-left text-xs rounded-xl bg-[var(--verde-claro)] text-[var(--verde)] px-3 py-2 leading-snug">
                  Sumá <b>{falta} más</b> y aprovechás la promo <b>{promo.texto}</b>.
                </button>
              );
            })()}
            {sugerencia && (
              <button
                onClick={() => setCant(sugerencia.cantidad)}
                className="mt-2 w-full text-left text-xs rounded-xl bg-[var(--verde-claro)] text-[var(--verde)] px-3 py-2 leading-snug"
              >
                Sumá <b>{money(sugerencia.extra)}</b> más y llevás <b>{formatoCantidad(sugerencia.cantidad, esPeso ? "kg" : "un")}</b>
                {sugerencia.ahorroTotal > 0 ? (
                  <>
                    : ¡ahorrás <b>{money(sugerencia.ahorroTotal)}</b>!
                  </>
                ) : (
                  "."
                )}{" "}
                <span className="opacity-80">({money(sugerencia.ahorroPorUnidad)} menos {esPeso ? "por kilo" : "por unidad"})</span>
              </button>
            )}
            {cant + paso > max + 1e-9 && <p className="text-xs text-[var(--tinta-suave)] mt-2">Es el máximo disponible por ahora.</p>}
            {yaEnCarrito > 0 && (
              <p className="text-xs text-[var(--verde)] font-medium mt-2">
                Ya tenés {esPeso ? formatoCantidad(yaEnCarrito, "kg") : `${yaEnCarrito} un.`} en tu pedido.
              </p>
            )}
          </div>

        </div>

        <div className="px-5 pt-2 pb-5 shrink-0 bg-[var(--fondo)]">
          <button
            onClick={() => onAgregar(opcion.id, cant)}
            disabled={max <= 0}
            className="btn-tienda w-full h-14 rounded-2xl bg-[var(--acento)] hover:brightness-95 text-[var(--sobre-acento)] font-bold flex items-center justify-center px-5 active:scale-[0.99] disabled:opacity-50"
          >
            <span className="flex items-center gap-2">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="9" cy="20" r="1.5" /><circle cx="18" cy="20" r="1.5" /><path d="M2 3h3l2.7 12.4a1 1 0 0 0 1 .8h8.9a1 1 0 0 0 1-.8L20 7H6" /></svg>
              Agregar al carrito
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

function Pedido({ bolsa, lineas, total, config, agregar, quitar, vaciar, refrescarStock, cerrar }) {
  const [entrega, setEntrega] = useState("retiro");
  const [nombre, setNombre] = useState("");
  const [direccion, setDireccion] = useState("");
  const [pago, setPago] = useState("Efectivo");
  const [notas, setNotas] = useState("");
  const [error, setError] = useState("");
  const [confirmandoVaciar, setConfirmandoVaciar] = useState(false);
  const [punto, setPunto] = useState(null); // ubicación marcada en el mapa
  const [mapaAbierto, setMapaAbierto] = useState(false);
  const [telefono, setTelefono] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [pedidoEnviado, setPedidoEnviado] = useState(null);
  const [cuponAbierto, setCuponAbierto] = useState(false);
  const [cuponCodigo, setCuponCodigo] = useState("");
  const [cupon, setCupon] = useState(null); // cupón aplicado { codigo, descuento }
  const [cuponMsg, setCuponMsg] = useState("");
  const [validandoCupon, setValidandoCupon] = useState(false);
  const [giftAbierta, setGiftAbierta] = useState(() => {
    try {
      return typeof window !== "undefined" && !!(new URLSearchParams(window.location.search).get("gift") || window.sessionStorage.getItem("nuezco_gift"));
    } catch (e) {
      return false;
    }
  });
  const [giftCodigo, setGiftCodigo] = useState(() => {
    try {
      return (typeof window !== "undefined" && (new URLSearchParams(window.location.search).get("gift") || window.sessionStorage.getItem("nuezco_gift"))) || "";
    } catch (e) {
      return "";
    }
  });
  const [gift, setGift] = useState(null); // { codigo, saldo } gift card aplicada
  const [giftMsg, setGiftMsg] = useState("");
  const [validandoGift, setValidandoGift] = useState(false);
  const [cuando, setCuando] = useState("ahora"); // "ahora" | "reservar" (aplica a todo el pedido, solo retiro)
  const [fechaRetiro, setFechaRetiro] = useState("");

  async function consultarCupon(codigo) {
    const { data, error: e } = await supabase.rpc("validar_cupon", { p_codigo: codigo, p_subtotal: total, p_telefono: telefono.trim() });
    if (e || !data) return { ok: false, mensaje: "No pudimos validar el cupón. Probá de nuevo." };
    return data;
  }

  async function aplicarCupon() {
    const codigo = cuponCodigo.trim();
    if (!codigo || validandoCupon) return;
    setValidandoCupon(true);
    setCuponMsg("");
    try {
      const r = await consultarCupon(codigo);
      if (r.ok) {
        setCupon({ codigo: r.codigo, descuento: Number(r.descuento) || 0 });
        setCuponMsg("");
      } else {
        setCupon(null);
        setCuponMsg(r.mensaje || "Cupón no válido.");
      }
    } catch (e) {
      setCuponMsg("No pudimos validar el cupón. Probá de nuevo.");
    }
    setValidandoCupon(false);
  }

  // Si cambia el total o el teléfono, el cupón aplicado se vuelve a comprobar.
  useEffect(() => {
    if (!cupon) return;
    let activo = true;
    const t = setTimeout(async () => {
      try {
        const r = await consultarCupon(cupon.codigo);
        if (!activo) return;
        if (r.ok) setCupon({ codigo: r.codigo, descuento: Number(r.descuento) || 0 });
        else {
          setCupon(null);
          setCuponMsg(r.mensaje || "Cupón no válido.");
        }
      } catch (e) {
        // se mantiene
      }
    }, 500);
    return () => {
      activo = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total, telefono]);

  // Los datos del cliente se recuerdan en este celular para la próxima compra.
  useEffect(() => {
    try {
      const d = JSON.parse(window.localStorage.getItem("nuezco_cliente_v1") || "{}");
      if (d.nombre) setNombre(d.nombre);
      if (d.direccion) setDireccion(d.direccion);
      if (d.telefono) setTelefono(d.telefono);
      if (d.punto && typeof d.punto.lat === "number" && typeof d.punto.lng === "number") setPunto(d.punto);
    } catch (e) {
      // sin datos guardados
    }
  }, []);

  const ahorroCantidad = Math.round(lineas.reduce((a, l) => a + ahorroPorCantidad(l.row, l.cantidad), 0));
  const ahorroCombos = Math.round(lineas.reduce((a, l) => a + ahorroDeCombo(l.row).ahorro * l.cantidad, 0));
  const esc = estadoEscalones(config.escalones || [], total, entrega);
  const gratis = esc.envioGratis;
  const sig = esc.siguiente;
  const faltaParaSig = sig ? Math.max(sig.desde - total, 0) : 0;
  const progreso = sig ? Math.min(total / sig.desde, 1) : 1;

  const hayMapa = !!config.sucursal;
  const calculo = entrega === "envio" ? costoEnvio(config.zonasEnvio, config.sucursal, punto) : null;
  const costoFinal = entrega === "envio" && !gratis && calculo && !calculo.fuera ? calculo.precio : 0;
  const descCuponBruto = cupon ? Math.min(cupon.descuento, total) : 0;
  // El descuento por monto y el cupón no se suman: rige el más conveniente.
  const usaEscalon = esc.descuento > descCuponBruto;
  const descuentoEscalon = usaEscalon ? esc.descuento : 0;
  const descuentoCupon = usaEscalon ? 0 : descCuponBruto;
  const totalFinal = total - descuentoCupon - descuentoEscalon + costoFinal;
  const giftAplicado = gift ? Math.min(Number(gift.saldo) || 0, Math.max(totalFinal, 0)) : 0;
  const faltaPagar = Math.max(totalFinal - giftAplicado, 0);
  const giftQueda = gift ? Math.max((Number(gift.saldo) || 0) - giftAplicado, 0) : 0;
  const giftVence = gift && gift.vence ? new Date(gift.vence + "T12:00:00").toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric" }) : "";

  async function aplicarGift() {
    const codigo = giftCodigo.replace(/\s+/g, "");
    if (!codigo) return;
    setGiftMsg("");
    setValidandoGift(true);
    try {
      const { data, error } = await supabase.rpc("gift_card_consultar_publica", { p_codigo: codigo });
      if (error || !data) setGiftMsg("No pudimos revisar la gift card. Probá de nuevo en un momento.");
      else if (!data.ok) setGiftMsg(data.motivo || "Gift card no válida.");
      else {
        setGift({ codigo: data.codigo, saldo: Number(data.saldo), vence: data.vence_en || "" });
        setGiftCodigo("");
      }
    } catch (e) {
      setGiftMsg("No pudimos revisar la gift card. Probá de nuevo en un momento.");
    }
    setValidandoGift(false);
  }

  // Reserva para otra fecha: una sola fecha para todo el pedido (retiro en sucursal).
  const res = config.reservas && config.reservas.activo ? config.reservas : null;
  const hayBoxPersonalizado = lineas.some((l) => l.row.es_combo || l.row.combo_personalizado);
  const reservaOn = !!res && entrega === "retiro" && hayBoxPersonalizado;
  const fechaFinal = reservaOn && cuando === "reservar" ? fechaRetiro : "";
  const hoyAR = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  // Calendario: meses que cubren los rangos; solo se pueden elegir días habilitados, sin domingos y no completos.
  const meses = useMemo(() => {
    if (!res) return [];
    const ocup = res.ocupados || {};
    const hab = {};
    (Array.isArray(res.rangos) ? res.rangos : []).forEach((r) => {
      if (!r.desde || !r.hasta) return;
      const fin = new Date(r.hasta + "T12:00:00");
      for (let d = new Date(r.desde + "T12:00:00"); d <= fin; d.setDate(d.getDate() + 1)) {
        const iso = d.toLocaleDateString("en-CA");
        if (iso < hoyAR || d.getDay() === 0) continue;
        hab[iso] = res.tope != null && Number(ocup[iso] || 0) >= Number(res.tope) ? "completo" : "ok";
      }
    });
    const isos = Object.keys(hab).sort();
    if (isos.length === 0) return [];
    const claves = [...new Set(isos.map((x) => x.slice(0, 7)))];
    return claves.map((k) => {
      const [a, m] = k.split("-").map(Number);
      const primero = new Date(a, m - 1, 1, 12);
      const offset = (primero.getDay() + 6) % 7; // semana desde lunes
      const diasMes = new Date(a, m, 0).getDate();
      const celdas = Array(offset).fill(null);
      for (let n = 1; n <= diasMes; n++) {
        const iso = `${k}-${String(n).padStart(2, "0")}`;
        celdas.push({ n, iso, estado: hab[iso] || "no" });
      }
      return { k, titulo: primero.toLocaleDateString("es-AR", { month: "long", year: "numeric" }), celdas };
    });
  }, [res, hoyAR]);
  const largo = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long" });

  async function enviar() {
    if (enviando) return;
    setError("");
    if (reservaOn && cuando === "reservar" && !fechaRetiro) return setError("Elegí para qué día querés retirarlo.");
    if (lineas.length === 0) return setError("Tu pedido está vacío.");
    if (!nombre.trim()) return setError("Escribí tu nombre.");
    if (telefono.replace(/\D/g, "").length < 8) return setError("Escribí tu número de WhatsApp para poder avisarte.");
    if (entrega === "envio" && !hayMapa && !direccion.trim()) return setError("Escribí la dirección de entrega.");
    if (entrega === "envio" && hayMapa && !punto) return setError("Marcá en el mapa dónde lo llevamos.");
    if (!config.whatsapp) return setError("La tienda todavía no tiene un WhatsApp configurado.");

    // Último control: stock real justo antes de enviar. Si cambió algo, se ajusta el pedido y se avisa.
    setEnviando(true);
    const ajustes = await refrescarStock();
    setEnviando(false);
    if (ajustes.length > 0) {
      const a = ajustes[0];
      return setError(
        a.max > 0
          ? `Mientras armabas tu pedido cambió el stock: de ${a.nombre} quedan ${a.max}. Ya ajustamos tu pedido, revisalo y confirmalo de nuevo.`
          : `${a.nombre} se agotó recién y lo sacamos de tu pedido. Revisalo y confirmalo de nuevo.`
      );
    }

    try {
      window.localStorage.setItem("nuezco_cliente_v1", JSON.stringify({ nombre: nombre.trim(), telefono: telefono.trim(), direccion: direccion.trim(), punto }));
    } catch (e) {
      // no es importante
    }

    const detalle = lineas.map((l) => {
      const cant = l.row.unidad === "kg" ? `${formatoCantidad(l.cantidad, "kg")} de ${l.row.nombre}` : `${l.cantidad} × ${l.row.nombre}`;
      const contenido = l.row.combo_personalizado && Array.isArray(l.row.combo_detalle)
        ? "\n   Incluye: " + l.row.combo_detalle.map((c) => `${c.unidad === "kg" ? formatoCantidad(Number(c.cantidad), "kg") : Number(c.cantidad) + " ×"} ${c.nombre}`).join(", ")
        : "";
      return `• ${cant} — ${money(l.subtotal)}${contenido}`;
    });

    let lineaEntrega = "Entrega: Retiro en sucursal" + (fechaFinal ? ` — RESERVADO para el ${largo(fechaFinal)}` : reservaOn ? " — retiro ahora" : "");
    if (entrega === "envio") {
      let costoTexto = "costo a coordinar con la cadetería";
      if (gratis) costoTexto = "envío gratis";
      else if (calculo && !calculo.fuera) costoTexto = `envío ${money(calculo.precio)}`;
      else if (calculo && calculo.fuera) costoTexto = "fuera de la zona de envío, a coordinar";
      lineaEntrega = `Entrega: Envío a domicilio (${direccion.trim() || "ubicación marcada en el mapa"}) — ${costoTexto}`;
      if (punto) lineaEntrega += `\nUbicación: ${enlaceMapa(punto)}`;
    }

    // Guardamos el pedido en el sistema de la tienda. Si falla (sin señal, etc.), igual seguimos por WhatsApp.
    setEnviando(true);
    let numeroPedido = null;
    let tokenPedido = null;
    try {
      const guardar = supabase.rpc("crear_pedido_online_v2", {
        p: {
          nombre: nombre.trim(),
          telefono: telefono.trim(),
          entrega,
          direccion: entrega === "envio" ? direccion.trim() || (punto ? "Ubicación marcada en el mapa" : "") : "",
          lat: entrega === "envio" && punto ? punto.lat : null,
          lng: entrega === "envio" && punto ? punto.lng : null,
          costo_envio: costoFinal,
          envio_gratis: entrega === "envio" && gratis,
          fuera_de_zona: !!(calculo && calculo.fuera),
          medio_pago: pago,
          notas: notas.trim(),
          fecha_retiro: fechaFinal || null,
          gift_card: gift ? gift.codigo : null,
          total_productos: total,
          cupon: cupon && !usaEscalon ? cupon.codigo : null,
          items: lineas.map((l) => ({
            producto_id: l.id,
            nombre: l.row.nombre,
            unidad: l.row.unidad,
            cantidad: l.cantidad,
            precio_unitario: l.precio,
            subtotal: l.subtotal,
          })),
        },
      });
      const { data, error: errPedido } = await Promise.race([guardar, new Promise((res) => setTimeout(() => res({ data: null, error: "tiempo" }), 6000))]);
      if (errPedido && /cupon/i.test(String(errPedido.message || errPedido))) {
        setCupon(null);
        setCuponMsg(String(errPedido.message).replace(/^.*cupon:\s*/i, "") || "El cupón ya no es válido.");
        setEnviando(false);
        return setError("El cupón no se pudo usar. Revisalo y volvé a enviar el pedido.");
      }
      if (errPedido && /gift:/i.test(String(errPedido.message || errPedido))) {
        setGift(null);
        setEnviando(false);
        return setError("La gift card ya no está disponible (se usó o venció). Sacala del pedido o probá con otra.");
      }
      if (errPedido && /fecha:/i.test(String(errPedido.message || errPedido))) {
        setEnviando(false);
        return setError(String(errPedido.message).replace(/^.*fecha:\s*/i, "") || "Esa fecha ya no está disponible. Elegí otra.");
      }
      if (!errPedido && data) {
        numeroPedido = typeof data === "object" ? data.id : data;
        tokenPedido = typeof data === "object" ? data.token : null;
      }
    } catch (e) {
      // seguimos sin número de pedido
    }
    setEnviando(false);

    const enlaceSeguimiento = tokenPedido ? `${window.location.origin}/pedido/${tokenPedido}` : null;
    const texto = [
      `Hola ${config.nombre}! Quiero hacer este pedido${numeroPedido ? ` (Pedido #${numeroPedido})` : ""}:`,
      "",
      ...detalle,
      "",
      `Total de productos: ${money(total)}`,
      cupon && !usaEscalon ? `Cupón ${cupon.codigo}: -${money(descuentoCupon)}` : null,
      descuentoEscalon > 0 ? `Descuento por monto de compra: -${money(descuentoEscalon)}` : null,
      lineaEntrega,
      costoFinal > 0 || cupon || descuentoEscalon > 0 || gift ? `Total a pagar: ${money(totalFinal)}` : null,
      gift ? `Gift card ···${String(gift.codigo).slice(-4)}: -${money(giftAplicado)}` : null,
      gift ? (faltaPagar > 0 ? `Me falta pagar: ${money(faltaPagar)}` : "Mi gift card cubre todo el pedido") : null,
      `Medio de pago: ${pago}`,
      `Nombre: ${nombre.trim()}`,
      `Teléfono: ${telefono.trim()}`,
      notas.trim() ? `Notas: ${notas.trim()}` : null,
      enlaceSeguimiento ? `\nSeguí tu pedido acá: ${enlaceSeguimiento}` : null,
    ]
      .filter((x) => x !== null)
      .join("\n");

    const urlWhatsApp = `https://wa.me/${config.whatsapp}?text=${encodeURIComponent(texto)}`;
    // Pedido enviado: se vacía el carrito y se muestra la confirmación, para que nadie lo repita por error.
    setPedidoEnviado({ numero: numeroPedido, url: urlWhatsApp, seguimiento: enlaceSeguimiento });
    vaciar();
    setTimeout(() => {
      window.location.href = urlWhatsApp;
    }, 600);
  }

  if (pedidoEnviado) {
    return (
      <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center">
        <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl px-6 py-10 text-center">
          <div className="mx-auto w-16 h-16 rounded-full bg-[var(--verde-claro)] text-[var(--verde)] flex items-center justify-center text-3xl mb-4">✓</div>
          <h2 className="text-2xl font-extrabold text-[var(--verde)]">¡Pedido enviado!</h2>
          {pedidoEnviado.numero && <p className="text-sm font-semibold mt-1">Pedido #{pedidoEnviado.numero}</p>}
          <p className="text-sm text-[var(--tinta-suave)] mt-3">
            Recibimos tu pedido. Te confirmamos por WhatsApp el stock, el total y la entrega. ¡Gracias por elegirnos!
          </p>
          {pedidoEnviado.seguimiento && (
            <a href={pedidoEnviado.seguimiento} className="mt-4 block w-full h-12 leading-[3rem] rounded-xl bg-[var(--verde-claro)] text-[var(--verde)] text-sm font-semibold">
              Ver el estado de mi pedido
            </a>
          )}
          <a href={pedidoEnviado.url} className="mt-3 block w-full h-12 leading-[3rem] rounded-xl border border-[var(--borde)] text-sm font-semibold">
            Si no se abrió WhatsApp, tocá acá
          </a>
          <button onClick={cerrar} className="btn-tienda mt-3 w-full h-14 rounded-2xl bg-[var(--acento)] text-[var(--sobre-acento)] font-bold">
            Seguir comprando
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fundir fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={cerrar}>
      <div className="subir bg-white w-full sm:max-w-lg max-h-[94vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 bg-white flex items-center justify-between px-5 pt-8 pb-4 border-b border-[var(--borde)] z-10">
          <h2 className="text-xl font-bold text-[var(--verde)]">Tu pedido</h2>
          <button onClick={cerrar} className="w-10 h-10 text-xl text-[var(--tinta-suave)]" aria-label="Cerrar">
            ✕
          </button>
        </div>

        {(config.escalones || []).length > 0 && lineas.length > 0 && (esc.envioGratis || sig || esc.descTier) && (
          <div className="px-5 pt-4">
            {esc.envioGratis ? (
              <p className="text-xs font-semibold mb-1 text-[var(--verde)]">¡Tenés envío gratis!</p>
            ) : sig ? (
              <p className="text-xs font-semibold mb-1.5 text-[var(--tinta-suave)]">
                Agregá {money(faltaParaSig)} más y aprovechá {sig.tipo === "envio_gratis" ? "el envío gratis" : `${textoBeneficio(sig, money)}`}
              </p>
            ) : (
              <p className="text-xs font-semibold mb-1 text-[var(--verde)]">¡Tenés {textoBeneficio(esc.descTier, money)}!</p>
            )}
            {sig && !esc.envioGratis && (
              <div className="h-2 rounded-full bg-[var(--fondo-suave)] overflow-hidden">
                <div className="h-full bg-[var(--acento)] rounded-full transition-all" style={{ width: `${progreso * 100}%` }} />
              </div>
            )}
          </div>
        )}

        <div className="px-5 py-3">
          {lineas.length === 0 && <p className="py-6 text-center text-[var(--tinta-suave)]">Todavía no agregaste productos.</p>}
          {lineas.map((l) => {
            const esKg = l.row.unidad === "kg";
            const paso = pasoDe(l.row);
            return (
              <div key={l.id} className="flex items-center gap-3 py-3 border-b border-[var(--borde)] last:border-0">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold leading-snug">{l.row.nombre}</p>
                  {l.row.combo_personalizado && Array.isArray(l.row.combo_detalle) && (
                    <p className="text-xs text-[var(--tinta-suave)] leading-snug mt-0.5">
                      {l.row.combo_detalle.map((c) => `${c.unidad === "kg" ? formatoCantidad(Number(c.cantidad), "kg") : Number(c.cantidad) + " ×"} ${c.nombre}`).join(" · ")}
                    </p>
                  )}
                  <p className="text-xs text-[var(--tinta-suave)] mt-0.5">
                    {esKg ? formatoCantidad(l.cantidad, "kg") : `${l.cantidad} un.`} · {esKg ? por100(l.precio) : promoNxM(l.row) && ahorroPorCantidad(l.row, l.cantidad) > 0 ? `Promo ${promoNxM(l.row).texto} aplicada` : money(promoNxM(l.row) ? l.row.precio_venta : l.precio) + " c/u"}
                  </p>
                  <button onClick={() => quitar(l.id)} className="text-xs text-[var(--tinta-suave)] underline mt-1 py-1" aria-label={`Eliminar ${l.row.nombre}`}>
                    Eliminar
                  </button>
                </div>
                <div className="flex items-center rounded-xl border border-[var(--borde)]">
                  <button
                    className="w-10 h-10 text-lg text-[var(--verde)]"
                    onClick={() => (l.cantidad - paso <= 0.0001 ? quitar(l.id) : agregar(l.id, -paso))}
                    aria-label="Quitar"
                  >
                    −
                  </button>
                  <button className="w-10 h-10 text-lg text-[var(--verde)]" onClick={() => agregar(l.id, paso)} aria-label="Agregar">
                    +
                  </button>
                </div>
                <p className="w-20 text-right text-sm font-bold">{money(l.subtotal)}</p>
              </div>
            );
          })}
          {bolsa && lineas.length > 0 && !lineas.some((l) => l.id === bolsa.id) && (
            <button
              onClick={() => agregar(bolsa.id, 1)}
              className="mt-3 w-full flex items-center gap-3 rounded-full border border-[var(--verde)] bg-[var(--fondo-suave)] pl-1.5 pr-4 py-1.5 text-left text-[var(--verde)] active:scale-[0.98] transition-transform"
              aria-label={`Agregar una bolsa de regalo, ${money(bolsa.precio)}`}
            >
              <span className="w-12 h-12 shrink-0 rounded-full overflow-hidden border-2 border-[var(--verde)] bg-white flex items-center justify-center text-xl">
                {bolsa.foto ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={bolsa.foto} alt="" className="w-full h-full object-cover" loading="lazy" decoding="async" />
                ) : (
                  "🎁"
                )}
              </span>
              <span className="flex-1 min-w-0 text-[13px] font-semibold leading-tight">
                ¿Querés agregar una bolsa de regalo?
                <span className="block font-medium opacity-80 mt-0.5">+ {money(bolsa.precio)}</span>
              </span>
              <span className="w-8 h-8 shrink-0 rounded-full bg-[var(--acento)] text-[var(--sobre-acento)] text-lg flex items-center justify-center">+</span>
            </button>
          )}
          {lineas.length > 0 && (
            confirmandoVaciar ? (
              <div className="mt-3 rounded-2xl bg-[var(--fondo-suave)] p-4">
                <p className="text-sm font-semibold mb-3">¿Vaciar todo el pedido?</p>
                <div className="flex gap-2">
                  <button onClick={() => setConfirmandoVaciar(false)} className="flex-1 h-11 rounded-xl border border-[var(--borde)] bg-white text-sm font-semibold">
                    Cancelar
                  </button>
                  <button
                    onClick={() => {
                      setConfirmandoVaciar(false);
                      vaciar();
                    }}
                    className="btn-tienda flex-1 h-11 rounded-xl bg-[var(--acento)] text-[var(--sobre-acento)] text-sm font-semibold"
                  >
                    Sí, vaciar
                  </button>
                </div>
              </div>
            ) : (
              <button onClick={() => setConfirmandoVaciar(true)} className="text-xs text-[var(--tinta-suave)] underline mt-2">
                Vaciar pedido
              </button>
            )
          )}
        </div>

        {lineas.length > 0 && (
          <div className="px-5 pb-6">
            <p className="text-sm font-semibold mb-2">¿Cómo lo recibís?</p>
            <div className="grid grid-cols-2 gap-2 mb-2">
              <Opcion activo={entrega === "retiro"} onClick={() => setEntrega("retiro")}>
                Retiro en sucursal
              </Opcion>
              <Opcion activo={entrega === "envio"} onClick={() => setEntrega("envio")}>
                Envío a domicilio
              </Opcion>
            </div>
            {entrega === "retiro" && (config.direccion || config.horario) && (
              <p className="text-xs text-[var(--tinta-suave)] mb-3">
                {config.direccion}
                {config.direccion && config.horario ? " · " : ""}
                {config.horario}
              </p>
            )}
            {reservaOn && (
              <div className="mb-4 mt-1 border-t border-[var(--borde)] pt-3">
                <p className="text-sm font-semibold mb-2">Elegí cuándo querés retirar tu box</p>
                {[["ahora", "Retiro ahora"], ["reservar", "Lo retiro otro día"]].map(([id, texto]) => (
                  <label key={id} className="flex items-center gap-2 py-1.5 text-sm cursor-pointer">
                    <input
                      type="radio"
                      name="cuando-retiro"
                      checked={cuando === id}
                      onChange={() => { setCuando(id); if (id === "ahora") setFechaRetiro(""); }}
                      className="accent-[var(--verde)] w-4 h-4"
                    />
                    <span className={cuando === id ? "font-semibold" : "text-[var(--tinta-suave)]"}>{texto}</span>
                  </label>
                ))}
                {cuando === "reservar" && (
                  <div className="mt-2">
                    <p className="text-xs text-[var(--tinta-suave)] leading-snug mb-2">
                      {res.texto || "Elegí el día en que querés pasar a buscarlo. Te lo dejamos preparado y reservado para esa fecha."}
                    </p>
                    {meses.length === 0 && <p className="text-xs text-red-600">Por ahora no hay fechas disponibles para reservar.</p>}
                    {meses.map((m) => (
                      <div key={m.k} className="mb-3">
                        <p className="text-xs font-semibold capitalize mb-1">{m.titulo}</p>
                        <div className="grid grid-cols-7 gap-1 text-center">
                          {["L", "M", "M", "J", "V", "S", "D"].map((x, ix) => (
                            <span key={ix} className="text-[10px] text-[var(--tinta-suave)]">{x}</span>
                          ))}
                          {m.celdas.map((c, ix) =>
                            c === null ? (
                              <span key={"v" + ix} />
                            ) : (
                              <button
                                key={c.iso}
                                disabled={c.estado !== "ok"}
                                onClick={() => setFechaRetiro(c.iso)}
                                className={`h-9 rounded-lg text-sm ${fechaRetiro === c.iso ? "border-2 border-[var(--verde)] bg-[var(--verde-claro)] text-[var(--verde)] font-bold" : c.estado === "ok" ? "border border-[var(--borde)] font-semibold" : "text-[var(--tinta-suave)] opacity-30"} ${c.estado === "completo" ? "line-through" : ""}`}
                              >
                                {c.n}
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    ))}
                    {fechaRetiro && (
                      <p className="mt-2 text-xs font-semibold text-[var(--verde)]">✓ Retiro reservado para el {largo(fechaRetiro)}</p>
                    )}
                  </div>
                )}
              </div>
            )}
            {entrega === "envio" && (
              <div className="mb-3">
                {!hayMapa && (
                  <input
                    value={direccion}
                    onChange={(e) => setDireccion(e.target.value)}
                    placeholder="Dirección de entrega"
                    className="w-full h-12 px-4 rounded-xl border border-[var(--borde)] bg-white outline-none focus:border-[var(--verde)] text-base"
                  />
                )}
                {hayMapa && (
                  <button
                    onClick={() => setMapaAbierto(true)}
                    className={`w-full min-h-[3rem] py-2 px-3 rounded-xl border text-sm font-semibold ${punto ? "border-[var(--verde)] bg-[var(--verde-claro)] text-[var(--verde)]" : "border-[var(--verde)] bg-white text-[var(--verde)]"}`}
                  >
                    {punto ? (
                      <>
                        📍 {direccion.trim() || "Ubicación marcada"} <span className="font-normal underline">· Cambiar</span>
                      </>
                    ) : (
                      "📍 Marcar dónde lo llevamos"
                    )}
                  </button>
                )}
                <p className={`text-xs mt-1.5 ${gratis || (calculo && !calculo.fuera) ? "text-[var(--verde)] font-semibold" : "text-[var(--tinta-suave)]"}`}>
                  {gratis
                    ? "¡Tu envío es gratis!"
                    : calculo && !calculo.fuera
                    ? `Envío a ${calculo.km.toFixed(1).replace(".", ",")} km: ${money(calculo.precio)}`
                    : calculo && calculo.fuera
                    ? "Tu ubicación queda fuera de nuestra zona de envío. Enviá el pedido y lo coordinamos por WhatsApp."
                    : "Costo de envío a coordinar con la cadetería."}
                </p>
              </div>
            )}

            <input
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Tu nombre"
              className="w-full h-12 px-4 rounded-xl border border-[var(--borde)] bg-white outline-none focus:border-[var(--verde)] text-base mb-2"
            />
            <input
              value={telefono}
              onChange={(e) => setTelefono(e.target.value)}
              placeholder="Tu WhatsApp (ej: 3584123456)"
              inputMode="tel"
              className="w-full h-12 px-4 rounded-xl border border-[var(--borde)] bg-white outline-none focus:border-[var(--verde)] text-base mb-2"
            />
            <select
              value={pago}
              onChange={(e) => setPago(e.target.value)}
              className="w-full h-12 px-3 rounded-xl border border-[var(--borde)] bg-white outline-none text-base mb-2"
            >
              <option>Efectivo</option>
              <option>Transferencia</option>
            </select>
            <textarea
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              placeholder={entrega === "envio" ? "Notas (opcional): piso, depto, entre calles, timbre..." : "Notas (opcional)"}
              rows={2}
              className="w-full px-4 py-3 rounded-xl border border-[var(--borde)] bg-white outline-none focus:border-[var(--verde)] text-base"
            />

            <div className="mt-3">
              {!cuponAbierto && !cupon ? (
                <button type="button" onClick={() => setCuponAbierto(true)} className="text-sm font-semibold text-[var(--verde)] underline">
                  ¿Tenés un cupón de descuento?
                </button>
              ) : cupon ? (
                <div className="flex items-center justify-between rounded-xl bg-[var(--verde-claro)] px-4 py-3">
                  <span className="text-sm font-semibold text-[var(--verde)]">✓ Cupón {cupon.codigo} aplicado</span>
                  <button
                    type="button"
                    onClick={() => {
                      setCupon(null);
                      setCuponCodigo("");
                      setCuponMsg("");
                    }}
                    className="text-sm text-[var(--tinta-suave)] underline"
                  >
                    Quitar
                  </button>
                </div>
              ) : (
                <div>
                  <div className="flex gap-2">
                    <input
                      value={cuponCodigo}
                      onChange={(e) => setCuponCodigo(e.target.value.toUpperCase())}
                      placeholder="Código del cupón"
                      autoCapitalize="characters"
                      className="flex-1 min-w-0 h-12 px-4 rounded-xl border border-[var(--borde)] bg-white outline-none focus:border-[var(--verde)] text-base"
                    />
                    <button
                      type="button"
                      onClick={aplicarCupon}
                      disabled={validandoCupon || !cuponCodigo.trim()}
                      className="btn-tienda h-12 px-5 rounded-xl bg-[var(--acento)] text-[var(--sobre-acento)] font-bold disabled:opacity-50"
                    >
                      {validandoCupon ? "..." : "Aplicar"}
                    </button>
                  </div>
                </div>
              )}
              {cuponMsg && <p className="text-sm text-red-700 mt-1">{cuponMsg}</p>}
              {cupon && <p className="text-xs text-[var(--tinta-suave)] mt-1">El cupón se valida otra vez al enviar el pedido.</p>}
            </div>

            <div className="mt-3">
              {gift ? (
                <div className="flex items-center justify-between rounded-xl bg-[var(--verde-claro)] px-4 py-3">
                  <span className="text-sm font-semibold text-[var(--verde)]">
                    🎁 Gift card ···{String(gift.codigo).slice(-4)} aplicada
                    <span className="block text-xs font-normal text-[var(--tinta-suave)]">Saldo disponible: {money(gift.saldo)}{giftVence ? ` · válida hasta el ${giftVence}` : ""}</span>
                  </span>
                  <button type="button" onClick={() => { setGift(null); setGiftMsg(""); }} className="text-sm text-[var(--tinta-suave)] underline">
                    Quitar
                  </button>
                </div>
              ) : !giftAbierta ? (
                <button type="button" onClick={() => setGiftAbierta(true)} className="text-sm font-semibold text-[var(--verde)] underline">
                  Tengo una gift card
                </button>
              ) : (
                <div className="flex gap-2">
                  <input
                    value={giftCodigo}
                    onChange={(e) => setGiftCodigo(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && aplicarGift()}
                    placeholder="Código de la gift card"
                    inputMode="numeric"
                    autoComplete="off"
                    className="flex-1 min-w-0 h-12 px-4 rounded-xl border border-[var(--borde)] bg-white outline-none focus:border-[var(--verde)] text-base"
                  />
                  <button
                    type="button"
                    onClick={aplicarGift}
                    disabled={validandoGift || !giftCodigo.trim()}
                    className="btn-tienda h-12 px-5 rounded-xl bg-[var(--acento)] text-[var(--sobre-acento)] font-bold disabled:opacity-50"
                  >
                    {validandoGift ? "..." : "Aplicar"}
                  </button>
                </div>
              )}
              {giftMsg && <p className="text-sm text-red-700 mt-1">{giftMsg}</p>}
            </div>

            {ahorroCombos > 0 && (
              <p className="mt-4 -mb-1 text-sm font-semibold text-[var(--verde)]">¡Te ahorraste {money(ahorroCombos)} con los combos!</p>
            )}
            {ahorroCantidad > 0 && (
              <p className="mt-4 -mb-1 text-sm font-semibold text-[var(--verde)]">¡Te ahorraste {money(ahorroCantidad)} comprando por cantidad!</p>
            )}
            <div className="flex items-center justify-between mt-4 mb-3">
              <span className="text-sm text-[var(--tinta-suave)]">Total de productos</span>
              <span className="text-xl font-extrabold">{money(total)}</span>
            </div>
            <p className="text-[11px] leading-snug text-[var(--tinta-suave)] -mt-2 mb-3">Los precios publicados son en <b>efectivo</b> o <b>transferencia</b>. Consultá por otros medios de pago presenciales.</p>
            {cupon && !usaEscalon && (
              <div className="flex items-center justify-between mb-3 -mt-1">
                <span className="text-sm text-[var(--tinta-suave)]">Descuento ({cupon.codigo})</span>
                <span className="font-bold text-[var(--verde)]">-{money(descuentoCupon)}</span>
              </div>
            )}
            {descuentoEscalon > 0 && (
              <div className="flex items-center justify-between mb-3 -mt-1">
                <span className="text-sm text-[var(--tinta-suave)]">
                  Descuento por tu compra{cupon ? " (mejor que el cupón)" : ""}
                </span>
                <span className="font-bold text-[var(--verde)]">-{money(descuentoEscalon)}</span>
              </div>
            )}
            {(costoFinal > 0 || cupon || descuentoEscalon > 0 || gift) && (
              <>
                {costoFinal > 0 && (
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm text-[var(--tinta-suave)]">Envío</span>
                    <span className="font-bold">{money(costoFinal)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between mb-3">
                  <span className="text-sm font-semibold">Total a pagar</span>
                  <span className="text-xl font-extrabold text-[var(--verde)]">{money(totalFinal)}</span>
                </div>
                {gift && (
                  <>
                    <div className="flex items-center justify-between mb-1 -mt-1">
                      <span className="text-sm text-[var(--tinta-suave)]">Gift card ···{String(gift.codigo).slice(-4)}</span>
                      <span className="font-bold text-[var(--verde)]">-{money(giftAplicado)}</span>
                    </div>
                    <div className="flex items-center justify-between mb-2 rounded-xl bg-[var(--verde-claro)] px-4 py-2.5">
                      <span className="text-sm font-semibold">{faltaPagar > 0 ? "Te falta pagar" : "Tu gift card cubre todo"}</span>
                      <span className="text-xl font-extrabold text-[var(--verde)]">{faltaPagar > 0 ? money(faltaPagar) : money(0)}</span>
                    </div>
                    <p className="text-sm text-[var(--tinta-suave)] mb-3 text-center">
                      {giftQueda > 0
                        ? `Después de este pedido te quedan ${money(giftQueda)} libres para gastar${giftVence ? ` hasta el ${giftVence}` : ""}.`
                        : "Con este pedido usás todo el saldo de tu gift card."}
                    </p>
                  </>
                )}
              </>
            )}
            {mapaAbierto && (
              <MapaEnvio
                sucursal={config.sucursal}
                zonas={config.zonasEnvio}
                inicial={punto}
                onCerrar={() => setMapaAbierto(false)}
                onConfirmar={(p, dir) => {
                  setPunto(p);
                  setDireccion(dir || "");
                  setMapaAbierto(false);
                }}
              />
            )}
            {error && <p className="text-sm text-red-700 mb-2">{error}</p>}
            <button onClick={enviar} disabled={enviando} className="w-full h-14 rounded-2xl bg-[#1fa855] hover:bg-[#188c46] disabled:opacity-60 text-white font-bold text-base active:scale-[0.99]">
              {enviando ? "Enviando..." : "Enviar pedido por WhatsApp"}
            </button>
            <p className="text-xs text-center text-[var(--tinta-suave)] mt-2">Se abre WhatsApp con tu pedido listo para enviar. Confirmamos stock y total por ahí.</p>
          </div>
        )}
      </div>
    </div>
  );
}

function Opcion({ activo, onClick, children }) {
  return (
    <button
      onClick={onClick}
      className={`h-12 rounded-xl text-sm font-semibold border ${activo ? "bg-[var(--acento)] text-[var(--sobre-acento)] border-[var(--verde)]" : "bg-white border-[var(--borde)]"}`}
    >
      {children}
    </button>
  );
}


// Suscripción al newsletter (se guarda en la base; los envíos salen desde el sistema).
function NewsletterCaja() {
  const [email, setEmail] = useState("");
  const [estado, setEstado] = useState("form"); // form | enviando | ok
  const [msg, setMsg] = useState("");

  async function enviar(e) {
    e.preventDefault();
    setEstado("enviando");
    setMsg("");
    const { data, error } = await supabase.rpc("suscribir_newsletter", { p_email: email, p_whatsapp: null, p_origen: "tienda" });
    if (error || !data) {
      setEstado("form");
      setMsg("No pudimos guardar tu mail. Probá de nuevo en un rato.");
      return;
    }
    if (data === "ok") {
      setEstado("ok");
      return;
    }
    setEstado("form");
    setMsg(data === "email_invalido" ? "Revisá el mail, parece que le falta algo." : "No pudimos guardar tu mail.");
  }

  return (
    <section className="mt-12 rounded-3xl bg-[var(--fondo-suave)] p-6 text-center text-[var(--verde)]">
      {estado === "ok" ? (
        <p className="font-extrabold text-lg">¡Gracias! Ya sos parte de Nuez Co 🌰</p>
      ) : (
        <>
          <p className="font-extrabold text-lg leading-snug">Recibí novedades y ofertas</p>
          <p className="text-sm mt-1 opacity-80">Dejanos tu mail y te avisamos de lo nuevo. Sin spam.</p>
          <form onSubmit={enviar} className="mt-4 flex flex-col sm:flex-row gap-2 max-w-md mx-auto">
            <input
              type="email"
              required
              inputMode="email"
              autoComplete="email"
              placeholder="Tu mail"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="flex-1 h-11 px-4 rounded-full border border-[var(--verde)] border-opacity-30 bg-[var(--fondo)] text-[var(--verde)] placeholder:text-[var(--verde)] placeholder:opacity-50 outline-none"
            />
            <button type="submit" disabled={estado === "enviando"} className="h-11 px-6 rounded-full bg-[var(--acento)] text-[var(--sobre-acento)] font-bold disabled:opacity-60">
              {estado === "enviando" ? "..." : "Suscribirme"}
            </button>
          </form>
          {msg && <p className="text-sm text-red-600 mt-2">{msg}</p>}
        </>
      )}
    </section>
  );
}
