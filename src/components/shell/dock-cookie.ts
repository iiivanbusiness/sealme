// The cookie that remembers a folded dock. Its own module (no "use client"),
// so the server layout reads the real name: imported from the client frame
// it arrived as a client reference and the server looked up a cookie with
// no name.
export const DOCK_COOKIE = "sm-dock";
