"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { money } from "@/lib/catalogo";
import ArmadorBox from "../armador-box";

const RAPIDOS = [50, 100, 150, 200, 250, 300, 400, 500, 750, 1000];

const gTxt = (g) => (g >= 1000 ? `${(g / 1000).toLocaleString("es-AR", { maximumFractionDigits: 3 })} kg` : `${g} g`);

// Precio por kg según la cantidad (mismos tramos que el POS).
function precioKg(p, kg) {
  let precio = Number(p.precio) || 0;
  for (const t of [...(p.rangos || [])].sort((a, b) => a.desde - b.desde)) {
    if (kg >= Number(t.desde)) precio = Number(t.precio);
  }
  return precio;
}
const totalDe = (p, g) => Math.round((g / 1000) * precioKg(p, g / 1000));

export default function Mostrador({ logo, nombre }) {
  const [token, setToken] = useState("");
  const [quien, setQuien] = useState(undefined); // undefined = validando, null = inválido
  const [vista, setVista] = useState("home");

  useEffect(() => {
    const k = String(new URLSearchParams(window.location.search).get("k") || "").replace(/[^a-z0-9]/gi, "").slice(0, 80);
    setToken(k);
    if (!k) return setQuien(null);
    supabase.rpc("mostrador_validar", { p_token: k }).then(({ data }) => setQuien(data || null));
  }, []);

  if (quien === undefined) return <p className="p-8 text-center text-[var(--tinta-suave)]">Cargando…</p>;
  if (quien === null)
    return (
      <div className="min-h-screen flex items-center justify-center p-8 text-center">
        <p className="text-[var(--tinta-suave)]">Esta pantalla es solo para el personal. Pedí el link de acceso.</p>
      </div>
    );

  if (vista === "granel") return <Granel token={token} quien={quien} volver={() => setVista("home")} />;

  return (
    <div className="min-h-screen bg-[var(--fondo)] flex flex-col items-center justify-center p-6 gap-6">
      {logo ? <img src={logo} alt={nombre} className="h-14 w-auto" /> : <p className="t-titulo text-2xl">{nombre}</p>}
      <p className="text-sm text-[var(--tinta-suave)]">Mostrador · {quien}</p>
      <div className="w-full max-w-md grid gap-4">
        <button onClick={() => setVista("granel")} className="btn-tienda h-28 rounded-3xl bg-[var(--acento)] text-[var(--sobre-acento)] text-xl font-bold active:scale-[0.99]">
          Pedido a granel
          <span className="block text-sm font-medium opacity-80 mt-1">Elegí el producto y el peso</span>
        </button>
        <button onClick={() => setVista("box")} className="btn-tienda h-28 rounded-3xl bg-[var(--verde)] text-[var(--fondo)] text-xl font-bold active:scale-[0.99]">
          Armar box
          <span className="block text-sm font-medium opacity-80 mt-1">Personalizado con el cliente</span>
        </button>
      </div>
      {vista === "box" && <ArmadorBox cerrar={() => setVista("home")} alAgregar={() => {}} mostrador={{ token, nombre: quien }} />}
    </div>
  );
}

function Granel({ token, quien, volver }) {
  const [cat, setCat] = useState(undefined);
  const [error, setError] = useState("");
  const [busca, setBusca] = useState("");
  const [categoria, setCategoria] = useState("Todas");
  const [pedido, setPedido] = useState([]); // { id, g }
  const [elegido, setElegido] = useState(null); // producto en el teclado
  const [cliente, setCliente] = useState("");
  const [verPedido, setVerPedido] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [hecho, setHecho] = useState(false);

  async function cargar() {
    const { data, error: e } = await supabase.rpc("mostrador_granel_catalogo", { p_token: token });
    if (e || !Array.isArray(data)) return setError("No se pudo cargar los productos. Probá de nuevo.");
    setCat(data);
  }
  useEffect(() => {
    cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const porId = useMemo(() => Object.fromEntries((cat || []).map((p) => [p.id, p])), [cat]);
  const categorias = useMemo(() => ["Todas", ...Array.from(new Set((cat || []).map((p) => p.categoria)))], [cat]);
  const visibles = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (cat || []).filter((p) => (categoria === "Todas" || p.categoria === categoria) && (!q || p.nombre.toLowerCase().includes(q)));
  }, [cat, busca, categoria]);

  const lineas = pedido.filter((l) => porId[l.id]);
  const total = lineas.reduce((a, l) => a + totalDe(porId[l.id], l.g), 0);
  const gDe = (id) => pedido.find((l) => l.id === id)?.g || 0;

  function guardarLinea(id, g) {
    setPedido((prev) => {
      const sin = prev.filter((l) => l.id !== id);
      return g > 0 ? [...sin, { id, g }] : sin;
    });
    setElegido(null);
  }

  async function enviar() {
    if (!lineas.length || enviando) return;
    setEnviando(true);
    setError("");
    const { data, error: e } = await supabase.rpc("mostrador_granel_enviar", {
      p_token: token,
      p_items: lineas.map((l) => ({ producto_id: l.id, cantidad: l.g / 1000 })),
      p_cliente: cliente || null,
    });
    setEnviando(false);
    if (e || !data || !data.ok) {
      setError((data && data.mensaje) || "No se pudo enviar a caja. Probá de nuevo.");
      cargar();
      return;
    }
    setHecho(true);
  }
  function nuevo() {
    setPedido([]);
    setCliente("");
    setHecho(false);
    setVerPedido(false);
    cargar();
  }

  if (hecho)
    return (
      <div className="min-h-screen bg-[var(--fondo)] flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 rounded-full bg-[var(--verde)] text-[var(--fondo)] flex items-center justify-center text-4xl">✓</div>
        <p className="t-titulo text-3xl font-light mt-4" style={{ fontWeight: 300 }}>Enviado a caja</p>
        <p className="text-[var(--tinta-suave)] mt-2">El cajero lo retoma desde ventas en espera.</p>
        <button onClick={nuevo} className="btn-tienda mt-8 h-14 px-10 rounded-2xl bg-[var(--acento)] text-[var(--sobre-acento)] font-bold text-lg">Nuevo pedido</button>
      </div>
    );

  const panel = (
    <div className="flex flex-col h-full">
      <p className="font-semibold text-lg">Pedido</p>
      <input value={cliente} onChange={(e) => setCliente(e.target.value)} placeholder="Nombre del cliente (opcional)" maxLength={40} className="mt-2 h-11 px-3 rounded-xl border border-[var(--borde)] bg-[var(--fondo)] outline-none text-sm" />
      <div className="flex-1 overflow-y-auto mt-3 space-y-2 min-h-[80px]">
        {lineas.length === 0 && <p className="text-sm text-[var(--tinta-suave)]">Todavía no hay productos. Tocá uno para elegir el peso.</p>}
        {lineas.map((l) => {
          const p = porId[l.id];
          return (
            <div key={l.id} className="flex items-center gap-2 border border-[var(--borde)] rounded-xl p-2">
              <button onClick={() => setElegido(p)} className="flex-1 min-w-0 text-left">
                <span className="block text-sm font-semibold leading-snug truncate">{p.nombre}</span>
                <span className="block text-xs text-[var(--tinta-suave)]">{gTxt(l.g)} · tocá para cambiar</span>
              </button>
              <span className="text-sm font-bold">{money(totalDe(p, l.g))}</span>
              <button onClick={() => guardarLinea(l.id, 0)} aria-label="Quitar" className="w-9 h-9 rounded-full bg-[var(--fondo-suave)]">✕</button>
            </div>
          );
        })}
      </div>
      {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
      <div className="flex justify-between items-center mt-3 text-lg font-bold">
        <span>Total</span>
        <span>{money(total)}</span>
      </div>
      <button onClick={enviar} disabled={!lineas.length || enviando} className="btn-tienda mt-3 h-14 rounded-2xl bg-[var(--acento)] text-[var(--sobre-acento)] font-bold text-lg disabled:opacity-50">
        {enviando ? "Enviando…" : "Enviar a caja"}
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-[var(--fondo)] md:grid md:grid-cols-[1fr_360px]">
      <div className="p-4 pb-28 md:pb-4 min-w-0">
        <div className="flex items-center gap-3">
          <button onClick={volver} className="w-11 h-11 rounded-full bg-[var(--fondo-suave)] text-xl" aria-label="Volver">←</button>
          <h1 className="t-titulo text-2xl font-light flex-1" style={{ fontWeight: 300 }}>Pedido a granel</h1>
          <span className="text-xs text-[var(--tinta-suave)]">{quien}</span>
        </div>
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar producto…" className="mt-3 w-full h-12 px-4 rounded-2xl border border-[var(--borde)] bg-[var(--fondo)] outline-none" />
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {categorias.map((c) => (
            <button key={c} onClick={() => setCategoria(c)} className={`shrink-0 h-10 px-4 rounded-full border text-sm font-semibold ${categoria === c ? "bg-[var(--verde)] text-[var(--fondo)] border-[var(--verde)]" : "border-[var(--borde)]"}`}>{c}</button>
          ))}
        </div>
        {cat === undefined && !error && <p className="py-10 text-center text-[var(--tinta-suave)]">Cargando productos…</p>}
        {error && cat === undefined && <p className="py-10 text-center text-red-600">{error}</p>}
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {visibles.map((p) => {
            const g = gDe(p.id);
            return (
              <button key={p.id} onClick={() => setElegido(p)} className="relative text-left rounded-2xl border border-[var(--borde)] overflow-hidden active:scale-[0.98] bg-[var(--fondo)]">
                <div className="aspect-square bg-[var(--fondo-suave)] flex items-center justify-center">
                  {p.foto ? <img src={p.foto} alt={p.nombre} loading="lazy" decoding="async" className="w-full h-full object-cover" /> : <span className="text-4xl">🌰</span>}
                </div>
                <div className="p-2.5">
                  <p className="text-sm font-semibold leading-snug line-clamp-2 min-h-[2.5rem]">{p.nombre}</p>
                  <p className="text-xs text-[var(--tinta-suave)] mt-0.5">{money(precioKg(p, 0.1) / 10)} / 100 g</p>
                </div>
                {g > 0 && <span className="absolute top-2 right-2 bg-[var(--verde)] text-[var(--fondo)] text-xs font-bold px-2.5 py-1 rounded-full">{gTxt(g)}</span>}
              </button>
            );
          })}
        </div>
        {cat && visibles.length === 0 && <p className="py-10 text-center text-[var(--tinta-suave)]">No hay productos con esa búsqueda.</p>}
      </div>

      <aside className="hidden md:block sticky top-0 h-screen border-l border-[var(--borde)] p-4 bg-[var(--fondo-suave)]">{panel}</aside>

      <div className="md:hidden fixed bottom-0 inset-x-0 p-3 bg-[var(--fondo)] border-t border-[var(--borde)]">
        <button onClick={() => setVerPedido(true)} className="btn-tienda w-full h-14 rounded-2xl bg-[var(--acento)] text-[var(--sobre-acento)] font-bold flex items-center justify-between px-5">
          <span>Ver pedido ({lineas.length})</span>
          <span>{money(total)}</span>
        </button>
      </div>
      {verPedido && (
        <div className="md:hidden fixed inset-0 z-40 bg-black/50 flex items-end" onClick={() => setVerPedido(false)}>
          <div className="bg-[var(--fondo)] w-full max-h-[90dvh] h-[80dvh] rounded-t-3xl p-4" onClick={(e) => e.stopPropagation()}>{panel}</div>
        </div>
      )}

      {elegido && <Peso p={elegido} inicial={gDe(elegido.id)} cerrar={() => setElegido(null)} aceptar={(g) => guardarLinea(elegido.id, g)} />}
    </div>
  );
}

function Peso({ p, inicial, cerrar, aceptar }) {
  const [g, setG] = useState(inicial || 0);
  const [fresco, setFresco] = useState(true); // el próximo dígito reemplaza el valor
  const stockG = p.stock === null || p.stock === undefined ? Infinity : Math.round(Number(p.stock) * 1000);
  const pasa = g > stockG;

  const fijar = (v) => {
    setG(Math.max(0, Math.min(50000, v)));
    setFresco(true);
  };
  const digito = (d) => {
    setG((x) => Math.min(50000, fresco ? d : x * 10 + d));
    setFresco(false);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={cerrar}>
      <div className="bg-[var(--fondo)] w-full sm:max-w-md max-h-[96dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3">
          <div className="w-14 h-14 rounded-xl bg-[var(--fondo-suave)] overflow-hidden shrink-0 flex items-center justify-center">
            {p.foto ? <img src={p.foto} alt="" className="w-full h-full object-cover" /> : <span className="text-2xl">🌰</span>}
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-semibold leading-snug">{p.nombre}</p>
            <p className="text-xs text-[var(--tinta-suave)]">{money(precioKg(p, g / 1000 || 0.1) / 10)} cada 100 g</p>
          </div>
          <button onClick={cerrar} className="w-10 h-10 rounded-full bg-[var(--fondo-suave)]" aria-label="Cerrar">✕</button>
        </div>

        <div className="mt-3 text-center">
          <p className="text-5xl font-bold tracking-tight">{g} <span className="text-2xl font-semibold">g</span></p>
          <p className="text-xl font-semibold text-[var(--verde)] mt-1">{money(totalDe(p, g))}</p>
          {pasa && <p className="text-sm text-red-600 mt-1">Solo hay {stockG} g en stock.</p>}
        </div>

        <div className="mt-3 grid grid-cols-5 gap-2">
          {RAPIDOS.map((r) => (
            <button key={r} onClick={() => fijar(r)} className={`h-12 rounded-xl border text-sm font-bold ${g === r ? "bg-[var(--verde)] text-[var(--fondo)] border-[var(--verde)]" : "border-[var(--borde)]"}`}>{r === 1000 ? "1 kg" : r}</button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {[-50, -5, 5, 50].map((d) => (
            <button key={d} onClick={() => fijar(g + d)} className="h-12 rounded-xl bg-[var(--fondo-suave)] font-bold">{d > 0 ? `+${d}` : d}</button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
            <button key={d} onClick={() => digito(d)} className="h-14 rounded-xl border border-[var(--borde)] text-xl font-semibold active:bg-[var(--fondo-suave)]">{d}</button>
          ))}
          <button onClick={() => fijar(0)} className="h-14 rounded-xl border border-[var(--borde)] text-sm font-semibold">Borrar</button>
          <button onClick={() => digito(0)} className="h-14 rounded-xl border border-[var(--borde)] text-xl font-semibold active:bg-[var(--fondo-suave)]">0</button>
          <button onClick={() => { setG((x) => Math.floor(x / 10)); setFresco(false); }} className="h-14 rounded-xl border border-[var(--borde)] text-xl" aria-label="Borrar un dígito">⌫</button>
        </div>

        <button onClick={() => aceptar(g)} disabled={g <= 0 || pasa} className="btn-tienda mt-3 w-full h-14 rounded-2xl bg-[var(--acento)] text-[var(--sobre-acento)] font-bold text-lg disabled:opacity-50">
          {inicial > 0 ? "Actualizar" : "Agregar al pedido"}
        </button>
      </div>
    </div>
  );
}
