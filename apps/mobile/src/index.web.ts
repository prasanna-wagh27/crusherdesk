// Web build = design preview only (the app itself is Android). Renders screens with sample data.
import "./global.css";
import { registerRootComponent } from "expo";
import { Preview } from "./preview/preview.tsx";

registerRootComponent(Preview);
