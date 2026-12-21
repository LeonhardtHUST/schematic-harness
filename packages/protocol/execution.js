import { createRunnerClient } from './runner-client.js';
export function createExecutionRuntime({ readConfig, env = process.env, runnerClient } = {}) {
  const client = runnerClient ?? createRunnerClient({ readConfig, env });

  async function renderRunner({ backend, source, timeoutMs, grant, signal } = {}) {
    return client.render({ backend, source, timeoutMs, grant, signal });
  }

  async function simulationRunner({
    analysis,
    netlist,
    netlist_sha256,
    timeoutMs,
    grant,
    signal,
  } = {}) {
    return client.simulate({ analysis, netlist, netlist_sha256, timeoutMs, grant, signal });
  }

  return { renderRunner, simulationRunner, runnerClient: client };
}
