import React from "react";

// React 19.2 can reassign innerHTML on a host rerender even when the HTML string
// is unchanged. Once another root hydrates this DOM, that destroys its nodes.
// Freeze this boundary; subsequent remote updates go through the island API.
const IslandBoundary = React.memo(function IslandBoundary({ name, html }) {
  return React.createElement("div", {
    "data-shell-island": name,
    dangerouslySetInnerHTML: { __html: html },
  });
});

// Shared by the real Node HTTP shell and both browser hosts. The host owns the
// containers; each island owns the DOM below its raw-HTML boundary.
export default function Shell({ islands, title = "SSR shell", onReady }) {
  React.useEffect(() => onReady?.(), [onReady]);
  return React.createElement(
    "main",
    { "data-shell-react": React.version },
    React.createElement("h2", null, `${title} ${React.version}`),
    ...islands.map((island) =>
      React.createElement(IslandBoundary, {
        key: island.name,
        name: island.name,
        html: island.html.string,
      }),
    ),
  );
}
