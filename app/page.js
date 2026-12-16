import { supabase } from "@/lib/supabase";
import { coloresDesde, esHex } from "@/lib/colores";
import VistaPrevia from "./vista-previa";
import { tipografiaDesde, hrefFuentes } from "@/lib/tipografia";
import { limpiarEscalones } from "./escalones";
import Tienda from "./tienda";
import Popup from "./popup";
import Visitas from "./visitas";
import { slugify } from "@/lib/seo";

// La página se genera en el servidor y se refresca sola cada 60 segundos:
// carga rápido en el celular y no consulta la base en cada visita.
export const revalidate = 15;

const enlacePopup = (l) => {
  const t = String(l || "").trim();
  return !t ? "" : /^https?:\/\//i.test(t) ? t : "https://" + t;
};

export default async function Page() {
  const [prod, ban, cfg, catf, dest, arm, res, gift, colec, pags] = await Promise.all([
    supabase.from("tienda_productos").select("*").eq("combo_personalizado", false).order("nombre"),
    supabase.from("tienda_banners").select("*").order("orden"),
    // Datos editables desde la pantalla "Tienda online" del sistema. Si todavía no existen,
    // se usan los valores cargados en Vercel como respaldo.
    supabase.from("tienda_config").select("*").eq("id", 1).maybeSingle(),
    supabase.from("tienda_categorias_fotos").select("categoria, url"),
    supabase.from("tienda_destacados").select("producto_id, orden").order("orden"),
    // "Armá tu box": se muestra solo si está habilitado en el sistema y hay bandejas.
    supabase.rpc("armador_estado"),
    // Reservas para otra fecha de retiro (se prende y se configura desde el POS).
    supabase.rpc("reservas_estado"),
    // Gift cards digitales: visibles solo si se activan desde el sistema.
    supabase.rpc("gift_card_tienda_config"),
    supabase.rpc("tienda_colecciones_activas"),
    supabase.from("tienda_paginas").select("slug, titulo").eq("activa", true).order("orden"),
  ]);
  const c = cfg.data || {};

  const config = {
    nombre: c.nombre || process.env.NEXT_PUBLIC_NOMBRE_TIENDA || "Nuez Co",
    whatsapp: String(c.whatsapp || process.env.NEXT_PUBLIC_WHATSAPP || "").replace(/\D/g, ""),
    direccion: c.direccion || process.env.NEXT_PUBLIC_DIRECCION_SUCURSAL || "",
    horario: c.horario || process.env.NEXT_PUBLIC_HORARIO || "",
    envioGratisDesde:
      c.envio_gratis_desde !== null && c.envio_gratis_desde !== undefined
        ? Number(c.envio_gratis_desde) || 0
        : Number(process.env.NEXT_PUBLIC_ENVIO_GRATIS_DESDE) || 0,
    escalones: limpiarEscalones(c.escalones, c.envio_gratis_desde !== null && c.envio_gratis_desde !== undefined ? Number(c.envio_gratis_desde) || 0 : Number(process.env.NEXT_PUBLIC_ENVIO_GRATIS_DESDE) || 0),
    bienvenida: c.bienvenida || "",
    instagram: c.instagram || "",
    armador: !!(arm && arm.data && arm.data.activo && arm.data.disponible),
    reservas: res && res.data && res.data.activo ? res.data : { activo: false },
    giftActivo: !!(gift && gift.data && gift.data.activo),
    paginas: Array.isArray(pags && pags.data) ? pags.data : [],
    colecciones: Array.isArray(colec && colec.data)
      ? colec.data.map((x) => ({ id: String(x.id), nombre: String(x.nombre || ""), icono: x.icono || "", ids: (x.ids || []).map(String) })).filter((x) => x.nombre)
      : [],
    giftTextos: {
      titulo: c.gift_titulo || "Regalá una gift card",
      texto: c.gift_texto || "Elegí el monto y le llega por mail a quien quieras, el día que quieras.",
      boton: c.gift_boton || "Regalar una gift card",
      menu: c.gift_menu || "Gift card regalo",
    },
    armadorTextos: { titulo: c.armador_titulo || "", texto: c.armador_texto || "", boton: c.armador_boton || "" },
    bolsa: { activa: !!c.bolsa_activa, productoId: c.bolsa_producto_id ? String(c.bolsa_producto_id) : "", foto: c.bolsa_foto || "" },
    cintaVelocidad: Math.min(10, Math.max(1, Math.round(Number(c.cinta_velocidad) || 4))),
    cinta: String(c.cinta_texto || "").split(/\r?\n/).map((t) => t.trim()).filter(Boolean).slice(0, 6),
    logo: c.logo_url || "",
    sucursal:
      c.sucursal_lat !== null && c.sucursal_lat !== undefined && c.sucursal_lng !== null && c.sucursal_lng !== undefined
        ? { lat: Number(c.sucursal_lat), lng: Number(c.sucursal_lng) }
        : null,
    destacadosTitulo: c.destacados_titulo || "Novedades",
    ubicacionLink: c.ubicacion_link || "",
    zonasEnvio: Array.isArray(c.zonas_envio) ? c.zonas_envio : [],
    categoriasOrden: Array.isArray(c.categorias_orden) ? c.categorias_orden.map(String) : [],
    bloquesInicio: c.bloques_inicio && typeof c.bloques_inicio === "object" ? c.bloques_inicio : {},
    nosotros: {
      activo: !!c.nosotros_activo,
      titulo: c.nosotros_titulo || "Nuestra historia",
      subtitulo: c.nosotros_subtitulo || "",
      texto: c.nosotros_texto || "",
      foto: c.nosotros_foto || "",
    },
  };

  // Color principal elegido en el sistema (si no hay, queda el verde de siempre).
  const colores = coloresDesde(c.color_principal, c.color_fondo, c.color_acento);
  // Tipografía, tamaños y colores de texto (si no se eligió nada, no se agrega nada).
  const tipo = tipografiaDesde(c);
  const hrefTipo = hrefFuentes(c);
  const estilosTipo = (
    <>
      {hrefTipo && (
        <>
          <link rel="preconnect" href="https://fonts.googleapis.com" />
          <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
          <link rel="stylesheet" href={hrefTipo} />
        </>
      )}
      {tipo.css && <style id="nz-tipo-css">{tipo.css}</style>}
    </>
  );
  const categoriasSeo = [...new Set((prod.data || []).map((x) => String(x.categoria || "").trim()).filter(Boolean))];
  const fotosCategorias = {};
  (catf.data || []).forEach((f) => (fotosCategorias[f.categoria] = f.url));

  // Tienda en pausa: se muestra solo el mensaje elegido en el sistema.
  if (c.pausa_activa) {
    return (
      <div className="nz-tema" style={{ ...colores, ...tipo.vars, color: "var(--tinta)" }}>
      {estilosTipo}
        {esHex(c.color_fondo) && <style>{`html,body{background:${c.color_fondo}}`}</style>}
        <main className="min-h-screen flex flex-col items-center justify-center text-center px-6" style={{ background: "var(--fondo, #fff)" }}>
          {config.logo && <img src={config.logo} alt={config.nombre} className="h-20 w-auto mb-6 object-contain" />}
          <h1 className="text-2xl font-extrabold mb-3" style={{ color: "var(--verde, #2f7a55)" }}>{config.nombre}</h1>
          <p className="max-w-md text-base font-semibold whitespace-pre-line">
            {String(c.pausa_mensaje || "").trim() || "Tienda deshabilitada temporalmente. Volvemos en unos minutos."}
          </p>
        </main>
      </div>
    );
  }

  // Pop up: activo y, si hay fecha límite, hasta el final de ese día (hora de Argentina).
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const popupVigente = !!c.popup_activo && !!String(c.popup_titulo || "").trim() && (!c.popup_hasta || String(c.popup_hasta).slice(0, 10) >= hoy);

  // Datos para Google (negocio local): aparecen en el panel del negocio y en Maps/búsquedas.
  const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.nuezco.com.ar";
  const negocio = {
    "@context": "https://schema.org",
    "@type": "Store",
    "@id": SITE + "/#negocio",
    name: config.nombre,
    url: SITE + "/",
    image: SITE + "/icon.png",
    logo: SITE + "/icon.png",
    description: String(c.seo_descripcion || "").trim() || "Dietética y tienda natural en Río Cuarto.",
    ...(config.whatsapp ? { telephone: "+" + config.whatsapp } : {}),
    address: {
      "@type": "PostalAddress",
      streetAddress: config.direccion || undefined,
      addressLocality: "Río Cuarto",
      addressRegion: "Córdoba",
      addressCountry: "AR",
    },
    ...(config.sucursal ? { geo: { "@type": "GeoCoordinates", latitude: config.sucursal.lat, longitude: config.sucursal.lng } } : {}),
    ...(config.instagram ? { sameAs: [config.instagram] } : {}),
    areaServed: "Río Cuarto, Córdoba, Argentina",
    currenciesAccepted: "ARS",
  };
  const sitio = { "@context": "https://schema.org", "@type": "WebSite", name: config.nombre, url: SITE + "/", inLanguage: "es-AR" };

  return (
    <div className="nz-tema" style={{ ...colores, ...tipo.vars, color: "var(--tinta)" }}>
      {estilosTipo}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify([negocio, sitio]) }} />
      <VistaPrevia />
      <Visitas />
      {popupVigente && (
        <Popup titulo={String(c.popup_titulo).trim()} boton={String(c.popup_boton || "").trim()} link={enlacePopup(c.popup_link)} letraChica={String(c.popup_letra_chica || "").trim()} />
      )}
      {esHex(c.color_fondo) && <style>{`html,body{background:${c.color_fondo}}`}</style>}
      <Tienda
        productos={prod.data || []}
        banners={ban.data || []}
        destacados={(dest.data || []).map((d) => String(d.producto_id))}
        config={config} fotosCategorias={fotosCategorias} hayError={!!prod.error} />
      {categoriasSeo.length > 0 && (
        <nav aria-label="Categorías" className="sr-only">
          <p className="font-semibold mb-1">Explorá por categoría</p>
          <p className="leading-relaxed">
            {categoriasSeo.map((cat, i) => (
              <span key={cat}>
                {i > 0 && " · "}
                <a href={`/categoria/${slugify(cat)}`} className="underline">{cat}</a>
              </span>
            ))}
          </p>
        </nav>
      )}
    </div>
  );
}
