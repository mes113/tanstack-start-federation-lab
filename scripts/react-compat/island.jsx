import React from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { Probe, versions } from "./probe.jsx";

// An explicit DOM/data boundary. The owner must use this matching renderer for
// SSR and hydration too; returning React elements to the host breaks isolation.
export { versions };
export function mount(dom, props, { hydrate = false, ...options } = {}) {
  const element = React.createElement(Probe, props);
  const root = hydrate
    ? hydrateRoot(dom, element, options)
    : createRoot(dom, options);
  if (!hydrate) root.render(element);
  return {
    update(nextProps) {
      root.render(React.createElement(Probe, nextProps));
    },
    destroy() {
      root.unmount();
    },
  };
}
