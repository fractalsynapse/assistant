import assert from 'node:assert/strict';
import { Context } from 'cordis';
import { AgentJournal, CapabilityRegistry, type AgentDefinition } from '@fractalsynapse/agent';
import { runnerPlugin } from '@fractalsynapse/agent/cordis';
import { SqliteInbox, SqliteJournalStorage } from '@fractalsynapse/agent/sqlite';

const scope = 'clean-consumer-fixture';
const storage = new SqliteJournalStorage('journal.sqlite');
const inbox = new SqliteInbox('inbox.sqlite', scope);
const definition: AgentDefinition = {
  id: 'fixture',
  revision: '1',
  source: inbox.name,
  instructions: 'Review the queued work',
  capabilities: [],
};
const context = new Context();
try {
  inbox.put('case-1', { text: 'consumer fixture' });
  await context.use(runnerPlugin, {
    scope, definition, source: inbox,
    journal: new AgentJournal(storage),
    capabilities: new CapabilityRegistry([]),
    runtime: { async run({ batch }) { return { kind: 'ready', result: batch.data }; } },
  });
  const [outcome] = await context.assistantRunner.runOnce();
  assert.equal(outcome?.state, 'committed');
  assert.deepEqual(outcome?.result, { text: 'consumer fixture' });
  assert.deepEqual(await context.assistantRunner.runOnce(), []);
  console.log('Clean npm consumer processed and committed one versioned batch.');
} finally {
  await context.fiber.dispose();
  inbox.close();
  storage.close();
}
