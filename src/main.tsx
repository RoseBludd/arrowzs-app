import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

const linked = new URLSearchParams(location.search).get("cid");
if (linked && linked.length >= 8 && linked.length <= 128) localStorage.setItem("arrowzs-client-id", linked);

const Kiosk = lazy(() => import("./kiosk/Kiosk"));
const isKiosk = location.pathname.replace(/\/$/, "") === "/kiosk";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isKiosk ? (
      <Suspense fallback={null}>
        <Kiosk />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
