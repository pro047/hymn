import { Moon, Sun } from "lucide-react";
import { useState } from "react";

const STORAGE_KEY = "hymn_theme";

function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

// index.html applies the saved choice before the first paint; this only flips
// it afterwards and remembers the flip.
export default function ThemeToggle() {
  const [theme, setTheme] = useState(currentTheme);
  const next = theme === "dark" ? "light" : "dark";

  const handleClick = () => {
    if (next === "dark") document.documentElement.dataset.theme = "dark";
    else delete document.documentElement.dataset.theme;
    try {
      if (next === "dark") localStorage.setItem(STORAGE_KEY, "dark");
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Blocked storage: the switch still holds for this page.
    }
    setTheme(next);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-body text-ink-2 hover:bg-hover hover:text-ink"
    >
      {theme === "dark" ? (
        <Sun className="size-4" strokeWidth={1.5} />
      ) : (
        <Moon className="size-4" strokeWidth={1.5} />
      )}
      {theme === "dark" ? "라이트 모드" : "다크 모드"}
    </button>
  );
}
