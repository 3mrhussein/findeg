// The agents' settings, read from one table and the run's environment. Run with
// `node --test '.sandcastle/*.test.ts'`.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_AGENTS, agentSettings } from './agents.ts';

describe('the agents', () => {
  it('uses the defaults when no override is set, with the merger and reviewer on high effort', () => {
    assert.deepEqual(agentSettings({}), DEFAULT_AGENTS);
    assert.equal(DEFAULT_AGENTS.merger.effort, 'high');
    assert.equal(DEFAULT_AGENTS.reviewer.effort, 'high');
    assert.equal(DEFAULT_AGENTS.implementer.model, 'claude-haiku-5-5');
  });

  it("switches the implementer's model for one run, and leaves every other role as it is", () => {
    const settings = agentSettings({ SANDCASTLE_IMPLEMENTER_MODEL: 'claude-sonnet-5-5' });

    assert.equal(settings.implementer.model, 'claude-sonnet-5-5');
    assert.equal(settings.implementer.effort, undefined);
    assert.equal(settings.implementer.maxTurns, DEFAULT_AGENTS.implementer.maxTurns);
    assert.deepEqual({ ...settings, implementer: DEFAULT_AGENTS.implementer }, DEFAULT_AGENTS);
  });

  it("sets the implementer's effort for one run", () => {
    const settings = agentSettings({
      SANDCASTLE_IMPLEMENTER_MODEL: 'claude-sonnet-5-5',
      SANDCASTLE_IMPLEMENTER_EFFORT: 'high',
    });

    assert.equal(settings.implementer.effort, 'high');
    assert.equal(settings.implementer.model, 'claude-sonnet-5-5');
  });

  it('treats an empty variable as unset', () => {
    assert.deepEqual(
      agentSettings({ SANDCASTLE_IMPLEMENTER_MODEL: '', SANDCASTLE_IMPLEMENTER_EFFORT: '' }),
      DEFAULT_AGENTS,
    );
  });

  it('refuses a model id or an effort the provider cannot take', () => {
    assert.throws(
      () => agentSettings({ SANDCASTLE_IMPLEMENTER_MODEL: 'claude sonnet; rm -rf /' }),
      /SANDCASTLE_IMPLEMENTER_MODEL must be a model id/,
    );
    assert.throws(
      () => agentSettings({ SANDCASTLE_IMPLEMENTER_EFFORT: 'ultra' }),
      /SANDCASTLE_IMPLEMENTER_EFFORT must be one of low, medium, high, xhigh, max/,
    );
  });
});
