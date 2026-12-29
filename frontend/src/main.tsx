import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { connectHost } from "./host";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
connectHost().then(() => root.render(<StrictMode><App /></StrictMode>))
  .catch((err) => root.render(<p role="alert">{String(err)}</p>));
