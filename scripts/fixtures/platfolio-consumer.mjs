import assert from 'node:assert/strict';
import { Context } from 'cordis';
import { AgentJournal, CapabilityRegistry } from '@fractalsynapse/agent';
import { runnerPlugin } from '@fractalsynapse/agent/cordis';
import { SqliteJournalStorage } from '@fractalsynapse/agent/sqlite';
import { createAgentWorker } from './platfolio-kernel.mjs';

const scope = 'support-project';
const finished = Promise.withResolvers();
const effects = [];
let claim;
const tool = { name: 'lookup', description: 'Read the admitted report', effect: 'read', inputSchema: { type: 'string' },
  call(input) { assert.equal(input, 'report-1'); effects.push('lookup'); return 'evidence'; } };
const source = { name: 'support', filters: [], async prepare() { return [{
  inputKeys: ['report-1'], inputVersions: ['2'], tools: [tool],
  async commit(active) { assert.ok(await active()); effects.push('host commit'); return 1; },
}]; } };

const worker = await createAgentWorker({
  projectId: scope, sources: [source], tools: [tool],
  journal: {
    async claimAgentRun(input) { assert.equal(input.projectId, scope); claim = input; return true; },
    async isAgentRunActive(project, run) { return project === scope && run === claim.run.id; },
    async finishAgentRun(project, run, outcome) { finished.resolve({ project, run, ...outcome }); },
  },
  runtime: {
    async run(instructions, [admitted], signal) {
      assert.equal(admitted.name, tool.name);
      const context = new Context();
      const storage = new SqliteJournalStorage(':memory:');
      try {
        await context.plugin(runnerPlugin, {
          scope, definition: { id: 'support', revision: claim.run.version, source: source.name, instructions, capabilities: [admitted.name] },
          journal: new AgentJournal(storage),
          capabilities: new CapabilityRegistry([{ ...admitted,
            parse(input) { assert.equal(input, 'report-1'); return input; },
            authorize(context) { return context.scope === scope && context.inputs[0]?.key === 'report-1'; },
            invoke(_context, input) { return admitted.call(input); },
            parseResult(result) { assert.equal(result, 'evidence'); return result; },
          }]),
          source: { name: source.name,
            async scan() { return [{ inputs: [{ key: 'report-1', version: '2' }], data: 'report-1' }]; },
            async commit({ result }) { assert.equal(result, 'evidence'); return 'committed'; },
          },
          runtime: { async run(work) {
            await assert.rejects(work.invoke('unlisted', work.batch.data));
            return { kind: 'ready', result: await work.invoke(admitted.name, work.batch.data) };
          } },
        });
        const [result] = await context.assistantRunner.runOnce(signal);
        assert.equal(result.state, 'committed');
      } finally {
        await context.fiber.dispose();
        storage.close();
      }
    },
  },
});
try {
  await worker.poll({ concurrency: 1, agents: [{
    id: 'support', persona: 'Triage support', objectives: ['Read the admitted report'], goals: [],
    measures: ['Verified evidence'], constraints: [], enabled: true, intervalMinutes: 10,
    sources: [{ name: source.name }], tools: [tool.name],
  }] });
  assert.deepEqual(await finished.promise, { project: scope, run: claim.run.id, status: 'saved', calls: 1, decisions: 1 });
  assert.deepEqual(effects, ['lookup', 'host commit']);
  console.log('Platfolio kernel admitted its report through the installed runner and committed through its own host.');
} finally {
  await worker.dispose();
}
