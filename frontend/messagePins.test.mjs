import assert from "node:assert/strict";
import {
  MAX_PINS_PER_USER,
  collectPinnedMessages,
  findMessageById,
  migrateLegacyChatPins,
  pinnedIdSet,
  pruneUnavailablePins,
  sanitizeMessageId,
  setMessagePinned,
  snapshotForPin,
  unavailablePinStub,
  withSavedFlags,
} from "./messagePins.mjs";

function emptyStore() {
  return { users: {}, sessions: {}, channel_messages: {}, chat_messages: {}, message_pins: {}, message_pin_snapshots: {} };
}

const userId = "user-a";
const msgId = "msg-111";

assert.equal(sanitizeMessageId(""), null);
assert.equal(sanitizeMessageId("  abc  "), "abc");

const store = emptyStore();
store.channel_messages.general = [
  {
    id: msgId,
    body: "Hello lounge",
    created_at: "2026-01-01T12:00:00.000Z",
    author: { id: "other", full_name: "Peer" },
    channel_slug: "general",
  },
];

assert.ok(findMessageById(store, msgId));
let pin = setMessagePinned(store, userId, msgId, true, store.channel_messages.general[0]);
assert.ok(pin.ok);
assert.ok(pinnedIdSet(store, userId).has(msgId));
assert.deepEqual(withSavedFlags(store, userId, store.channel_messages.general)[0].saved, true);

const listed = collectPinnedMessages(store, userId);
assert.equal(listed.length, 1);
assert.equal(listed[0].body, "Hello lounge");

store.channel_messages.general = [];
const listedAfterDelete = collectPinnedMessages(store, userId);
assert.equal(listedAfterDelete.length, 1);
assert.equal(listedAfterDelete[0].body, "Hello lounge");

delete store.message_pin_snapshots[userId][msgId];
const listedOrphan = collectPinnedMessages(store, userId);
assert.match(listedOrphan[0].body, /no longer available/i);

assert.ok(unavailablePinStub("x").body.includes("no longer available"));

const compact = snapshotForPin({ id: msgId, body: "x", attachments: [{ id: "1" }], author: { id: "1" } });
assert.equal(compact.attachments.length, 0);
assert.equal(compact.body, "x");

store.chat_messages = {
  legacy: { id: "legacy", author_id: userId, saved: true, body: "old", created_at: "2020-01-01T00:00:00.000Z" },
};
assert.ok(migrateLegacyChatPins(store, userId));
assert.ok(pinnedIdSet(store, userId).has("legacy"));

const limitStore = emptyStore();
for (let i = 0; i < MAX_PINS_PER_USER; i++) {
  setMessagePinned(limitStore, userId, `id-${i}`, true, { id: `id-${i}`, body: "b" });
}
const blocked = setMessagePinned(limitStore, userId, "one-more", true, { id: "one-more", body: "b" });
assert.equal(blocked.ok, false);
assert.equal(blocked.reason, "limit");

const orphanStore = emptyStore();
setMessagePinned(orphanStore, userId, "gone", true, { id: "gone", body: "snap" });
delete orphanStore.message_pin_snapshots[userId].gone;
assert.ok(pruneUnavailablePins(orphanStore, userId));
assert.equal(pinnedIdSet(orphanStore, userId).size, 0);

console.log("messagePins.test.mjs: ok");