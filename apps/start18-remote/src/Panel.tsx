import { useId, useState, version } from "react";
import { getStart18Data, type Start18Data } from "./functions";
import "./island.css";
export function Panel({ initialData }: { initialData: Start18Data }) {
  const [data, setData] = useState(initialData);
  const [count, setCount] = useState(0);
  const [error, setError] = useState("");
  const id = useId();
  async function refresh(fail = false) {
    try {
      setData(
        await getStart18Data({ data: { value: initialData.value, fail } }),
      );
      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  }
  return (
    <article
      className="legacy-counter start18-panel"
      data-testid="start18-panel"
      data-react-version={version}
    >
      <h3>TanStack Start remote · React {version}</h3>
      <p data-testid="start18-value">{data.value}</p>
      <p data-testid="start18-request">{data.requestId}</p>
      <p data-testid="start18-backend">
        {data.app} · React {data.reactVersion} · PID {data.pid}
      </p>
      <label htmlFor={id}>Start 18 input</label>
      <input id={id} defaultValue={initialData.value} />
      <button type="button" onClick={() => setCount(count + 1)}>
        Start 18 count: {count}
      </button>
      <button type="button" onClick={() => void refresh()}>
        Refresh Start 18 backend
      </button>
      <button type="button" onClick={() => void refresh(true)}>
        Fail Start 18 backend
      </button>
      {error && <p role="alert">{error}</p>}
    </article>
  );
}
