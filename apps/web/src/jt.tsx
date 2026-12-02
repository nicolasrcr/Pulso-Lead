import { JT_CARRIER_TEXT, jtLogoDataUri } from "@pulso/ui";

/** Selo que identifica o envio como feito pela J&T Express. */
export function JtBadge({ text = JT_CARRIER_TEXT }: { text?: string }) {
  return <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)", fontWeight: 600 }}><img src={jtLogoDataUri} alt="" width={32} height={32} />{text}</span>;
}
