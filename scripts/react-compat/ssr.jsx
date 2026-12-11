import React from "react";
import { renderToString, renderToPipeableStream } from "react-dom/server";
import { PassThrough } from "node:stream";
import { Probe, versions } from "./probe.jsx";

export { versions };
export function render(props, options) {
  return renderToString(React.createElement(Probe, props), options);
}
export function stream(props, options) {
  return new Promise((resolve, reject) => {
    const output = new PassThrough();
    let html = "";
    output.setEncoding("utf8");
    output.on("data", (chunk) => (html += chunk));
    output.on("end", () => resolve(html));
    output.on("error", reject);
    const handle = renderToPipeableStream(React.createElement(Probe, props), {
      ...options,
      onAllReady() {
        handle.pipe(output);
      },
      onError: reject,
    });
  });
}
