// 詳細で表紙を登録・変更するシート（v1.7.0）。作品の編集画面へ飛ばさず、その場で「写真を選ぶ／画像のURLを入れる」
import { useRef, useState } from "react";
import { BottomSheet } from "./BottomSheet";
import { nowIso } from "./dateUtils";
import { Icon } from "./Icon";
import { preparePhoto } from "./photos";
import type { StoredPhoto } from "./types";

/** 表紙の変え方：写真／画像のURL／外す */
export type CoverChange = { kind: "photo"; photo: StoredPhoto } | { kind: "url"; url: string } | { kind: "clear" };

export function isImageUrl(text: string): boolean {
  try {
    const u = new URL(text);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

interface Props {
  title: string;
  workId: string;
  onApply: (change: CoverChange) => Promise<boolean>;
  onClose: () => void;
}

export function CoverSetSheet({ title, workId, onApply, onClose }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const apply = async (change: CoverChange) => {
    setBusy(true);
    const ok = await onApply(change);
    setBusy(false);
    if (ok) onClose();
  };
  const onFile = async (file: File | undefined) => {
    if (input.current) input.current.value = "";
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      const photo = await preparePhoto(file, workId, nowIso());
      await apply({ kind: "photo", photo });
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : "写真を読み込めませんでした");
    }
  };
  const submitUrl = () => {
    const text = url.trim();
    if (!isImageUrl(text)) return setError("https:// から始まる画像のURLを入れてください");
    setError("");
    void apply({ kind: "url", url: text });
  };

  return (
    <BottomSheet title={title} onClose={onClose}>
      <div className="form-stack">
        <button type="button" className="secondary-btn cover-set-photo" disabled={busy} onClick={() => input.current?.click()}>
          <Icon name="camera" size={18} /> {busy ? "読み込み中…" : "写真を撮る・選ぶ"}
        </button>
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
        <label className="field">
          <span className="field-label">画像のURL</span>
          <input className="text-input" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
        </label>
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
      <div className="sheet-actions split">
        <button type="button" className="secondary-btn" disabled={busy} onClick={onClose}>キャンセル</button>
        <button type="button" className="primary-btn" disabled={busy || url.trim() === ""} onClick={submitUrl}>このURLを使う</button>
      </div>
    </BottomSheet>
  );
}
