const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.nuezco.com.ar";

// Le dice a Google qué puede leer. Los pedidos, pagos y bajas de mails son privados: no se indexan.
export default function robots() {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/pedido/", "/pagar", "/baja-aviso", "/baja-newsletter", "/mostrador"] }],
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}
