import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

// `npm run dev` has no Layla host, so stand one in. The built mini-app talks to
// the real host and leaves this out.
if (import.meta.env.DEV) {
  const { installDevMock } = await import("./devMock");
  await installDevMock();
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
