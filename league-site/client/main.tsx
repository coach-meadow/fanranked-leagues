import { createRoot } from "react-dom/client";
import "@/index.css";
import App from "./App";
import { paintSite } from "./siteColor";
import { SITE } from "./siteFacts";

paintSite(SITE.color);
createRoot(document.getElementById("root")!).render(<App />);
