import { useId, useState, version } from "react";
export interface CounterData {
  label: string;
  initialCount: number;
}
export interface CounterProps extends CounterData {
  onCount?: (count: number) => void;
}
export function App({ label, initialCount, onCount }: CounterProps) {
  const [count, setCount] = useState(initialCount);
  const id = useId();
  return (
    <article
      className="legacy-counter"
      data-testid="legacy-counter"
      data-react-version={version}
    >
      <p>Remote renderer · React {version}</p>
      <h3>{label}</h3>
      <label htmlFor={id}>Remote-owned input</label>
      <input id={id} defaultValue={label} />
      <button
        type="button"
        onClick={() => {
          setCount(count + 1);
          onCount?.(count + 1);
        }}
      >
        Remote count: {count}
      </button>
    </article>
  );
}
