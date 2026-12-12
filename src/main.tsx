import "@fontsource/be-vietnam-pro/400.css";
import "@fontsource/be-vietnam-pro/500.css";
import "@fontsource/be-vietnam-pro/600.css";
import "@fontsource/be-vietnam-pro/700.css";

import { IconContext } from "@phosphor-icons/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import "./index.css";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root mount element #root not found");
}

createRoot(rootEl).render(
  <StrictMode>
    <IconContext.Provider value={{ weight: "regular" }}>
      <App />
    </IconContext.Provider>
  </StrictMode>,
);
