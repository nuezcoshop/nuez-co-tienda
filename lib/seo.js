// Ayudas para las páginas de categorías (SEO).
export const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.nuezco.com.ar";

export function slugify(t) {
  return String(t || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const dinero = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("es-AR");

// Productos visibles en la tienda agrupados por categoría (una sola lectura, se refresca sola).
export async function productosPorCategoria(supabase) {
  const { data } = await supabase
    .from("tienda_productos")
    .select("id, nombre, unidad, precio_venta, foto_url, categoria, stock_total, descripcion, es_combo")
    .eq("combo_personalizado", false)
    .order("nombre");
  const grupos = {};
  (data || []).forEach((p) => {
    const cat = String(p.categoria || "").trim();
    if (!cat) return;
    (grupos[cat] = grupos[cat] || []).push(p);
  });
  return grupos;
}

// Una categoría vale la pena para Google solo si tiene varios productos con stock (no una página casi vacía).
export const MIN_PRODUCTOS_INDEXABLE = 3;
export const indexable = (productos) => (productos || []).filter((p) => Number(p.stock_total) > 0).length >= MIN_PRODUCTOS_INDEXABLE;
