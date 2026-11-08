'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

async function simulatedClient(statuses, confirmation = true) {
  const { AritechClient } = await import('../lib/aritech/aritech-client.js');
  const client = new AritechClient({ encryptionKey: '000000000000000000000000' });
  const commands = [];
  client._withControlSession = async (name, props, action) => action(1);
  client._readArmIssues = async () => [];
  client.callEncrypted = async (payload) => {
    const command = payload.subarray(1, 3).toString('hex');
    commands.push(command);
    if (command === 'ce00') {
      const status = statuses.length > 1 ? statuses.shift() : statuses[0];
      return Buffer.from([0xa0, 0x20, 0, status >> 8, status & 255]);
    }
    const armCount = commands.filter(value => value === 'cf51').length;
    return Buffer.from([0xa0, 0, 1, command === 'cf51' && armCount > 1 && !confirmation ? 0 : 1]);
  };
  return { client, commands };
}

for (const [mode, prefix] of [['full', 0x0500], ['part1', 0x0400], ['part2', 0x1000]]) {
  test(`${mode}: accepts bypasses without forcing outputs or zones`, async () => {
    const { client, commands } = await simulatedClient([prefix + 3, prefix + 5]);
    await client.armArea(1, mode, false, { acceptInhibited: true });
    assert.equal(commands.filter(value => value === 'cf51').length, 2);
    assert.ok(!commands.includes('cf54'));
  });
}

test('normal arm still refuses bypasses', async () => {
  const { client, commands } = await simulatedClient([0x0503]);
  await assert.rejects(client.armArea(1), { code: 'ARM_INHIBITED' });
  assert.equal(commands.filter(value => value === 'cf51').length, 1);
});

test('negative bypass confirmation is rejected', async () => {
  const { client } = await simulatedClient([0x0503, 0x0505], false);
  await assert.rejects(client.armArea(1, 'full', false, { acceptInhibited: true }), { code: 'ARM_INHIBITED' });
});

for (const [status, code] of [[0x0501, 'ARM_FAULTS'], [0x0502, 'ARM_ACTIVE_ZONES']]) {
  test(`bypass acceptance refuses ${code}, including after confirmation`, async () => {
    for (const statuses of [[status], [0x0503, status]]) {
      const { client, commands } = await simulatedClient(statuses);
      await assert.rejects(client.armArea(1, 'full', false, { acceptInhibited: true }), { code });
      assert.ok(!commands.includes('cf54'));
    }
  });
}

test('force arm can confirm bypasses after forcing a fault', async () => {
  const { client, commands } = await simulatedClient([0x0501, 0x0503, 0x0505]);
  await client.armArea(1, 'full', true);
  assert.equal(commands.filter(value => value === 'cf54').length, 1);
  assert.equal(commands.filter(value => value === 'cf51').length, 2);
});

test('invalid mode sends no commands', async () => {
  const { client, commands } = await simulatedClient([]);
  await assert.rejects(client.armArea(1, 'invalid', false, { acceptInhibited: true }), { code: 'ARM_FAILED' });
  assert.equal(commands.length, 0);
});