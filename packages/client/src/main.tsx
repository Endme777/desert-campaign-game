import { createRoot } from "react-dom/client";
import { edition } from "@desert/content";
import { App } from "./App";
import { APP_VERSION } from "./bugReport";
import "./styles.css";

document.title = `${edition.name} v${APP_VERSION}`;
createRoot(document.getElementById("root")!).render(<App />);
