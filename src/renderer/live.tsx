import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./index.css";
import { LiveViewApp } from "./features/live/LiveViewApp";
import { initLiveRpc } from "./lib/platform/liveRpc";

initLiveRpc();

const container = document.getElementById("root");
if (!container) {
  throw new Error("Cheese live view could not find the #root mount point.");
}

createRoot(container).render(<LiveViewApp />);
