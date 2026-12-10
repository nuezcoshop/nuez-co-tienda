import { redirect } from "next/navigation";

// Enlace corto para compartir (popup, redes, WhatsApp): lleva directo al armador de box.
export const metadata = { title: "Armá tu box | Nuez Co" };

export default function ArmarBox() {
  redirect("/?armar=1");
}
