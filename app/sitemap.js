import { supabase } from "@/lib/supabase";
import { SITE, slugify, productosPorCategoria, indexable } from "@/lib/seo";

export const revalidate = 3600;

// Mapa del sitio para Google: la portada y una página por cada categoría con suficientes productos disponibles.
export default async function sitemap() {
  const base = [{ url: SITE + "/", lastModified: new Date(), changeFrequency: "daily", priority: 1 }];
  try {
    const grupos = await productosPorCategoria(supabase);
    const cats = Object.keys(grupos).filter((c) => indexable(grupos[c])).map((c) => ({ url: `${SITE}/categoria/${slugify(c)}`, lastModified: new Date(), changeFrequency: "weekly", priority: 0.8 }));
    return [...base, ...cats];
  } catch (e) {
    return base;
  }
}
