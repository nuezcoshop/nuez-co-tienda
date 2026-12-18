import { supabase } from "@/lib/supabase";
import { coloresDesde, esHex } from "@/lib/colores";
import { tipografiaDesde, hrefFuentes } from "@/lib/tipografia";
import Mostrador from "./mostrador";

export const revalidate = 15;
export const metadata = {
  title: "Mostrador | Nuez Co",
  robots: { index: false, follow: false },
};

// Pantalla interna para el personal (sin tienda ni carrito): armar boxes y pedidos a granel que se envían a la caja.
export default async function Page() {
  let c = {};
  try {
    const cf = await supabase.from("tienda_config").select("*").eq("id", 1).maybeSingle();
    c = cf.data || {};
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
      <Mostrador logo={c.logo_url || ""} nombre={c.nombre || "Nuez Co"} />
    </div>
  );
}
