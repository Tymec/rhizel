import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/manrope";
import { App } from "./App";
import "./styles/index.css";
import { applyAppearance, applyPalette, applyPhotoFit, getAppearance, getPalette, getPhotoFit } from "./theme";

applyAppearance(getAppearance());
applyPalette(getPalette());
applyPhotoFit(getPhotoFit());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
