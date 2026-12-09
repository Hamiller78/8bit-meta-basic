// A private, per-run marker lets the test orchestrator track only processes
// and captures created by the launcher it started.
export function reportTestLaunch(details) {
  const token = process.env.METABASIC_TEST_RUN_TOKEN;
  if (token) console.log(`\nMETABASIC_TEST_LAUNCH ${JSON.stringify({ token, ...details })}`);
}
