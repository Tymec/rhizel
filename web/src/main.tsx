import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/manrope";
import { App } from "./App";
import "./styles/index.css";
import { migrateLegacyKeys } from "./legacyStorage";
import { applyAppearance, getAppearance } from "./theme";

migrateLegacyKeys();
applyAppearance(getAppearance());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
