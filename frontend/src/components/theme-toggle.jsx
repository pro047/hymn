import { Moon, Sun } from "lucide-react";

import { useTheme } from "../lib/use-theme";

export default function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();

  return (
    <button
      type="button"
      onClick={toggleTheme}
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
