import { permanentRedirect } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { coloresDesde } from "@/lib/colores";
import { SITE, slugify, dinero, productosPorCategoria, indexable } from "@/lib/seo";

// Página de una categoría para Google ("Frutos secos en Río Cuarto"). Para comprar, cada producto lleva a la tienda.
export const revalidate = 300;

async function cargar(slug) {
  const grupos = await productosPorCategoria(supabase);
  const nombre = Object.keys(grupos).find((c) => slugify(c) === slug);
  if (nombre) return { nombre, productos: grupos[nombre] };
  // Enlaces viejos que Google todavía conserva (categoría renombrada): se llevan a la actual más parecida, o a la portada.
  const parecida = Object.keys(grupos).find((c) => slugify(c).startsWith(slug + "-") || slug.startsWith(slugify(c) + "-"));
  return { redirigir: parecida ? `/categoria/${slugify(parecida)}` : "/" };
}

export async function generateMetadata({ params }) {
  const d = await cargar(params.slug);
  if (d.redirigir) return { title: "Nuez Co", robots: { index: false } };
  const ejemplos = d.productos.slice(0, 4).map((p) => p.nombre).join(", ");
  const titulo = `${d.nombre} en Río Cuarto | Nuez Co`;
  const descripcion = `${d.nombre} en Río Cuarto: ${ejemplos} y más. Comprá online con envío a domicilio o retiro en Nuez Co, dietética y tienda natural.`.slice(0, 158);
  const foto = d.productos.find((p) => p.foto_url)?.foto_url;
  return {
    title: titulo,
    description: descripcion,
    robots: indexable(d.productos) ? { index: true, follow: true } : { index: false, follow: true },
    alternates: { canonical: `/categoria/${params.slug}` },
    openGraph: { title: titulo, description: descripcion, url: `/categoria/${params.slug}`, type: "website", locale: "es_AR", ...(foto ? { images: [{ url: foto }] } : {}) },
  };
}

export default async function Categoria({ params }) {
  const d = await cargar(params.slug);
  if (d.redirigir) permanentRedirect(d.redirigir);
  const { data: c } = await supabase.from("tienda_config").select("color_principal, color_fondo, color_acento, nombre").eq("id", 1).maybeSingle();
  const colores = coloresDesde(c?.color_principal, c?.color_fondo, c?.color_acento);
  const nombreTienda = c?.nombre || "Nuez Co";
  const url = `${SITE}/categoria/${params.slug}`;
  const enlaceTienda = (extra) => `/?categoria=${encodeURIComponent(d.nombre)}${extra || ""}`;

  const json = [
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: `${d.nombre} en Río Cuarto`,
      url,
      isPartOf: { "@type": "WebSite", name: nombreTienda, url: SITE + "/" },
      mainEntity: {
        "@type": "ItemList",
        itemListElement: d.productos.slice(0, 50).map((p, i) => ({ "@type": "ListItem", position: i + 1, name: p.nombre, url: `${SITE}/?producto=${p.id}` })),
      },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: nombreTienda, item: SITE + "/" },
        { "@type": "ListItem", position: 2, name: d.nombre, item: url },
      ],
    },
  ];

  return (
    <div style={{ ...colores, background: "var(--fondo, #fff)", color: "var(--tinta, #222)", minHeight: "100vh" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(json) }} />
      <main className="max-w-5xl mx-auto px-4 py-8">
        <nav className="text-sm mb-4" aria-label="Ruta">
          <a href="/" className="underline">{nombreTienda}</a> <span>›</span> <span>{d.nombre}</span>
        </nav>
        <h1 className="text-3xl font-extrabold mb-2">{d.nombre} en Río Cuarto</h1>
        <p className="mb-6 max-w-2xl">
          {d.productos.length} productos de {d.nombre.toLowerCase()} en {nombreTienda}, dietética y tienda natural. Elegí lo que necesitás y cerrá tu pedido online, con envío a domicilio o retiro en el local.
        </p>
        <a href={enlaceTienda()} className="inline-block rounded-full px-5 py-2.5 font-semibold mb-8" style={{ background: "var(--acento, #2f7a55)", color: "var(--sobre-acento, #fff)" }}>
          Comprar {d.nombre} en la tienda
        </a>
        <ul className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {d.productos.map((p) => {
            const sinStock = Number(p.stock_total) <= 0;
            return (
              <li key={p.id} className="rounded-2xl overflow-hidden border border-black/10 bg-white/60">
                <a href={`/?producto=${p.id}`} className="block">
                  {p.foto_url ? (
                    <img src={p.foto_url} alt={p.nombre} loading="lazy" className="w-full aspect-square object-cover" />
                  ) : (
                    <div className="w-full aspect-square bg-black/5" />
                  )}
                  <div className="p-3">
                    <h2 className="text-sm font-semibold leading-snug">{p.nombre}</h2>
                    <p className="text-sm mt-1 font-bold">
                      {dinero(p.precio_venta)}
                      {p.unidad === "kg" ? " / kg" : ""}
                    </p>
                    {sinStock && <p className="text-xs mt-0.5 opacity-70">Sin stock por ahora</p>}
                  </div>
                </a>
              </li>
            );
          })}
        </ul>
      </main>
    </div>
  );
}
