import { useState } from "react";

const STORAGE_KEY = "hymn_theme";

type Theme = "dark" | "light";

function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

// index.html applies the saved choice before the first paint; this only flips
// it afterwards and remembers the flip.
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(currentTheme);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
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

  return { theme, toggleTheme };
}
