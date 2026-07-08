import { useCallback, useRef, useState } from "react";

let counter = 0;

export function useToasts() {
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef({});

  const push = useCallback((message, positive = true) => {
    const id = `toast-${(counter += 1)}`;
    setToasts((prev) => [...prev, { id, message, positive, leaving: false }]);
    timersRef.current[id] = setTimeout(() => {
      setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 320);
    }, 4200);
    return id;
  }, []);

  return { toasts, push };
}
