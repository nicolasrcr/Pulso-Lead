import "./operations.css";
import "./orders.css";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import { baseCss, tokens, toCssVariables } from "@pulso/ui";
import { App } from "./App";

const style = document.createElement("style");
style.textContent = toCssVariables(tokens) + baseCss;
document.head.appendChild(style);
createRoot(document.getElementById("root")!).render(<App />);
