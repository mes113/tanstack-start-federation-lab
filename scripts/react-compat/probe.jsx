import React, { useEffect, useId, useState } from "react";
import { version as rendererVersion } from "react-dom";

export const runtimeReact = React;
export const versions = { react: React.version, renderer: rendererVersion };

export function Probe({ label = "initial", seed = 4, onChange, onLifecycle }) {
  const [count, setCount] = useState(seed);
  const id = useId();
  useEffect(() => {
    onLifecycle?.("mount");
    return () => onLifecycle?.("unmount");
  }, [onLifecycle]);
  return (
    <button
      id={id}
      data-react={React.version}
      data-renderer={rendererVersion}
      data-count={count}
      data-label={label}
      onClick={() => {
        setCount((value) => value + 1);
        onChange?.(count + 1);
      }}
    >
      {label}:{count}
    </button>
  );
}
