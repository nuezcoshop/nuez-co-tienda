"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { money } from "@/lib/catalogo";

// "Armá tu box": el cliente elige un producto para cada espacio de la bandeja.
// No se muestran costos, bandeja ni margen: solo el total, que calcula el servidor.
// Bandeja circular: n gajos alrededor + un círculo chico al centro. Cada espacio elegido se rellena con la foto del producto.
function Bandeja({ cfg, espacios, sel, porId, abierto, onTocar }) {
  const n = cfg.espacios_grandes;
  const hayCentro = cfg.espacios_chicos > 0;
  const C = 120, R = 112, rc = hayCentro ? 38 : 0, ri = hayCentro ? rc + 8 : 14, hueco = 3;
  const pt = (r, a) => [C + r * Math.cos((a * Math.PI) / 180), C + r * Math.sin((a * Math.PI) / 180)];
  const paso = 360 / n;
  const gajos = [];
  for (let i = 0; i < n; i++) {
    const a1 = -90 - paso / 2 + paso * i + hueco;
    const a2 = -90 - paso / 2 + paso * (i + 1) - hueco;
    const [x1, y1] = pt(R, a1), [x2, y2] = pt(R, a2), [x3, y3] = pt(ri, a2), [x4, y4] = pt(ri, a1);
    const d = `M${x1.toFixed(1)} ${y1.toFixed(1)}A${R} ${R} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}L${x3.toFixed(1)} ${y3.toFixed(1)}A${ri} ${ri} 0 0 0 ${x4.toFixed(1)} ${y4.toFixed(1)}Z`;
    const [cx, cy] = pt((ri + R) / 2, -90 + paso * i);
    gajos.push({ i, d, cx, cy });
  }
  const foto = (i) => (sel[i] && porId[sel[i]] ? porId[sel[i]].foto_url : "");
  const lado = R * 2.05; // la foto se acerca al centro del bowl y se recorta con la forma del gajo
  return (
    <svg viewBox="0 0 240 240" className="block mx-auto h-[112px] w-[112px]" role="img" aria-label="Tu bandeja">
      <defs>
        {gajos.map((g) => (
          <clipPath key={g.i} id={`gajo-${g.i}`}><path d={g.d} /></clipPath>
        ))}
        <clipPath id="gajo-centro"><circle cx={C} cy={C} r={rc} /></clipPath>
      </defs>
      <circle cx={C} cy={C} r={R + 6} fill="#292722" />
      {gajos.map((g) => {
        const f = foto(g.i);
        const activo = abierto === g.i;
        return (
          <g key={g.i} onClick={() => onTocar(g.i)} style={{ cursor: "pointer" }}>
            <path d={g.d} fill="#3a3731" />
            {f ? (
              <image href={f} x={g.cx - lado / 2} y={g.cy - lado / 2} width={lado} height={lado} preserveAspectRatio="xMidYMid slice" clipPath={`url(#gajo-${g.i})`} />
            ) : (
              <text x={g.cx} y={g.cy} textAnchor="middle" dominantBaseline="central" fontSize="18" fontWeight="600" fill="#d9d2c0">{g.i + 1}</text>
            )}
            <path d={g.d} fill="none" stroke={activo ? "var(--acento)" : "#292722"} strokeWidth={activo ? 4 : 2} />
          </g>
        );
      })}
      {hayCentro && (
        <g onClick={() => onTocar(n)} style={{ cursor: "pointer" }}>
          <circle cx={C} cy={C} r={rc + 4} fill="#292722" />
          <circle cx={C} cy={C} r={rc} fill="#3a3731" />
          {foto(n) ? (
            <image href={foto(n)} x={C - rc * 1.4} y={C - rc * 1.4} width={rc * 2.8} height={rc * 2.8} preserveAspectRatio="xMidYMid slice" clipPath="url(#gajo-centro)" />
          ) : (
            <text x={C} y={C} textAnchor="middle" dominantBaseline="central" fontSize="14" fontWeight="600" fill="#d9d2c0">centro</text>
          )}
          <circle cx={C} cy={C} r={rc} fill="none" stroke={abierto === n ? "var(--acento)" : "#292722"} strokeWidth={abierto === n ? 4 : 2} />
        </g>
      )}
    </svg>
  );
}

const gramos = (p, cant) => (p.unidad === "kg" ? `${Math.round(Number(cant))} g` : `${Number(cant)} un.`);

export default function ArmadorBox({ cerrar, alAgregar, nuevo = true, mostrador = null }) {
  const [cfg, setCfg] = useState(undefined); // undefined = cargando, null = no disponible
  const [sel, setSel] = useState([]); // producto_id por espacio
  const [abierto, setAbierto] = useState(0); // espacio que se está eligiendo
  const [precio, setPrecio] = useState(null);
  const [cotizando, setCotizando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");
  const [hecho, setHecho] = useState(null); // modo mostrador: box ya enviado a caja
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

  async function enviarMostrador() {
    if (!completo || enviando) return;
    setEnviando(true);
    setError("");
    const { data, error: e } = await supabase.rpc("armador_mostrador_enviar", { p_token: mostrador.token, p_items: items });
    setEnviando(false);
    if (e || !data || !data.ok) {
      setError((data && data.mensaje) || "No pudimos enviarlo a caja. Probá de nuevo.");
      cargar();
      return;
    }
    setHecho({ sku: data.sku, precio: data.precio });
  }
  function armarOtro() {
    setHecho(null);
    setSel([]);
    setAbierto(0);
    setPrecio(null);
    setError("");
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
      <div className="subir bg-[var(--fondo)] w-full sm:max-w-md max-h-[88vh] max-h-[88dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 pt-4 pb-2 shrink-0 relative">
          <button onClick={cerrar} className="absolute top-4 right-3 w-10 h-10 rounded-full bg-[var(--fondo-suave)] text-lg" aria-label="Cerrar">✕</button>
          {mostrador && <p className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--acento)] bg-[var(--verde)] inline-block px-2 py-0.5 rounded-full mb-1">Modo mostrador · {mostrador.nombre}</p>}
          <h2 className="t-titulo text-2xl font-light leading-snug pr-10" style={{ fontWeight: 300 }}>{mostrador ? "Armá el box con el cliente" : "Armá tu box"}</h2>
          <p className="text-sm text-[var(--tinta-suave)] leading-snug mt-1">
            Elegí un producto para cada espacio de la bandeja. Podés repetir el mismo hasta {cfg ? cfg.max_repeticiones : 2} veces.
          </p>
          {cfg && nuevo && cfg.disponible !== false && (
            <div className="mt-2">
              <Bandeja cfg={cfg} espacios={espacios} sel={sel} porId={porId} abierto={abierto} onTocar={(i) => (sel[i] ? vaciar(i) : setAbierto(i))} />
            </div>
          )}
          {cfg && (
            <div className="mt-2">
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

        {hecho && (
          <div className="px-5 pb-6 pt-2 text-center">
            <div className="mx-auto w-16 h-16 rounded-full bg-[var(--verde)] text-[var(--fondo)] flex items-center justify-center text-3xl">✓</div>
            <p className="t-titulo text-2xl font-light mt-3" style={{ fontWeight: 300 }}>Enviado a caja</p>
            <p className="text-sm text-[var(--tinta-suave)] mt-1 leading-snug">Quedó como venta en espera. Se retoma desde la computadora de la caja.</p>
            <p className="mt-3 text-sm font-semibold">Código {hecho.sku} · {money(hecho.precio)}</p>
            <button onClick={armarOtro} className="btn-tienda mt-5 w-full h-12 rounded-2xl bg-[var(--acento)] text-[var(--sobre-acento)] font-bold">Armar otro box</button>
          </div>
        )}
        <div ref={lista} className={`px-5 pb-3 overflow-y-auto min-h-0 flex-1 ${hecho ? "hidden" : ""}`}>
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

        {cfg && cfg.disponible !== false && !hecho && (
          <div className="px-5 pt-2 pb-5 shrink-0 bg-[var(--fondo)]">
            <button
              onClick={mostrador ? enviarMostrador : agregar}
              disabled={!completo || precio === null || enviando}
              className="btn-tienda w-full h-14 rounded-2xl bg-[var(--acento)] hover:brightness-95 text-[var(--sobre-acento)] font-bold flex items-center justify-between px-5 active:scale-[0.99] disabled:opacity-50"
            >
              <span>{completo ? (enviando ? (mostrador ? "Enviando a caja…" : "Armando tu box…") : mostrador ? "Confirmar y enviar a caja" : "Agregar al carrito") : `Completá los ${espacios.length} espacios`}</span>
              {completo && <span>{cotizando || precio === null ? "…" : money(precio)}</span>}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
