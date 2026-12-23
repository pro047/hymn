import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";

import { teamSwitchPath } from "../lib/mobile-nav";
import TeamAvatar from "./team-avatar";

function TeamLabel({ team }) {
  return (
    <>
      <TeamAvatar name={team.name} size="md" />
      <span className="min-w-0 truncate text-title font-medium text-ink">{team.name}</span>
      <span className="min-w-0 truncate text-meta text-muted">{team.churchName}</span>
    </>
  );
}

function TeamSheet({ teams, currentTeam, onPick, onClose }) {
  const currentRef = useRef(null);

  useEffect(() => {
    currentRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const handleBackdropClick = (event) => {
    if (event.target === event.currentTarget) onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40"
      onClick={handleBackdropClick}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="내 팀"
        className="max-h-[80dvh] overflow-y-auto rounded-t-lg bg-panel pt-2 pb-[calc(12px+env(safe-area-inset-bottom))] transition-transform duration-200 motion-reduce:transition-none starting:translate-y-full"
      >
        <ul>
          {teams.map((team) => {
            const isCurrent = team.id === currentTeam.id;
            return (
              <li key={team.id}>
                <button
                  ref={isCurrent ? currentRef : undefined}
                  type="button"
                  aria-current={isCurrent ? "true" : undefined}
                  onClick={() => onPick(team)}
                  className="flex h-12 w-full items-center gap-2 px-4 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-hover"
                >
                  <TeamLabel team={team} />
                  {isCurrent ? (
                    <Check
                      aria-hidden="true"
                      className="ml-auto size-5 shrink-0 text-accent-ink"
                      strokeWidth={1.5}
                    />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>,
    document.body
  );
}

/** The team on screen; with two teams or more, also the way to the others. */
export default function TeamSwitcher({ teams, team, weekOf }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const { pathname } = useLocation();
  const navigate = useNavigate();

  if (teams.length < 2) {
    return (
      <div className="flex h-11 min-w-0 flex-1 items-center gap-2 px-2">
        <TeamLabel team={team} />
      </div>
    );
  }

  const handleClose = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  const handlePick = (picked) => {
    handleClose();
    if (picked.id !== team.id) navigate(teamSwitchPath(pathname, picked, weekOf));
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left focus-visible:outline-2 focus-visible:outline-accent active:bg-hover"
      >
        <TeamLabel team={team} />
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted" strokeWidth={1.5} />
      </button>
      {open ? (
        <TeamSheet teams={teams} currentTeam={team} onPick={handlePick} onClose={handleClose} />
      ) : null}
    </>
  );
}
