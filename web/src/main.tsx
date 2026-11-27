import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/manrope";
import { App } from "./App";
import "./styles/index.css";
import { applyAppearance, applyPalette, getAppearance, getPalette } from "./theme";

applyAppearance(getAppearance());
applyPalette(getPalette());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
