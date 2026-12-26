import { useEffect, useState } from "react";

/**
 * A date read off the clock, kept current while the page stays open. One timer
 * is aimed at the moment it turns instead of polling. A sleeping device can hold
 * that timer past midnight, which is why a return to the page reads again too.
 *
 * Both arguments must be stable: `readDate()` is the value, `msUntilTurn()` the
 * time left until it changes.
 */
export function useTurningDate(readDate, msUntilTurn) {
  const [date, setDate] = useState(() => readDate());

  useEffect(() => {
    let timer;

    const refresh = () => {
      clearTimeout(timer);
      setDate(readDate());
      timer = setTimeout(refresh, msUntilTurn());
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };

    timer = setTimeout(refresh, msUntilTurn());
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [readDate, msUntilTurn]);

  return date;
}
