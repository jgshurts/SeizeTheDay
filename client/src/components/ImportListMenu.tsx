import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FileDown, FileUp, Upload } from "lucide-react";
import { ICON_BUTTON_CLASS } from "./ColumnHeader";

interface ImportListMenuProps {
  onImport: () => void;
  onDownloadTemplate: () => void;
}

const ITEM_CLASS = "flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100";

export function ImportListMenu({ onImport, onDownloadTemplate }: ImportListMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Placed against the window, not the button, because the Tasks column clips
  // whatever hangs over its edge. Kept on screen wherever the toolbar wraps to.
  useLayoutEffect(() => {
    const button = ref.current;
    const menu = menuRef.current;
    if (!open || !button || !menu) return;
    const box = button.getBoundingClientRect();
    menu.style.top = `${box.bottom + 4}px`;
    menu.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleMouseDown(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    // Scrolling or resizing would leave the menu behind its button.
    const close = () => setOpen(false);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  function choose(action: () => void) {
    setOpen(false);
    action();
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title="Import list"
        aria-label="Import list"
        aria-haspopup="menu"
        aria-expanded={open}
        className={ICON_BUTTON_CLASS}
      >
        <Upload size={16} />
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          className="fixed z-30 w-60 rounded border border-slate-200 bg-white py-1 text-sm shadow-lg"
        >
          <button type="button" role="menuitem" onClick={() => choose(onImport)} className={ITEM_CLASS}>
            <FileUp size={14} /> Import list from text file
          </button>
          <button type="button" role="menuitem" onClick={() => choose(onDownloadTemplate)} className={ITEM_CLASS}>
            <FileDown size={14} /> Download list template file
          </button>
        </div>
      )}
    </div>
  );
}
