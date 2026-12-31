import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App.js";
import { watchForSignOut } from "./auth.js";
import { SignInGate } from "./components/SignIn.js";
import { trackInputModality } from "./input-modality.js";
import "./styles.css";

registerSW({ immediate: true });
watchForSignOut();
trackInputModality();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SignInGate>
      <App />
    </SignInGate>
  </StrictMode>,
);
