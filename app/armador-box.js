"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { money } from "@/lib/catalogo";

// "Armá tu box": el cliente elige un producto para cada espacio de la bandeja.
// No se muestran costos, bandeja ni margen: solo el total, que calcula el servidor.
const gramos = (p, cant) => (p.unidad === "kg" ? `${Math.round(Number(cant))} g` : `${Number(cant)} un.`);

export default function ArmadorBox({ cerrar, alAgregar }) {
  const [cfg, setCfg] = useState(undefined); // undefined = cargando, null = no disponible
  const [sel, setSel] = useState([]); // producto_id por espacio
  const [abierto, setAbierto] = useState(0); // espacio que se está eligiendo
  const [precio, setPrecio] = useState(null);
  const [cotizando, setCotizando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");
  const reqId = useRef(0);
  const filas = useRef({}); // referencia de cada espacio, para llevar la pantalla hasta donde se sigue eligiendo
  const lista = useRef(null);

  async function cargar() {
    const { data } = await supabase.rpc("armador_publico");
    setCfg(data || null);
  }
  useEffect(() => {
    cargar();
  }, []);

  const espacios = useMemo(
    () => (cfg ? [...Array(cfg.espacios_grandes).fill("g"), ...Array(cfg.espacios_chicos).fill("c")] : []),
    [cfg]
  );
  const porId = useMemo(() => Object.fromEntries((cfg?.productos || []).map((p) => [p.id, p])), [cfg]);
  const completos = sel.filter(Boolean).length;
  const completo = espacios.length > 0 && completos === espacios.length;
  const items = espacios.map((tipo, i) => ({ producto_id: sel[i], tipo }));

  // El total se pide al servidor recién cuando la bandeja está completa.
  useEffect(() => {
    setPrecio(null);
    if (!completo) return;
    const mi = ++reqId.current;
    setCotizando(true);
    supabase.rpc("armador_cotizar", { p_items: items }).then(({ data }) => {
      if (mi !== reqId.current) return;
      setCotizando(false);
      if (data && data.ok) {
        setPrecio(data.precio);
        setError("");
      } else setError((data && data.mensaje) || "No pudimos calcular el precio. Probá de nuevo.");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel.join("|"), completo]);

  function elegir(i, id) {
    setError("");
    setSel((prev) => {
      const n = [...prev];
      n[i] = id;
      return n;
    });
    // pasa solo al próximo espacio vacío
    const siguiente = espacios.findIndex((_, j) => j !== i && !(j === i ? id : sel[j]));
    setAbierto(siguiente === -1 ? -1 : siguiente);
  }
  function vaciar(i) {
    setSel((prev) => {
      const n = [...prev];
      n[i] = "";
      return n;
    });
    setAbierto(i);
  }

  async function agregar() {
    if (!completo || enviando) return;
    setEnviando(true);
    setError("");
    const { data, error: e } = await supabase.rpc("armador_crear_box", { p_items: items });
    setEnviando(false);
    if (e || !data || !data.ok) {
      setError((data && data.mensaje) || "No pudimos armar tu box. Probá de nuevo.");
      cargar();
      return;
    }
    alAgregar(data.producto);
  }

  // Al elegir, la pantalla acompaña: baja o sube hasta el próximo espacio a completar (o vuelve arriba al terminar).
  useEffect(() => {
    const t = setTimeout(() => {
      if (abierto >= 0 && filas.current[abierto]) filas.current[abierto].scrollIntoView({ behavior: "smooth", block: "start" });
      else if (abierto === -1 && lista.current) lista.current.scrollTo({ top: 0, behavior: "smooth" });
    }, 60);
    return () => clearTimeout(t);
  }, [abierto, sel.join("|")]);

  const veces = (id, excluir) => sel.filter((s, j) => s === id && j !== excluir).length;
  const tipoAbierto = abierto >= 0 ? espacios[abierto] : null;
  const opciones = tipoAbierto && cfg ? cfg.productos.filter((p) => Number(tipoAbierto === "g" ? p.cantidad_grande : p.cantidad_chico) > 0) : [];

  return (
    <div className="fundir fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={cerrar}>
      <div className="subir bg-[var(--fondo)] w-full sm:max-w-md max-h-[94vh] max-h-[94dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 pt-5 pb-3 shrink-0 relative">
          <button onClick={cerrar} className="absolute top-4 right-3 w-10 h-10 rounded-full bg-[var(--fondo-suave)] text-lg" aria-label="Cerrar">✕</button>
          <h2 className="t-titulo text-2xl font-light leading-snug pr-10" style={{ fontWeight: 300 }}>Armá tu box</h2>
          <p className="text-sm text-[var(--tinta-suave)] leading-snug mt-1">
            Elegí un producto para cada espacio de la bandeja. Podés repetir el mismo hasta {cfg ? cfg.max_repeticiones : 2} veces.
          </p>
          {cfg && (
            <div className="mt-3">
              <div className="flex justify-between text-xs font-semibold text-[var(--verde)] mb-1">
                <span>Espacios completos</span>
                <span>{completos} de {espacios.length}</span>
              </div>
              <div className="h-2 rounded-full bg-[var(--fondo-suave)] overflow-hidden">
                <div className="h-full bg-[var(--acento)] rounded-full transition-all" style={{ width: `${espacios.length ? (completos / espacios.length) * 100 : 0}%` }} />
              </div>
            </div>
          )}
        </div>

        <div ref={lista} className="px-5 pb-3 overflow-y-auto min-h-0 flex-1">
          {cfg === undefined && <p className="py-8 text-center text-[var(--tinta-suave)]">Cargando…</p>}
          {cfg === null && <p className="py-8 text-center text-[var(--tinta-suave)]">El armador de box todavía no está disponible. ¡Volvé pronto!</p>}
          {cfg && cfg.disponible === false && <p className="py-8 text-center text-[var(--tinta-suave)]">Por ahora no podemos armar más boxes. Escribinos por WhatsApp.</p>}
          {cfg && cfg.disponible !== false && (
            <>
              <div className="space-y-2">
                {espacios.map((tipo, i) => {
                  const p = sel[i] ? porId[sel[i]] : null;
                  const activo = abierto === i;
                  return (
                    <div key={i} ref={(el) => (filas.current[i] = el)} style={{ scrollMarginTop: 4 }} className={`rounded-2xl border-2 ${activo ? "border-[var(--verde)]" : "border-[var(--borde)]"} bg-[var(--fondo)]`}>
                      <button
                        onClick={() => (p ? vaciar(i) : setAbierto(activo ? -1 : i))}
                        className="w-full flex items-center gap-3 p-3 text-left"
                        aria-label={p ? `Cambiar ${p.nombre}` : `Elegir producto para el espacio ${i + 1}`}
                      >
                        <span className={`shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold ${p ? "bg-[var(--verde)] text-[var(--fondo)]" : "bg-[var(--fondo-suave)] text-[var(--verde)]"}`}>
                          {p ? "✓" : i + 1}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-[11px] font-semibold uppercase tracking-wide text-[var(--tinta-suave)]">
                            {tipo === "c" ? "Espacio del centro" : `Espacio ${i + 1}`}
                          </span>
                          <span className="block text-sm font-semibold leading-snug truncate">
                            {p ? p.nombre : "Tocá para elegir"}
                          </span>
                          {p && <span className="block text-xs text-[var(--tinta-suave)]">{gramos(p, tipo === "g" ? p.cantidad_grande : p.cantidad_chico)} · tocá para cambiar</span>}
                        </span>
                      </button>
                      {activo && (
                        <div className="px-3 pb-3">
                          <div className="grid grid-cols-2 gap-2">
                            {opciones.map((o) => {
                              const ya = veces(o.id, i);
                              const lleno = ya >= cfg.max_repeticiones;
                              return (
                                <button
                                  key={o.id}
                                  disabled={lleno}
                                  onClick={() => elegir(i, o.id)}
                                  className={`text-left rounded-xl border border-[var(--borde)] overflow-hidden active:scale-[0.99] ${ya > 0 ? "opacity-50" : ""}`}
                                >
                                  <div className="aspect-[4/3] bg-[var(--fondo-suave)] flex items-center justify-center">
                                    {o.foto_url ? <img src={o.foto_url} alt={o.nombre} decoding="async" loading="lazy" className="w-full h-full object-contain" /> : <span className="text-3xl">🌰</span>}
                                  </div>
                                  <div className="p-2">
                                    <p className="text-xs font-semibold leading-snug">{o.nombre}</p>
                                    <p className="text-[11px] text-[var(--tinta-suave)] mt-0.5">
                                      {ya > 0 ? (lleno ? "Ya lo elegiste el máximo" : "✓ Ya lo elegiste") : gramos(o, tipo === "g" ? o.cantidad_grande : o.cantidad_chico)}
                                    </p>
                                    {ya > 0 && !lleno && <p className="text-[11px] text-[var(--tinta)] mt-0.5">Quiero repetir este producto</p>}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                          {opciones.length === 0 && <p className="text-sm text-[var(--tinta-suave)] py-2">No hay productos disponibles para este espacio.</p>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
          {error && <p className="mt-3 text-sm text-red-600 leading-snug">{error}</p>}
        </div>

        {cfg && cfg.disponible !== false && (
          <div className="px-5 pt-2 pb-5 shrink-0 bg-[var(--fondo)]">
            <button
              onClick={agregar}
              disabled={!completo || precio === null || enviando}
              className="btn-tienda w-full h-14 rounded-2xl bg-[var(--acento)] hover:brightness-95 text-[var(--sobre-acento)] font-bold flex items-center justify-between px-5 active:scale-[0.99] disabled:opacity-50"
            >
              <span>{completo ? (enviando ? "Armando tu box…" : "Agregar al carrito") : `Completá los ${espacios.length} espacios`}</span>
              {completo && <span>{cotizando || precio === null ? "…" : money(precio)}</span>}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
