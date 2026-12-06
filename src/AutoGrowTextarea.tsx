import { useLayoutEffect, useRef } from "react";

type Props = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

/**
 * 入れた分だけ高さが伸びる欄（v1.7.1・共通ルール10「長文の欄」。calendar-app の同名の部品と同じ考え方）。
 * rows は空のときの高さ（最低の行数）。箱の中のスクロールにはしない。
 */
export default function AutoGrowTextarea({ style, rows, ...rest }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
  }, [rest.value]);

  return <textarea {...rest} ref={ref} rows={rows ?? 2} style={{ ...style, overflowY: "hidden", resize: "none" }} />;
}
