import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import icon from "../src-tauri/icons/source.svg";

const MAC = /Mac/i.test(navigator.userAgent);

/**
 * 設定ウィンドウのタイトルバー。Windows と macOS で同じ見た目（アイコンとタイトルを中央）にするため画面側で描く。
 * macOS の左のボタンは OS が描くものをそのまま使い、Windows の右のボタンはここで描く（platform の settings_title_bar）
 */
export default function TitleBar() {
  const [title, setTitle] = useState("");
  useEffect(() => {
    getCurrentWindow().title().then(setTitle);
  }, []);
  return (
    <header className={"title-bar" + (MAC ? " mac" : "")} data-tauri-drag-region>
      <img src={icon} alt="" />
      <span>{title}</span>
      {!MAC && (
        <div className="window-buttons">
          <button tabIndex={-1} aria-label="最小化" onClick={() => getCurrentWindow().minimize()}>
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M0 5H10" />
            </svg>
          </button>
          <button tabIndex={-1} className="close" aria-label="閉じる" onClick={() => getCurrentWindow().close()}>
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M0 0L10 10M10 0L0 10" />
            </svg>
          </button>
        </div>
      )}
    </header>
  );
}
