// 表紙の画像。自分で撮った写真があればそれ、なければ画像のURL。どちらも無いとき（画像のURLが読み込めなかったときも。v0.18.0）は、
// 表紙の並び（fallback="book"）は無地の本の装丁風（淡い紙色の地・上に種類の色の細い帯・題名は小さめに中央）、
// 一覧の行の小さい表紙（fallback="icon"）は淡い面＋種類のアイコンだけ（v1.7.0。以前は種類色の面に題名）
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import type { IconName } from "./Icon";
import { useCoverSrc } from "./useCover";
import type { PhotoSize } from "./useCover";
import type { Work } from "./types";

interface Props {
  work: Pick<Work, "coverPhotoId" | "coverUrl" | "medium" | "title">;
  className?: string;
  lazy?: boolean;
  /** 一覧は小さい写真（初期値）、詳細は大きい写真 */
  size?: PhotoSize;
  onClick?: () => void;
  /** 表紙が無いときの形。book＝装丁風（既定。表紙の並び）、icon＝種類のアイコンだけ（一覧の行の小さい表紙） */
  fallback?: "book" | "icon";
}

/** 種類ごとのアイコン */
export const MEDIUM_ICON: Record<Work["medium"], IconName> = {
  anime: "tv",
  drama: "tv",
  magazine: "book",
  manga: "book-open",
  novel: "book",
  movie: "film",
  game: "gamepad",
  live: "music",
  video: "play",
  channel: "play",
  music: "music",
  other: "bookmark",
};

export function CoverImg({ work, className, lazy = true, size = "thumb", onClick, fallback = "book" }: Props) {
  const src = useCoverSrc(work, size);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => setFailed(null), [src]);
  if (!src || failed === src) {
    return (
      <span className={["cover-fallback", `cover-${work.medium}`, fallback === "icon" ? "cover-icon" : "cover-book", className].filter(Boolean).join(" ")} onClick={onClick}>
        {fallback === "icon" ? <Icon name={MEDIUM_ICON[work.medium]} size={20} /> : <span className="cover-fallback-title">{work.title}</span>}
      </span>
    );
  }
  return <img className={className} src={src} alt="" loading={lazy ? "lazy" : undefined} referrerPolicy="no-referrer" onError={() => setFailed(src)} onClick={onClick} />;
}
