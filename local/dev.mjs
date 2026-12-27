import { start } from "./runtime.mjs";
const { mf, origin } = await start({
  port: 8787,
  storage: ".wrangler/demo-data",
});
if (process.argv.includes("--migrate")) {
  console.log("Local D1 ready");
  await mf.dispose();
} else {
  console.log("Codex Community demo", origin);
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, async () => {
      await mf.dispose();
      process.exit(0);
    });
}
