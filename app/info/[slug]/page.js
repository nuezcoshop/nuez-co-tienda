import { notFound } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { coloresDesde, esHex } from "@/lib/colores";
import { tipografiaDesde, hrefFuentes } from "@/lib/tipografia";

// Páginas de información (¿Cómo comprar?, Medios de pago, Envíos...). El texto se edita desde el POS (Tienda online).
export const revalidate = 15;

async function cargar(slug) {
  const { data } = await supabase.from("tienda_paginas").select("slug, titulo, contenido").eq("slug", slug).eq("activa", true).maybeSingle();
  return data || null;
}

export async function generateMetadata({ params }) {
  const p = await cargar(params.slug);
  if (!p) return { title: "Página no encontrada", robots: { index: false } };
  return { title: `${p.titulo} | Nuez Co`, alternates: { canonical: `/info/${p.slug}` } };
}

// Formato simple: "## Título", "- viñeta" y párrafos separados por una línea en blanco. Nunca se interpreta HTML.
function Contenido({ texto }) {
  const bloques = [];
  let lista = null;
  let parrafo = [];
  const cerrarParrafo = () => {
    if (parrafo.length) bloques.push({ t: "p", v: parrafo.join(" ") });
    parrafo = [];
  };
  const cerrarLista = () => {
    if (lista) bloques.push({ t: "ul", v: lista });
    lista = null;
  };
  String(texto || "").split("\n").forEach((linea) => {
    const l = linea.trim();
    if (!l) {
      cerrarParrafo();
      cerrarLista();
    } else if (l.startsWith("## ")) {
      cerrarParrafo();
      cerrarLista();
      bloques.push({ t: "h", v: l.slice(3) });
    } else if (l.startsWith("- ")) {
      cerrarParrafo();
      (lista = lista || []).push(l.slice(2));
    } else {
      cerrarLista();
      parrafo.push(l);
    }
  });
  cerrarParrafo();
  cerrarLista();
  return bloques.map((b, i) =>
    b.t === "h" ? (
      <h2 key={i} className="text-xl font-extrabold text-[var(--verde)] mt-8 mb-2">{b.v}</h2>
    ) : b.t === "ul" ? (
      <ul key={i} className="space-y-2 my-3">
        {b.v.map((x, j) => (
          <li key={j} className="flex gap-3 leading-snug">
            <span className="mt-2 w-1.5 h-1.5 rounded-full bg-[var(--acento)] shrink-0" />
            <span>{x}</span>
          </li>
        ))}
      </ul>
    ) : (
      <p key={i} className="leading-relaxed my-3 text-[var(--tinta-suave)]">{b.v}</p>
    )
  );
}

export default async function Pagina({ params }) {
  const p = await cargar(params.slug);
  if (!p) notFound();
  const { data: c } = await supabase.from("tienda_config").select("*").eq("id", 1).maybeSingle();
  const cfg = c || {};
  const colores = coloresDesde(cfg.color_principal, cfg.color_fondo, cfg.color_acento);
  const tipo = tipografiaDesde(cfg);
  const hrefTipo = hrefFuentes(cfg);
  const nombre = cfg.nombre || "Nuez Co";
  const wa = cfg.whatsapp ? `https://wa.me/${cfg.whatsapp}?text=${encodeURIComponent(`Hola ${nombre}! Quería hacerles una consulta.`)}` : "";
  return (
    <div className="nz-tema min-h-screen" style={{ ...colores, ...tipo.vars, color: "var(--tinta)", background: "var(--fondo, #fff)" }}>
      {hrefTipo && (
        <>
          <link rel="preconnect" href="https://fonts.googleapis.com" />
          <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
          <link rel="stylesheet" href={hrefTipo} />
        </>
      )}
      {tipo.css && <style id="nz-tipo-css">{tipo.css}</style>}
      {esHex(cfg.color_fondo) && <style>{`html,body{background:${cfg.color_fondo}}`}</style>}
      <header className="flex items-center justify-between px-5 py-4 border-b border-[var(--borde)]">
        <a href="/" className="text-sm font-semibold text-[var(--verde)]">← Volver a la tienda</a>
        {cfg.logo_url ? <img src={cfg.logo_url} alt={nombre} className="h-8 w-auto" /> : <span className="font-extrabold text-[var(--verde)]">{nombre}</span>}
      </header>
      <main className="max-w-xl mx-auto px-5 py-8">
        <h1 className="text-3xl font-extrabold text-[var(--verde)] mb-2">{p.titulo}</h1>
        <Contenido texto={p.contenido} />
        <div className="mt-10 flex flex-col gap-3">
          <a href="/" className="btn-tienda block text-center h-12 leading-[2.75rem] rounded-full border-2 border-[var(--verde)] bg-[var(--acento)] text-[var(--sobre-acento)] font-bold">Ir a la tienda</a>
          {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="block text-center h-12 leading-[2.75rem] rounded-full border-2 border-[var(--verde)] text-[var(--verde)] font-bold">Escribinos por WhatsApp</a>}
        </div>
      </main>
    </div>
  );
}
