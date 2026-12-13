import { supabase } from "@/lib/supabase";
import { coloresDesde, esHex } from "@/lib/colores";
import { tipografiaDesde, hrefFuentes } from "@/lib/tipografia";
import Regalar from "./regalar";

export const revalidate = 15;
export const metadata = { title: "Regalá una gift card | Nuez Co", description: "Regalá una gift card de Nuez Co: elegí el monto y le llega por mail el día que quieras." };

export default async function Page() {
  let c = {};
  let inicial = null;
  try {
    const [cf, g] = await Promise.all([
      supabase.from("tienda_config").select("*").eq("id", 1).maybeSingle(),
      supabase.rpc("gift_card_tienda_config"),
    ]);
    c = cf.data || {};
    inicial = g && g.data ? g.data : null;
  } catch (e) {
    c = {};
  }
  const colores = coloresDesde(c.color_principal, c.color_fondo, c.color_acento);
  const tipo = tipografiaDesde(c);
  const hrefTipo = hrefFuentes(c);
  return (
    <div className="nz-tema" style={{ ...colores, ...tipo.vars, color: "var(--tinta)" }}>
      {hrefTipo && (
        <>
          <link rel="preconnect" href="https://fonts.googleapis.com" />
          <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
          <link rel="stylesheet" href={hrefTipo} />
        </>
      )}
      {tipo.css && <style id="nz-tipo-css">{tipo.css}</style>}
      {esHex(c.color_fondo) && <style>{`html,body{background:${c.color_fondo}}`}</style>}
      <Regalar inicial={inicial} logo={c.logo_url || ""} nombre={c.nombre || "Nuez Co"} />
    </div>
  );
}
