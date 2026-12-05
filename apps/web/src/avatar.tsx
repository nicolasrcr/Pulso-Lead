import { useState } from "react";
import { initials } from "./eta";

/** Avatar do vendedor: foto quando houver (https), senão as iniciais. */
export function Avatar({ name, url }: { name?: string | null; url?: string | null }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="seller-avatar" title={name ? `Vendedor: ${name}` : "Vendedor não identificado"} aria-hidden="true">
      {url && !broken ? <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} /> : initials(name)}
    </span>
  );
}

