import { createContext, useContext } from "react";

const doNothing = () => {};

/**
 * Reads GET /teams again. A page inside a team calls it after adding or removing
 * a song: the day the team's conti opens on may have moved.
 */
export const RefreshTeamsContext = createContext(doNothing);

export const useRefreshTeams = () => useContext(RefreshTeamsContext);
