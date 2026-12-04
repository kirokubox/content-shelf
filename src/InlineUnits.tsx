import type { ReactNode } from "react";
import { inlineUnitParts } from "./inlineUnitLogic";

/** 日付・価格・巻数などを途中で折らない。句読点の位置では折り返せる。 */
export function InlineUnits({ text }: { text: string }) {
  const parts: ReactNode[] = inlineUnitParts(text).map((part, i) => part.keep ? <span className="nw" key={i}>{part.text}</span> : part.text);
  return <>{parts}</>;
}

export function NoWrap({ children }: { children: ReactNode }) {
  return <span className="nw">{children}</span>;
}
