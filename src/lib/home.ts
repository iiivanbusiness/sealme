// Where someone lands after signing in: the Dashboard, which with
// prospecting on is the day (a rep's tasks, or the team's for managers).
// A plain constant so the proxy (auth.config.ts) can send "/" here from
// the edge, without a round trip to the server's region.
export const HOME_PATH = "/dashboard";

export async function homePath(): Promise<string> {
  return HOME_PATH;
}
