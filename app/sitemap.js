const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.nuezco.com.ar";

// Mapa del sitio para Google. La tienda es una sola página (los productos y categorías se ven dentro de ella).
export default function sitemap() {
  return [{ url: SITE + "/", lastModified: new Date(), changeFrequency: "daily", priority: 1 }];
}
