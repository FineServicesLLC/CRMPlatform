// A timer for Automation. Every 30 minutes Netlify calls this, and it asks the
// app to do any workflow steps that have come due ("wait 2 days, then...").
// Without it, waits would only finish when someone next opened the app.
// It carries no data and no secrets: URL is the site's own address, which
// Netlify provides.
export default async () => {
  const site = process.env.URL;
  if (!site) return;
  const reply = await fetch(`${site}/api/workflows/run`, { method: "POST" });
  console.log("workflow timer", reply.status, await reply.text());
};

export const config = { schedule: "*/30 * * * *" };
