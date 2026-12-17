import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Quote, X } from "lucide-react";
import type { ConversationQuote } from "./conversation-quotes";
type Selected = Omit<ConversationQuote, "id"> & { left: number; top: number };
const Context = createContext<{ quotes: ConversationQuote[]; clear: () => void; remove: (id: string) => void }>(
  { quotes: [], clear: () => {}, remove: () => {} },
);
export const useConversationReferences = () => useContext(Context);

export function ConversationReferences({
  project,
  onQuote,
  children,
}: {
  project: string;
  onQuote: () => void;
  children: ReactNode;
}) {
  const [quotes, setQuotes] = useState<ConversationQuote[]>([]),
    [selected, setSelected] = useState<Selected | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    setSelected(null);
    setError("");
  }, [project]);
  const current = quotes.filter((quote) => quote.project === project);
  useEffect(() => {
    const change = () => {
      const selection = getSelection();
      const element = (node: Node | null) => (node instanceof Element ? node : node?.parentElement);
      const start = element(selection?.anchorNode || null)?.closest<HTMLElement>("[data-cite-source]");
      const end = element(selection?.focusNode || null)?.closest<HTMLElement>("[data-cite-source]");
      if (
        !project ||
        !selection ||
        selection.isCollapsed ||
        !selection.rangeCount ||
        !start ||
        start !== end ||
        !selection.toString().trim()
      ) {
        setSelected(null);
        return;
      }
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      setSelected({
        project,
        text: selection.toString(),
        source: start.dataset.citeSource!,
        invocation: start.dataset.citeInvocation || "未记录",
        role: start.dataset.citeRole || "Agent",
        left: Math.max(8, Math.min(innerWidth - 180, rect.left)),
        top: Math.max(8, Math.min(innerHeight - 46, rect.bottom + 8)),
      });
    };
    const hide = () => setSelected(null);
    document.addEventListener("selectionchange", change);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("selectionchange", change);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [project]);
  const add = () => {
    if (!selected || selected.project !== project) return;
    if (selected.text.length > 4000) {
      setError("每个引用最多 4000 字，请缩小选中文字范围。");
      return;
    }
    if (
      current.length >= 5 ||
      current.reduce((total, quote) => total + quote.text.length, 0) + selected.text.length > 8000
    ) {
      setError("一次最多引用 5 个片段、合计 8000 字，请先移除不需要的引用。");
      return;
    }
    if (!current.some((quote) => quote.source === selected.source && quote.text === selected.text))
      setQuotes((old) => [...old, { ...selected, id: crypto.randomUUID(), project }]);
    setSelected(null);
    setError("");
    getSelection()?.removeAllRanges();
    onQuote();
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelected(null);
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "q" && selected) {
        event.preventDefault();
        add();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [selected, current, project]);
  return (
    <Context.Provider
      value={{
        quotes: current,
        clear: () => setQuotes((old) => old.filter((q) => q.project !== project)),
        remove: (id) => setQuotes((old) => old.filter((quote) => quote.id !== id)),
      }}
    >
      {children}
      {selected && (
        <button
          className="quote-selection-action"
          style={{ left: selected.left, top: selected.top }}
          onMouseDown={(event) => event.preventDefault()}
          onClick={add}
          aria-label="引用选中文字"
          title="引用选中文字（Ctrl+Shift+Q）"
        >
          <Quote size={15} />
          引用选中文字
        </button>
      )}
      {error && (
        <div className="quote-selection-error" role="alert">
          {error}
          <button aria-label="关闭引用提示" onClick={() => setError("")}>
            <X size={14} />
          </button>
        </div>
      )}
    </Context.Provider>
  );
}

export function QuoteCards({ busy = false }: { busy?: boolean }) {
  const { quotes, remove } = useConversationReferences();
  if (!quotes.length) return null;
  return (
    <div className="conversation-quote-cards" aria-label="待发送的会话引用">
      {quotes.map((quote, index) => (
        <article key={quote.id}>
          <div className="section-heading">
            <strong>
              <Quote size={14} />
              引用 {index + 1} · {quote.role}
            </strong>
            <button
              aria-label={`移除引用 ${index + 1}`}
              className="icon-button"
              disabled={busy}
              onClick={() => remove(quote.id)}
            >
              <X size={14} />
            </button>
          </div>
          <blockquote>{quote.text}</blockquote>
          <small title={`${quote.invocation} · ${quote.source}`}>来源会话：{quote.invocation}</small>
        </article>
      ))}
    </div>
  );
}
