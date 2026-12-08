import test from "node:test";
import assert from "node:assert/strict";
import { deriveKey, isSealed, isValidCode, newSalt, seal, unseal, unsealWithCode } from "../js/vault.js";

const state = { participants: [{ id: "p1", firstName: "Anna", lastName: "Muster" }], cards: [] };

test("Verschlüsselte Daten lassen sich nur mit dem richtigen Code öffnen", async () => {
  const salt = newSalt();
  const key = await deriveKey("123456", salt, 1000);
  const record = await seal(state, key, salt, 1000);
  assert.equal(isSealed(record), true);
  assert.equal(new TextDecoder().decode(record.data).includes("Anna"), false);
  assert.deepEqual(await unseal(record, key), state);
  assert.deepEqual((await unsealWithCode(record, "123456")).state, state);
  await assert.rejects(unsealWithCode(record, "654321"));
});

test("Code besteht aus genau 6 Ziffern", () => {
  assert.equal(isValidCode("012345"), true);
  assert.equal(isValidCode("12345"), false);
  assert.equal(isValidCode("12345a"), false);
  assert.equal(isSealed(state), false);
});
