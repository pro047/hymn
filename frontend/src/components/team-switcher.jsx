import { Check, ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { teamSwitchPath } from "../lib/mobile-nav";
import BottomSheet from "./bottom-sheet";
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
  return (
    <BottomSheet label="내 팀" onClose={onClose}>
      <ul>
        {teams.map((team) => {
          const isCurrent = team.id === currentTeam.id;
          return (
            <li key={team.id}>
              <button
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
    </BottomSheet>
  );
}

/** The team on screen; with two teams or more, also the way to the others. */
export default function TeamSwitcher({ teams, team, openingDayFor }) {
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
    if (picked.id !== team.id) {
      navigate(teamSwitchPath(pathname, picked, openingDayFor(picked)));
    }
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
