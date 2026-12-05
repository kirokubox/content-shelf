// 横に流せるチップの帯（v1.7.0）。右にまだ続きがあるときだけ、右端を薄くぼかして「流せる」と分かるようにする
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

export function ScrollChips({ children, ...aria }: { children: ReactNode; role?: string; "aria-label"?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro?.disconnect();
    };
  }, [children]);
  return (
    <div className={`scroll-chips-wrap${more ? " fade-end" : ""}`}>
      <div ref={ref} className="chips scroll-chips" {...aria}>
        {children}
      </div>
    </div>
  );
}
