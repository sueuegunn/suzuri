import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { userDictionary, type UserPos, type UserWord } from "./engine";
import { filterWords, sortWords, WORD_ORDERS, type WordOrder } from "./userWordList";

/** 品詞の名前。並びは画面に出す順 */
const POS_OPTIONS: { value: UserPos; title: string }[] = [
  { value: "noun", title: "名詞" },
  { value: "person", title: "人名" },
  { value: "place", title: "地名" },
  { value: "organization", title: "組織名" },
];

/**
 * 新しく選べる品詞。組織名は名詞と変換の違いがほとんどなく、迷わせるだけなので選ばせない。
 * 前に組織名で登録した語は、一覧にそのまま出し、書き換えるときも組織名のまま残せるようにする
 */
const selectableOptions = (current: UserPos) => POS_OPTIONS.filter((o) => o.value !== "organization" || o.value === current);

const posTitle = (pos: UserPos) => POS_OPTIONS.find((o) => o.value === pos)?.title ?? pos;

const wordKey = (w: UserWord) => `${w.reading}	${w.surface}	${w.pos}`;

function PosSelect({ value, onChange }: { value: UserPos; onChange: (pos: UserPos) => void }) {
  return (
    <select className="pos-select" value={value} onChange={(e) => onChange(e.target.value as UserPos)} aria-label="品詞">
      {selectableOptions(value).map((o) => (
        <option key={o.value} value={o.value}>
          {o.title}
        </option>
      ))}
    </select>
  );
}

function SearchIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5 14 14" />
    </svg>
  );
}

/** 並び順のアイコン。下向きの矢印と、長さの違う3本の線 */
function SortIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 2.5v11M1.5 11 4 13.5 6.5 11M9 4h5.5M9 8h4M9 12h2.5" />
    </svg>
  );
}

/** 設定画面の「ユーザー辞書」タブ。語を登録すると、変換で1語として出やすくなる */
export default function UserDictionarySettings() {
  const [words, setWords] = useState<UserWord[] | null>(null);
  const [reading, setReading] = useState("");
  const [surface, setSurface] = useState("");
  const [pos, setPos] = useState<UserPos>("noun");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  /** 書き換えている語と、書き換えかけの内容。一度に1語だけ */
  const [editing, setEditing] = useState<{ old: UserWord; word: UserWord } | null>(null);
  const [order, setOrder] = useState<WordOrder>("updated");
  /** 一覧の絞り込み。読みか表記に含む語だけを出す */
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const sortRef = useRef<HTMLSpanElement>(null);

  // 並び順のメニューは、外を押すか Esc で閉じる
  useEffect(() => {
    if (!sortOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!sortRef.current?.contains(e.target as Node)) setSortOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSortOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [sortOpen]);

  const closeSearch = () => {
    setQuery("");
    setSearchOpen(false);
  };

  useEffect(() => {
    const load = () =>
      userDictionary
        .list()
        .then(setWords)
        .catch((e) => setMessage({ text: String(e), error: true }));
    load();
    // 設定画面を開いたまま、オーバーレイの候補の行から登録・取り消しをしたときも一覧を読み直す
    const unlisten = listen("user-dictionary", load);
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  const add = async () => {
    try {
      setWords(await userDictionary.add({ reading, surface, pos }));
      setMessage({ text: `「${surface.trim()}」を登録しました`, error: false });
      setReading("");
      setSurface("");
    } catch (e) {
      setMessage({ text: String(e), error: true });
    }
  };

  const save = async () => {
    if (!editing) return;
    try {
      setWords(await userDictionary.update(editing.old, editing.word));
      setMessage({ text: `「${editing.word.surface.trim()}」に書き換えました`, error: false });
      setEditing(null);
    } catch (e) {
      // 書き換えかけの内容は残し、直してもう一度保存できるようにする
      setMessage({ text: String(e), error: true });
    }
  };

  const remove = async (word: UserWord) => {
    try {
      setWords(await userDictionary.remove(word));
      setMessage({ text: `「${word.surface}」を削除しました`, error: false });
    } catch (e) {
      setMessage({ text: String(e), error: true });
    }
  };

  const shown = words ? sortWords(filterWords(words, query), order) : [];

  return (
    <div className="user-dictionary">
      <h1>ユーザー辞書に登録</h1>
      <form
        className="user-word-form"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input placeholder="表記" value={surface} onChange={(e) => setSurface(e.target.value)} aria-label="表記" />
        <input
          className="user-word-reading-input"
          placeholder="読み(ひらがな/英数)"
          value={reading}
          onChange={(e) => setReading(e.target.value)}
          aria-label="読み"
        />
        <PosSelect value={pos} onChange={setPos} />
        <button type="submit" disabled={words === null}>
          登録
        </button>
      </form>
      <p className={"settings-message" + (message?.error ? " error" : "")}>{message?.text ?? ""}</p>
      <div className="user-word-list-header">
        <h1>ユーザー辞書一覧</h1>
        <div className="user-word-tools">
          {searchOpen ? (
            <span className="user-word-search">
              <input
                placeholder="読みか表記で検索"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") closeSearch();
                }}
                onBlur={() => {
                  // 何も入れずに離れたら畳む。入れてあるときは絞り込みが効いているとわかるよう開いたままにする
                  if (query === "") setSearchOpen(false);
                }}
                aria-label="検索"
                autoFocus
              />
              <SearchIcon />
            </span>
          ) : (
            <button className="icon-button" onClick={() => setSearchOpen(true)} aria-label="検索" title="検索">
              <SearchIcon />
            </button>
          )}
          <span className="user-word-sort" ref={sortRef}>
            <button
              className={"icon-button" + (sortOpen ? " open" : "")}
              onClick={() => setSortOpen(!sortOpen)}
              aria-label="並び順"
              aria-haspopup="menu"
              aria-expanded={sortOpen}
              title="並び順"
            >
              <SortIcon />
            </button>
            {sortOpen && (
              <div className="sort-menu" role="menu">
                {WORD_ORDERS.map((o) => (
                  <button
                    key={o.key}
                    role="menuitemradio"
                    aria-checked={order === o.key}
                    className={order === o.key ? "selected" : ""}
                    onClick={() => {
                      setOrder(o.key);
                      setSortOpen(false);
                    }}
                  >
                    {o.title}
                  </button>
                ))}
              </div>
            )}
          </span>
        </div>
      </div>
      <div className="user-word-list">
        {words?.length === 0 && <p className="user-word-empty">まだ登録した語はありません</p>}
        {words && words.length > 0 && shown.length === 0 && <p className="user-word-empty">一致する語はありません</p>}
        {shown.map((w) =>
            editing && wordKey(editing.old) === wordKey(w) ? (
              <form
                className="user-word editing"
                key={wordKey(w)}
                onSubmit={(e) => {
                  e.preventDefault();
                  save();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setEditing(null);
                }}
              >
                <input
                  value={editing.word.surface}
                  onChange={(e) => setEditing({ ...editing, word: { ...editing.word, surface: e.target.value } })}
                  aria-label="表記"
                  autoFocus
                />
                <input
                  value={editing.word.reading}
                  onChange={(e) => setEditing({ ...editing, word: { ...editing.word, reading: e.target.value } })}
                  aria-label="読み"
                />
                <PosSelect
                  value={editing.word.pos}
                  onChange={(pos) => setEditing({ ...editing, word: { ...editing.word, pos } })}
                />
                <button type="submit">保存</button>
                <button type="button" onClick={() => setEditing(null)}>
                  やめる
                </button>
              </form>
            ) : (
              <div className="user-word" key={wordKey(w)}>
                <span className="user-word-surface">{w.surface}</span>
                <span className="user-word-reading">{w.reading}</span>
                <span className="user-word-pos">{posTitle(w.pos)}</span>
                <button onClick={() => setEditing({ old: w, word: { ...w } })} aria-label={`${w.surface} を書き換える`}>
                  編集
                </button>
                <button onClick={() => remove(w)} aria-label={`${w.surface} を削除`}>
                  削除
                </button>
              </div>
            ),
          )}
      </div>
    </div>
  );
}
