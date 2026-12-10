// Keeps the app's server awake so the first screen opens quickly.
// Netlify puts the server to sleep after a few idle minutes, and waking it
// took 4 to 6 seconds (measured in Netlify's own function log, Dec 2026),
// which is what made the phone app feel slow to open. Every 4 minutes this
// asks for the dashboard with no sign-in, so the server and the dashboard's
// code stay loaded. With no sign-in the request never reaches the database,
// so the database can still sleep and its free hours are not used up.
// It carries no data and no secrets: URL is the site's own address, which
// Netlify provides.
export default async () => {
  const site = process.env.URL;
  if (!site) return;
  const started = Date.now();
  const reply = await fetch(`${site}/dashboard`, { headers: { "cache-control": "no-store" } });
  await reply.arrayBuffer();
  console.log("keep warm", reply.status, `${Date.now() - started} ms`);
};

export const config = { schedule: "*/4 * * * *" };
