import { JSDOM } from "jsdom";

// Import this module before React DOM or Testing Library: both look for a browser in the
// global scope when they are loaded.
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/",
});

for (const [name, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
})) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
