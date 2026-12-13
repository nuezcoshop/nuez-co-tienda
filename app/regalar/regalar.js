"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("es-AR");
const campo = "w-full h-12 px-4 rounded-xl border border-[var(--borde)] bg-white outline-none focus:border-[var(--verde)] text-base";
const horas = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

function Etiqueta({ children, obligatorio }) {
  return (
    <label className="block text-sm font-semibold mb-1.5">
      {obligatorio && <span className="text-[var(--verde)]">* </span>}
      {children}
    </label>
  );
}


const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const BARRAS = [3,1,2,1,1,3,1,2,2,1,3,1,1,2,1,3,2,1,1,2,3,1,2,1,1,3,1,1,2,2,1,3,1,2,1,2,3,1,1,2];

// Vista previa de cómo le llega la gift card a quien la recibe. Se arma sola mientras se completa el formulario.
function VistaPrevia({ monto, para, de, mensaje, vence, logoMail }) {
  const nombre = para.trim();
  return (
    <div className="rounded-3xl overflow-hidden border border-[var(--borde)] shadow-md bg-white" aria-label="Vista previa de la gift card">
      <div className="px-5 py-4 text-center" style={{ background: "#7a4b32" }}>
        <img src={logoMail} alt="Nuez Co" className="h-14 w-auto mx-auto" />
      </div>
      <div className="p-4" style={{ background: "#fffdf2" }}>
        <p className="text-center text-sm text-[var(--tinta-suave)] mb-3">
          {nombre ? <>Hola <b className="text-[var(--verde)]">{nombre}</b>,</> : "Hola,"} {de.trim() ? <><b className="text-[var(--verde)]">{de.trim()}</b> te regaló una gift card</> : "alguien te regaló una gift card"}
        </p>
        <div className="rounded-2xl p-4 text-center" style={{ background: "#fefbe6", border: "2px solid #e0a62e" }}>
          <p className="text-[10px] tracking-[0.25em] text-[var(--tinta-suave)]">GIFT CARD</p>
          <p className="text-4xl font-extrabold text-[var(--verde)] my-1">{money(monto)}</p>
          <div className="flex items-end justify-center gap-[2px] h-10 mt-2" aria-hidden="true">
            {BARRAS.map((w, i) => (
              <span key={i} style={{ width: w * 1.5 + "px", height: "100%", background: "#2b1d14" }} />
            ))}
          </div>
          <p className="mt-2 text-xs font-mono tracking-widest rounded-lg px-2 py-1.5 inline-block" style={{ border: "1px dashed #b98a4a", color: "#7a4b32" }}>9•••• •••• ••••</p>
          <p className="text-xs text-[var(--tinta-suave)] mt-2">Válida hasta el <b>{vence}</b></p>
        </div>
        {mensaje.trim() && (
          <p className="mt-3 text-sm italic text-center text-[var(--tinta-suave)] break-words">“{mensaje.trim()}”{de.trim() ? <span className="not-italic font-semibold"> — {de.trim()}</span> : null}</p>
        )}
        <div className="mt-3 text-center">
          <span className="inline-block px-5 h-10 leading-10 rounded-full text-sm font-bold text-white" style={{ background: "#7a4b32" }}>Usar mi gift card</span>
        </div>
        <p className="text-[10px] text-center text-[var(--tinta-suave)] mt-2">Se usa en el local y en la tienda online.</p>
      </div>
    </div>
  );
}

export default function Regalar({ logo, nombre, inicial }) {
  const [cfg, setCfg] = useState(inicial || null); // { activo, min, max, paso, alias, titular, whatsapp }
  const [prueba, setPrueba] = useState(false);
  const [monto, setMonto] = useState(inicial && Number(inicial.min) ? Number(inicial.min) : 20000);
  const [para, setPara] = useState("");
  const [paraMail, setParaMail] = useState("");
  const [de, setDe] = useState("");
  const [deMail, setDeMail] = useState("");
  const [deTel, setDeTel] = useState("");
  const [entrega, setEntrega] = useState("ahora");
  const [fecha, setFecha] = useState("");
  const [hora, setHora] = useState("10");
  const [mensaje, setMensaje] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");
  const [listo, setListo] = useState(null);

  useEffect(() => {
    try {
      setPrueba(new URLSearchParams(window.location.search).get("prueba") === "1");
    } catch (e) {}
    (async () => {
      try {
        const { data } = await supabase.rpc("gift_card_tienda_config");
        if (data) {
          setCfg(data);
          if (!inicial) setMonto(Number(data.min) || 20000);
        } else setCfg({ activo: false });
      } catch (e) {
        setCfg({ activo: false });
      }
    })();
  }, []);

  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const maxFecha = new Date(Date.now() + 60 * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });

  async function pedir() {
    setError("");
    if (para.trim().length < 2) return setError("Escribí el nombre de quien recibe el regalo.");
    if (!/^\S+@\S+\.\S+$/.test(paraMail.trim())) return setError("Revisá el correo de quien recibe.");
    if (de.trim().length < 2) return setError("Escribí tu nombre, así quien recibe sabe de parte de quién es.");
    if (!/^\S+@\S+\.\S+$/.test(deMail.trim())) return setError("Revisá tu correo: ahí te mandamos una copia de respaldo.");
    if (deTel.replace(/\D/g, "").length < 8) return setError("Escribí tu WhatsApp para coordinar el pago.");
    if (entrega === "programar" && !fecha) return setError("Elegí la fecha en que querés que se envíe.");
    setEnviando(true);
    try {
      const { data, error: e } = await supabase.rpc("gift_card_pedir", {
        p: {
          monto,
          de_nombre: de.trim(),
          de_email: deMail.trim(),
          de_telefono: deTel.trim(),
          para_nombre: para.trim(),
          para_email: paraMail.trim(),
          mensaje: mensaje.trim(),
          enviar_en: entrega === "programar" ? `${fecha}T${String(hora).padStart(2, "0")}:00:00-03:00` : "",
        },
      });
      if (e) throw e;
      setListo({ id: data.id, monto: data.monto });
    } catch (e) {
      setError(String(e?.message || "No pudimos registrar el pedido. Probá de nuevo.").replace(/^.*?:\s*/, ""));
    }
    setEnviando(false);
  }

  const encabezado = (
    <header className="flex items-center justify-between px-5 py-4 border-b border-[var(--borde)]">
      <a href="/" className="text-sm font-semibold text-[var(--verde)]">← Volver a la tienda</a>
      {logo ? <img src={logo} alt={nombre} className="h-8 w-auto" /> : <span className="font-extrabold text-[var(--verde)]">{nombre}</span>}
    </header>
  );

  if (!cfg) return <main className="min-h-screen" style={{ background: "var(--fondo, #fff)" }}>{encabezado}</main>;

  if (!cfg.activo && !prueba) {
    return (
      <main className="min-h-screen" style={{ background: "var(--fondo, #fff)" }}>
        {encabezado}
        <div className="max-w-md mx-auto px-6 py-16 text-center">
          <h1 className="text-2xl font-extrabold text-[var(--verde)] mb-2">Gift cards, muy pronto</h1>
          <p className="text-[var(--tinta-suave)]">Estamos preparando las gift cards digitales. Volvé en unos días.</p>
        </div>
      </main>
    );
  }

  if (listo) {
    const wa = String(cfg.whatsapp || "").replace(/\D/g, "");
    const texto = `Hola! Quiero pagar mi gift card (pedido #${listo.id}) de ${money(listo.monto)}. Soy ${de.trim()}.`;
    return (
      <main className="min-h-screen" style={{ background: "var(--fondo, #fff)" }}>
        {encabezado}
        <div className="max-w-md mx-auto px-6 py-8">
          <h1 className="text-2xl font-extrabold text-[var(--verde)] mb-2">¡Pedido recibido!</h1>
          <p className="text-[var(--tinta-suave)] mb-4">
            Pedido #{listo.id} · Gift card de <b>{money(listo.monto)}</b> para {para.trim()}.
          </p>
          <div className="rounded-2xl border border-[var(--borde)] bg-[var(--fondo-suave)] p-4 mb-4">
            <p className="font-bold mb-2">Para terminar, pagá por transferencia:</p>
            {cfg.alias ? (
              <>
                <p className="text-sm">Alias: <b className="font-mono">{cfg.alias}</b></p>
                {cfg.titular && <p className="text-sm">Titular: {cfg.titular}</p>}
              </>
            ) : (
              <p className="text-sm">Escribinos por WhatsApp y te pasamos los datos.</p>
            )}
            <p className="text-sm mt-1">Importe: <b>{money(listo.monto)}</b></p>
            <p className="text-xs text-[var(--tinta-suave)] mt-3">Cuando confirmemos tu pago, la gift card se envía {entrega === "programar" ? "en la fecha que elegiste" : "enseguida"} a {paraMail.trim()}, y vos recibís una copia en {deMail.trim()}.</p>
          </div>
          {wa && (
            <a
              href={`https://wa.me/${wa}?text=${encodeURIComponent(texto)}`}
              className="btn-tienda block text-center h-12 leading-[3rem] rounded-xl bg-[var(--acento)] text-[var(--sobre-acento)] font-bold"
            >
              Mandar el comprobante por WhatsApp
            </a>
          )}
        </div>
      </main>
    );
  }

  const base = entrega === "programar" && fecha ? new Date(fecha + "T12:00:00") : new Date(new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }) + "T12:00:00");
  const venceD = new Date(base.getTime() + 30 * 86400000);
  const vence = `${venceD.getDate()} de ${MESES[venceD.getMonth()]} de ${venceD.getFullYear()}`;
  const previa = <VistaPrevia monto={monto} para={para} de={de} mensaje={mensaje} vence={vence} logoMail="https://nuezco.com.ar/logo-mail.png" />;
  const min = Number(cfg.min) || 20000;
  const max = Number(cfg.max) || 100000;
  const paso = Number(cfg.paso) || 5000;

  return (
    <main className="min-h-screen" style={{ background: "var(--fondo, #fff)" }}>
      {encabezado}
      <div className="max-w-md lg:max-w-4xl mx-auto px-5 py-6 lg:grid lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:gap-10">
      <div>
        {!cfg.activo && <p className="mb-4 text-xs rounded-lg bg-amber-100 text-amber-900 px-3 py-2">Modo prueba: esta página todavía no es pública.</p>}
        <h1 className="text-2xl font-extrabold text-[var(--verde)] leading-tight">Regalá una gift card</h1>
        <p className="text-[var(--tinta-suave)] mt-2 mb-6">Elegí el monto y le llega por mail a quien quieras, el día que quieras. Se usa en el local y en la tienda online.</p>

        <Etiqueta>Monto: <span className="font-normal">{money(monto)}</span></Etiqueta>
        <input type="range" min={min} max={max} step={paso} value={monto} onChange={(e) => setMonto(Number(e.target.value))} className="w-full accent-[var(--verde)]" />
        <div className="flex justify-between text-xs text-[var(--tinta-suave)] mb-5">
          <span>{money(min)}</span>
          <span>{money(max)}</span>
        </div>

        <div className="lg:hidden mb-6">
          <p className="text-base font-bold text-[var(--verde)] text-center">Tu gift card lista para regalar</p>
          <p className="text-[11px] text-[var(--tinta-suave)] mb-2 text-center">La vista previa se actualiza mientras completás los datos.</p>
          {previa}
        </div>

        <div className="space-y-4">
          <div>
            <Etiqueta obligatorio>Para</Etiqueta>
            <input className={campo} value={para} onChange={(e) => setPara(e.target.value)} placeholder="Nombre de quien recibe" autoComplete="off" />
          </div>
          <div>
            <Etiqueta obligatorio>Correo de quien recibe</Etiqueta>
            <input className={campo} type="email" inputMode="email" value={paraMail} onChange={(e) => setParaMail(e.target.value)} placeholder="Le enviaremos la gift card a este correo" autoComplete="off" />
          </div>
          <div>
            <Etiqueta obligatorio>De parte de</Etiqueta>
            <input className={campo} value={de} onChange={(e) => setDe(e.target.value)} placeholder="Tu nombre" autoComplete="name" />
          </div>
          <div>
            <Etiqueta obligatorio>Tu correo</Etiqueta>
            <input className={campo} type="email" inputMode="email" value={deMail} onChange={(e) => setDeMail(e.target.value)} placeholder="Te mandamos una copia de respaldo" autoComplete="email" />
          </div>
          <div>
            <Etiqueta obligatorio>Tu WhatsApp</Etiqueta>
            <input className={campo} type="tel" inputMode="tel" value={deTel} onChange={(e) => setDeTel(e.target.value)} placeholder="Para coordinar el pago" autoComplete="tel" />
          </div>
          <div>
            <Etiqueta obligatorio>Recibe</Etiqueta>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setEntrega("ahora")} className={`h-12 rounded-xl border text-sm font-semibold ${entrega === "ahora" ? "bg-[var(--acento)] text-[var(--sobre-acento)] border-[var(--verde)]" : "bg-white border-[var(--borde)]"}`}>Enseguida</button>
              <button type="button" onClick={() => setEntrega("programar")} className={`h-12 rounded-xl border text-sm font-semibold ${entrega === "programar" ? "bg-[var(--acento)] text-[var(--sobre-acento)] border-[var(--verde)]" : "bg-white border-[var(--borde)]"}`}>Otro día</button>
            </div>
            {entrega === "programar" && (
              <div className="grid grid-cols-2 gap-2 mt-2">
                <input type="date" className={campo} min={hoy} max={maxFecha} value={fecha} onChange={(e) => setFecha(e.target.value)} />
                <select className={campo} value={hora} onChange={(e) => setHora(e.target.value)}>
                  {horas.map((h) => (
                    <option key={h} value={h}>{String(h).padStart(2, "0")}:00 hs</option>
                  ))}
                </select>
              </div>
            )}
            <p className="text-xs text-[var(--tinta-suave)] mt-1.5">La gift card vale 30 días desde que la recibe.</p>
          </div>
          <div>
            <Etiqueta>Mensaje (opcional)</Etiqueta>
            <textarea className="w-full px-4 py-3 rounded-xl border border-[var(--borde)] bg-white outline-none focus:border-[var(--verde)] text-base" rows={3} maxLength={300} value={mensaje} onChange={(e) => setMensaje(e.target.value)} placeholder="Unas palabras para quien recibe el regalo" />
          </div>
        </div>

        {error && <p className="text-sm text-red-700 mt-4">{error}</p>}
        <button onClick={pedir} disabled={enviando} className="btn-tienda w-full h-14 mt-5 rounded-xl bg-[var(--acento)] text-[var(--sobre-acento)] font-extrabold text-lg disabled:opacity-60">
          {enviando ? "Enviando..." : `Pedir gift card de ${money(monto)}`}
        </button>
        <p className="text-xs text-[var(--tinta-suave)] mt-2 text-center">Después de pedirla te mostramos cómo pagar por transferencia.</p>

        <div className="mt-8 space-y-3 text-sm">
          <details className="rounded-xl border border-[var(--borde)] bg-white px-4 py-3" open>
            <summary className="font-bold cursor-pointer">Cómo funciona</summary>
            <ol className="list-decimal pl-5 mt-2 space-y-1 text-[var(--tinta-suave)]">
              <li>Elegís el monto y completás quién la recibe y cuándo.</li>
              <li>Pagás por transferencia y nos mandás el comprobante.</li>
              <li>Confirmamos el pago y se envía el mail con el código. Vos recibís una copia.</li>
            </ol>
          </details>
          <details className="rounded-xl border border-[var(--borde)] bg-white px-4 py-3">
            <summary className="font-bold cursor-pointer">Condiciones de uso</summary>
            <ul className="list-disc pl-5 mt-2 space-y-1 text-[var(--tinta-suave)]">
              <li>Vale 30 días desde que se recibe por mail.</li>
              <li>Se usa en el local y en la tienda online, con el código del mail.</li>
              <li>Si no se usa todo el saldo, el resto queda disponible hasta el vencimiento.</li>
              <li>No es canjeable por dinero y no se reemplaza si se vence.</li>
            </ul>
          </details>
        </div>
      </div>
      <aside className="hidden lg:block">
        <div className="sticky top-6">
          <p className="text-base font-bold text-[var(--verde)] text-center">Tu gift card lista para regalar</p>
          <p className="text-[11px] text-[var(--tinta-suave)] mb-2 text-center">La vista previa se actualiza mientras completás los datos.</p>
          {previa}
        </div>
      </aside>
      </div>
    </main>
  );
}
