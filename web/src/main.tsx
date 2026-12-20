import { render } from "@solidjs/web";
import { App } from "./App";
import "./styles.css";

// The part of the screen the keyboard leaves free, for dialogs (iOS doesn't shrink fixed elements for the keyboard)
const vv = window.visualViewport;
if (vv) {
  const fit = () => {
    document.documentElement.style.setProperty("--vv-top", `${vv.offsetTop}px`);
    document.documentElement.style.setProperty("--vv-height", `${vv.height}px`);
  };
  vv.addEventListener("resize", fit);
  vv.addEventListener("scroll", fit);
  fit();
}

render(() => <App />, document.getElementById("app") as HTMLElement);
