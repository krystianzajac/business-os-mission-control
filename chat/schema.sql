-- Agent Chat, Cloudflare D1 (SQLite). For a new database only: there is no upgrade, and schema-check.sql refuses every other layout. Apply with:
--   npx wrangler d1 execute business-os-chat --remote --file chat/schema.sql
--   kind: pair (one person, one agent, for good) or group; fixed at the start
--   domain: the creator's email domain; NULL when a chat_access:all person created it
--   agents_domain: its agents' domain when it started; NULL for one agent in no domain
CREATE TABLE conversations (
  id TEXT NOT NULL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('pair', 'group')),
  title TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  domain TEXT,
  agents_domain TEXT
);

--   n: the order in which messages were written; never reused, and kept by a backup
--   id: the envelope message_id
--   author: principal from a verified identity, never from the payload
--   body: message text; empty for system events
--   envelope: connect-schema v0.1 envelope JSON (kind = 'message')
--   payload: short typed JSON: on an ACK {"acknowledges": SHA-256 of the text, "no_reply_needed"?}
CREATE TABLE messages (
  n INTEGER PRIMARY KEY AUTOINCREMENT CHECK (n > 0),
  id TEXT NOT NULL UNIQUE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  kind TEXT NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'system')),
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  envelope TEXT,
  payload TEXT,
  in_reply_to TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX messages_by_conversation ON messages (conversation_id, created_at);
CREATE INDEX messages_by_reply ON messages (in_reply_to);
-- What was written is kept as it was; only an erasure takes a message away. The word UNIQUE: an answer that lost a race is told by it.
CREATE TRIGGER messages_once BEFORE INSERT ON messages WHEN EXISTS (SELECT 1 FROM messages WHERE id = NEW.id OR n = NEW.n) BEGIN SELECT RAISE(ABORT, 'UNIQUE: a message is kept'); END;
CREATE TRIGGER messages_no_update BEFORE UPDATE ON messages BEGIN SELECT RAISE(ABORT, 'a message is kept'); END;

-- Who is in a conversation, and since which message: rows that are only ever added to, the newest one for a person or agent counts.
--   act: start, add, back (in) or leave, remove, away (out); away and back are written when the people settings change (service_people)
--   by: who did it
--   since: the last message that was there when they came in, or went out; a member sees the ones after it
--   history: the adder gave a person what was written before (as far as they see it themselves)
CREATE TABLE members (
  id INTEGER PRIMARY KEY AUTOINCREMENT CHECK (id > 0),
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  principal TEXT NOT NULL,
  act TEXT NOT NULL CHECK (act IN ('start', 'add', 'back', 'leave', 'remove', 'away')),
  by TEXT NOT NULL,
  since INTEGER NOT NULL,
  history INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL
);
CREATE INDEX members_by_conversation ON members (conversation_id, principal, id);
CREATE TRIGGER members_no_update BEFORE UPDATE ON members BEGIN SELECT RAISE(ABORT, 'who was in a conversation is kept'); END;
CREATE TRIGGER members_no_delete BEFORE DELETE ON members BEGIN SELECT RAISE(ABORT, 'who was in a conversation is kept'); END;
CREATE TRIGGER members_no_replace BEFORE INSERT ON members WHEN EXISTS (SELECT 1 FROM members WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'who was in a conversation is kept'); END;
-- Who is in it now.
CREATE VIEW room AS SELECT m.conversation_id, m.principal, m.id AS member, m.since FROM members m
  WHERE m.act IN ('start', 'add', 'back') AND m.id = (SELECT max(x.id) FROM members x WHERE x.conversation_id = m.conversation_id AND x.principal = m.principal);
-- The one rule for who sees which message: a member, the ones since they were started with or last added, but for the time they were away; and a person, for good, what they wrote or acknowledged,
-- what they acknowledged or replied to, and the acknowledgements of their own messages made while they were in. Everything that reads messages reads them here (tests/seen.test.mjs).
CREATE VIEW seen AS SELECT r.principal AS viewer, m.* FROM messages m JOIN room r ON r.conversation_id = m.conversation_id WHERE EXISTS (SELECT 1 FROM members i WHERE i.conversation_id = r.conversation_id AND i.principal = r.principal AND i.act IN ('start', 'add', 'back') AND i.since < m.n
      AND i.id >= (SELECT max(e.id) FROM members e WHERE e.conversation_id = i.conversation_id AND e.principal = i.principal AND e.act IN ('start', 'add'))
      AND NOT EXISTS (SELECT 1 FROM members o WHERE o.id = (SELECT min(y.id) FROM members y WHERE y.conversation_id = i.conversation_id AND y.principal = i.principal AND y.id > i.id) AND m.n > o.since))
  UNION SELECT p.principal AS viewer, m.* FROM messages m JOIN (SELECT DISTINCT conversation_id, principal FROM members WHERE principal LIKE 'human:%') p ON p.conversation_id = m.conversation_id
  WHERE m.author = p.principal OR EXISTS (SELECT 1 FROM messages x WHERE x.in_reply_to = m.id AND x.author = p.principal)
    OR (json_extract(m.envelope, char(36) || '.type') = 'ACK' AND EXISTS (SELECT 1 FROM messages x WHERE x.id = m.in_reply_to AND x.author = p.principal)
      AND EXISTS (SELECT 1 FROM members i, members o WHERE i.conversation_id = p.conversation_id AND i.principal = p.principal AND i.act IN ('start', 'add', 'back') AND i.since < m.n
        AND o.id = (SELECT min(y.id) FROM members y WHERE y.conversation_id = p.conversation_id AND y.principal = p.principal AND y.id > i.id) AND m.n <= o.since));
-- A voice note (staging/voice): at most one for a message, seen by whoever sees the message. The service works out kind, bytes and sha256
-- from the sound itself; duration_ms is what the page says and nothing rests on it. The sound is a table of its own, so that no list
-- reads it; a person's voice is personal data, so an administrator may erase sound and transcript, and the row here stays.
CREATE TABLE attachments (
  message_id TEXT NOT NULL PRIMARY KEY REFERENCES messages(id) DEFERRABLE INITIALLY DEFERRED,
  kind TEXT NOT NULL CHECK (kind IN ('voice')),
  media_type TEXT NOT NULL CHECK (media_type IN ('audio/mp4', 'audio/webm')),
  bytes INTEGER NOT NULL CHECK (bytes > 0 AND bytes <= 1500000),
  sha256 TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TRIGGER attachments_no_update BEFORE UPDATE ON attachments BEGIN SELECT RAISE(ABORT, 'an attachment is kept'); END;
CREATE TRIGGER attachments_once BEFORE INSERT ON attachments WHEN EXISTS (SELECT 1 FROM attachments WHERE message_id = NEW.message_id OR rowid = NEW.rowid) OR EXISTS (SELECT 1 FROM messages WHERE id = NEW.message_id) BEGIN SELECT RAISE(ABORT, 'an attachment is kept, and comes before its message'); END;
CREATE TRIGGER attachments_no_delete BEFORE DELETE ON attachments BEGIN SELECT RAISE(ABORT, 'an attachment is kept'); END;
CREATE TABLE attachment_sounds (
  message_id TEXT NOT NULL PRIMARY KEY REFERENCES messages(id) DEFERRABLE INITIALLY DEFERRED,
  sound BLOB NOT NULL
);
CREATE TRIGGER attachment_sounds_no_update BEFORE UPDATE ON attachment_sounds BEGIN SELECT RAISE(ABORT, 'a sound is kept as it came'); END;
CREATE TRIGGER attachment_sounds_once BEFORE INSERT ON attachment_sounds WHEN typeof(NEW.sound) <> 'blob' OR EXISTS (SELECT 1 FROM attachment_sounds WHERE message_id = NEW.message_id OR rowid = NEW.rowid) OR EXISTS (SELECT 1 FROM messages WHERE id = NEW.message_id) OR NOT EXISTS (SELECT 1 FROM attachments WHERE message_id = NEW.message_id AND bytes = length(NEW.sound)) BEGIN SELECT RAISE(ABORT, 'a sound is kept as it came: after its attachment, as long as that says, before its message'); END;
-- What a machine heard, made by the service alone from the stored sound: the newest n counts. Never the message's own text.
CREATE TABLE transcripts (
  n INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT NOT NULL REFERENCES messages(id) DEFERRABLE INITIALLY DEFERRED,
  state TEXT NOT NULL CHECK (state IN ('made', 'empty', 'failed')),
  text TEXT NOT NULL,
  made_by TEXT NOT NULL,
  made_at TEXT NOT NULL,
  language TEXT
);
CREATE INDEX transcripts_by_message ON transcripts (message_id, n);
CREATE TRIGGER transcripts_no_update BEFORE UPDATE ON transcripts BEGIN SELECT RAISE(ABORT, 'a transcript is kept'); END;
CREATE TRIGGER transcripts_once BEFORE INSERT ON transcripts WHEN EXISTS (SELECT 1 FROM transcripts WHERE n = NEW.n) OR NOT EXISTS (SELECT 1 FROM attachments WHERE message_id = NEW.message_id) BEGIN SELECT RAISE(ABORT, 'a transcript is kept, and is of a voice'); END;
-- A voice that an administrator erased: the sound and its words are gone, and nothing puts them back. The message and its attachment row stay.
CREATE TABLE voice_erased (
  message_id TEXT NOT NULL PRIMARY KEY REFERENCES messages(id),
  erased_by TEXT NOT NULL,
  erased_at TEXT NOT NULL
);
CREATE TRIGGER voice_erased_no_update BEFORE UPDATE ON voice_erased BEGIN SELECT RAISE(ABORT, 'an erasure is kept'); END;
CREATE TRIGGER voice_erased_once BEFORE INSERT ON voice_erased WHEN EXISTS (SELECT 1 FROM voice_erased WHERE message_id = NEW.message_id OR rowid = NEW.rowid) OR NOT EXISTS (SELECT 1 FROM attachments WHERE message_id = NEW.message_id) OR EXISTS (SELECT 1 FROM attachment_sounds WHERE message_id = NEW.message_id) OR EXISTS (SELECT 1 FROM transcripts WHERE message_id = NEW.message_id) BEGIN SELECT RAISE(ABORT, 'an erasure is of a voice whose sound and words are gone, once'); END;
CREATE TRIGGER voice_erased_no_delete BEFORE DELETE ON voice_erased BEGIN SELECT RAISE(ABORT, 'an erasure is kept'); END;
CREATE TRIGGER voice_erased_sound BEFORE INSERT ON attachment_sounds WHEN EXISTS (SELECT 1 FROM voice_erased WHERE message_id = NEW.message_id) BEGIN SELECT RAISE(ABORT, 'this voice was erased'); END;
CREATE TRIGGER voice_erased_words BEFORE INSERT ON transcripts WHEN EXISTS (SELECT 1 FROM voice_erased WHERE message_id = NEW.message_id) BEGIN SELECT RAISE(ABORT, 'this voice was erased'); END;
-- How much sound a caller had turned into words in a day, dictation included.
CREATE TABLE voice_use (
  principal TEXT NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('words', 'note')),
  ms INTEGER NOT NULL CHECK (typeof(ms) = 'integer' AND ms > 0),
  PRIMARY KEY (principal, day, kind)
);
CREATE TRIGGER voice_use_more BEFORE UPDATE ON voice_use WHEN NEW.ms < OLD.ms OR NEW.principal <> OLD.principal OR NEW.day <> OLD.day OR NEW.kind <> OLD.kind BEGIN SELECT RAISE(ABORT, 'what was used only grows'); END;
CREATE TRIGGER voice_use_stays BEFORE DELETE ON voice_use BEGIN SELECT RAISE(ABORT, 'what was used only grows'); END;
-- It must let the upsert through, which comes here before its ON CONFLICT: refused is only less than there is, or another row's number.
CREATE TRIGGER voice_use_once BEFORE INSERT ON voice_use WHEN EXISTS (SELECT 1 FROM voice_use WHERE (principal = NEW.principal AND day = NEW.day AND kind = NEW.kind AND ms > NEW.ms) OR (rowid = NEW.rowid AND NOT (principal = NEW.principal AND day = NEW.day AND kind = NEW.kind))) BEGIN SELECT RAISE(ABORT, 'what was used only grows'); END;
-- No message without words, but an acknowledgement and a voice note (its attachment in the same transaction).
CREATE TRIGGER messages_say_something BEFORE INSERT ON messages WHEN NEW.kind = 'message' AND NEW.body = '' AND COALESCE(json_extract(NEW.envelope, char(36) || '.type'), '') <> 'ACK' AND NOT EXISTS (SELECT 1 FROM attachments WHERE message_id = NEW.id) AND NOT EXISTS (SELECT 1 FROM files WHERE message_id = NEW.id) BEGIN SELECT RAISE(ABORT, 'a message without words'); END;
CREATE TRIGGER messages_have_their_sound BEFORE INSERT ON messages WHEN EXISTS (SELECT 1 FROM attachments WHERE message_id = NEW.id) AND NOT EXISTS (SELECT 1 FROM attachment_sounds WHERE message_id = NEW.id) BEGIN SELECT RAISE(ABORT, 'a note without its sound'); END;

-- Reactions: an emoji from a person or an agent on a message they see, one per who, emoji and message. Information only: never a
-- confirmation, an approval, an answer or consent. Taken back by its author (the server deletes only the caller's own); both audited. Its room
-- is the conversation's newest member row when it was made, removed_room when it was taken back: whoever was out at either never sees that change.
CREATE TABLE reactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT CHECK (id > 0),
  message_id TEXT NOT NULL REFERENCES messages(id),
  who TEXT NOT NULL,
  emoji TEXT NOT NULL CHECK (typeof(emoji) = 'text' AND length(emoji) BETWEEN 1 AND 16),
  room INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  removed_room INTEGER,
  removed_at TEXT,
  CHECK ((removed_room IS NULL) = (removed_at IS NULL))
);
-- One that stands for each who, emoji and message; taken back is a recorded change, not a deletion.
CREATE UNIQUE INDEX reactions_standing ON reactions (message_id, who, emoji) WHERE removed_room IS NULL;
CREATE TRIGGER reactions_no_delete BEFORE DELETE ON reactions BEGIN SELECT RAISE(ABORT, 'a reaction is kept; taking it back is marked'); END;
CREATE TRIGGER reactions_taken_back BEFORE UPDATE ON reactions WHEN OLD.removed_room IS NOT NULL OR NEW.removed_room IS NULL OR NEW.removed_at IS NULL OR NEW.id IS NOT OLD.id OR NEW.message_id IS NOT OLD.message_id OR NEW.who IS NOT OLD.who OR NEW.emoji IS NOT OLD.emoji OR NEW.room IS NOT OLD.room OR NEW.created_at IS NOT OLD.created_at OR NEW.removed_room IS NOT (SELECT max(e.id) FROM members e WHERE e.conversation_id = (SELECT conversation_id FROM messages WHERE id = OLD.message_id)) BEGIN SELECT RAISE(ABORT, 'a reaction is taken back once, in the room as it is, and is not changed'); END;
CREATE TRIGGER reactions_once BEFORE INSERT ON reactions WHEN NEW.removed_room IS NOT NULL OR NEW.removed_at IS NOT NULL OR EXISTS (SELECT 1 FROM reactions WHERE (message_id = NEW.message_id AND who = NEW.who AND emoji = NEW.emoji AND removed_room IS NULL) OR id = NEW.id) OR NOT EXISTS (SELECT 1 FROM messages WHERE id = NEW.message_id AND kind = 'message' AND COALESCE(json_extract(envelope, char(36) || '.type'), '') <> 'ACK') OR NEW.room IS NOT (SELECT max(e.id) FROM members e WHERE e.conversation_id = (SELECT conversation_id FROM messages WHERE id = NEW.message_id)) BEGIN SELECT RAISE(ABORT, 'a reaction is one, on a message, in the room as it is'); END;
-- Files a person sends with a message: photos, screenshots and PDFs, at most four, numbered from 1. In one transaction: each
-- row, then its bytes as long as the row says, then the message. Kept as they came; an administrator's erasure takes only the bytes, all of them.
CREATE TABLE files (
  message_id TEXT NOT NULL REFERENCES messages(id) DEFERRABLE INITIALLY DEFERRED,
  n INTEGER NOT NULL CHECK (typeof(n) = 'integer' AND n BETWEEN 1 AND 4),
  media_type TEXT NOT NULL CHECK (media_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  bytes INTEGER NOT NULL CHECK (typeof(bytes) = 'integer' AND bytes > 0 AND bytes <= 1500000),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  name TEXT NOT NULL CHECK (typeof(name) = 'text' AND length(name) BETWEEN 1 AND 200),
  width INTEGER CHECK (width IS NULL OR (typeof(width) = 'integer' AND width > 0)),
  height INTEGER CHECK (height IS NULL OR (typeof(height) = 'integer' AND height > 0)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (message_id, n),
  CHECK ((width IS NULL) = (height IS NULL) AND (width IS NULL) = (media_type = 'application/pdf'))
);
CREATE TRIGGER files_no_update BEFORE UPDATE ON files BEGIN SELECT RAISE(ABORT, 'a file is kept'); END;
CREATE TRIGGER files_no_delete BEFORE DELETE ON files BEGIN SELECT RAISE(ABORT, 'a file is kept'); END;
CREATE TRIGGER files_once BEFORE INSERT ON files WHEN EXISTS (SELECT 1 FROM files WHERE (message_id = NEW.message_id AND n = NEW.n) OR rowid = NEW.rowid) OR EXISTS (SELECT 1 FROM messages WHERE id = NEW.message_id) OR (NEW.n > 1 AND NOT EXISTS (SELECT 1 FROM files WHERE message_id = NEW.message_id AND n = NEW.n - 1)) BEGIN SELECT RAISE(ABORT, 'a file is kept, comes in order, and before its message'); END;
CREATE TABLE file_bytes (
  message_id TEXT NOT NULL REFERENCES messages(id) DEFERRABLE INITIALLY DEFERRED,
  n INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (message_id, n)
);
CREATE TRIGGER file_bytes_no_update BEFORE UPDATE ON file_bytes BEGIN SELECT RAISE(ABORT, 'a file is kept as it came'); END;
CREATE TRIGGER file_bytes_once BEFORE INSERT ON file_bytes WHEN typeof(NEW.data) <> 'blob' OR EXISTS (SELECT 1 FROM file_bytes WHERE (message_id = NEW.message_id AND n = NEW.n) OR rowid = NEW.rowid) OR EXISTS (SELECT 1 FROM messages WHERE id = NEW.message_id) OR NOT EXISTS (SELECT 1 FROM files WHERE message_id = NEW.message_id AND n = NEW.n AND bytes = length(NEW.data)) BEGIN SELECT RAISE(ABORT, 'a file is kept as it came: after its row, as long as that says, before its message'); END;
CREATE TRIGGER messages_have_their_files BEFORE INSERT ON messages WHEN EXISTS (SELECT 1 FROM files f WHERE f.message_id = NEW.id AND NOT EXISTS (SELECT 1 FROM file_bytes b WHERE b.message_id = f.message_id AND b.n = f.n)) BEGIN SELECT RAISE(ABORT, 'a file without its bytes'); END;
CREATE TRIGGER messages_files_from_people BEFORE INSERT ON messages WHEN EXISTS (SELECT 1 FROM files WHERE message_id = NEW.id) AND (NEW.kind <> 'message' OR NEW.author NOT GLOB 'human:*') BEGIN SELECT RAISE(ABORT, 'files come from a person, in a message'); END;
-- Files an administrator erased: their bytes are gone, all of them, and nothing puts them back. The message and the rows stay.
-- Nothing puts them back because no bytes come after their message (file_bytes_once); an erasure is only of a message that is there.
CREATE TABLE files_erased (
  message_id TEXT NOT NULL PRIMARY KEY REFERENCES messages(id),
  erased_by TEXT NOT NULL,
  erased_at TEXT NOT NULL
);
CREATE TRIGGER files_erased_no_update BEFORE UPDATE ON files_erased BEGIN SELECT RAISE(ABORT, 'an erasure is kept'); END;
CREATE TRIGGER files_erased_no_delete BEFORE DELETE ON files_erased BEGIN SELECT RAISE(ABORT, 'an erasure is kept'); END;
CREATE TRIGGER files_erased_once BEFORE INSERT ON files_erased WHEN EXISTS (SELECT 1 FROM files_erased WHERE message_id = NEW.message_id OR rowid = NEW.rowid) OR NOT EXISTS (SELECT 1 FROM files WHERE message_id = NEW.message_id) OR EXISTS (SELECT 1 FROM file_bytes WHERE message_id = NEW.message_id) BEGIN SELECT RAISE(ABORT, 'an erasure is of files whose bytes are all gone, once'); END;
-- How many bytes of files a person stored in a day. The limits are counted by the route against this and against all files.
CREATE TABLE file_use (
  principal TEXT NOT NULL,
  day TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (typeof(bytes) = 'integer' AND bytes > 0),
  PRIMARY KEY (principal, day)
);
CREATE TRIGGER file_use_more BEFORE UPDATE ON file_use WHEN NEW.bytes < OLD.bytes OR NEW.principal <> OLD.principal OR NEW.day <> OLD.day BEGIN SELECT RAISE(ABORT, 'what was used only grows'); END;
CREATE TRIGGER file_use_stays BEFORE DELETE ON file_use BEGIN SELECT RAISE(ABORT, 'what was used only grows'); END;
-- As voice_use_once: the upsert comes here before its ON CONFLICT, so refused is only less than there is, or another row's number.
CREATE TRIGGER file_use_once BEFORE INSERT ON file_use WHEN EXISTS (SELECT 1 FROM file_use WHERE (principal = NEW.principal AND day = NEW.day AND bytes > NEW.bytes) OR (rowid = NEW.rowid AND NOT (principal = NEW.principal AND day = NEW.day))) BEGIN SELECT RAISE(ABORT, 'what was used only grows'); END;

-- What a write refuses in its own transaction: the room is another than the one its writer saw, or it is full.
CREATE TABLE room_guard (refused TEXT NOT NULL);
CREATE TRIGGER room_guard_refuse BEFORE INSERT ON room_guard BEGIN SELECT RAISE(ABORT, 'the room is another one'); END;
-- How much a caller tried to write in an hour, refused tries included: messages, acknowledgements, changes of a room, an agent's answers
-- in each conversation, and in groups how often a person asked each agent.
CREATE TABLE tries (
  principal TEXT NOT NULL,
  hour TEXT NOT NULL,
  kind TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (principal, hour, kind)
);

-- One claim for a caller and a send_key: a message, the start of a chat. Written in the same transaction as the record and its audit
-- row, and the only place an answer to that key is read from, so that a key has one receipt for good. Only ever added to.
--   id: made from the caller and their key
--   record: the message or the conversation it was answered with
--   request: SHA-256 of what was asked, never its words; the same key with anything else is refused
CREATE TABLE sent_keys (
  id TEXT NOT NULL PRIMARY KEY,
  record TEXT NOT NULL,
  request TEXT NOT NULL
);
CREATE TRIGGER sent_keys_once BEFORE INSERT ON sent_keys WHEN EXISTS (SELECT 1 FROM sent_keys WHERE id = NEW.id OR rowid = NEW.rowid) BEGIN SELECT RAISE(ABORT, 'a sent key is kept'); END;
CREATE TRIGGER sent_keys_no_update BEFORE UPDATE ON sent_keys BEGIN SELECT RAISE(ABORT, 'a sent key is kept'); END;
CREATE TRIGGER sent_keys_no_delete BEFORE DELETE ON sent_keys BEGIN SELECT RAISE(ABORT, 'a sent key is kept'); END;

--   key_hash: SHA-256 hex of the key; the key itself is never stored
--   owner: the human principal accountable for this key
--   label: what the key is for, for example "scheduler"
--   last_used_at: updated on use, at most once a minute per key
--   domain: the company its agent was in when issued; a key is refused in any other. NULL: in none
CREATE TABLE agent_keys (
  principal TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  owner TEXT,
  label TEXT,
  last_used_at TEXT,
  domain TEXT
);

-- Refusal guard for key rotation (admin endpoint and chat/tools/new-agent-key.mjs). SQLite allows RAISE
-- only inside triggers, so rotate inserts here when there is no active key, which aborts the command before anything changes.
-- It never holds rows.
CREATE TABLE key_tool_guard (refused TEXT NOT NULL);
CREATE TRIGGER key_tool_guard_refuse BEFORE INSERT ON key_tool_guard BEGIN SELECT RAISE(ABORT, 'refused: no active agent key to rotate; no key created, nothing audited (use create, or rotate --create-if-missing)'); END;

-- A row here stops Agent Chat for everyone, people and agents, at once (503). It is data, so redeploying,
-- rolling back or changing a setting does not undo it. See DEPLOY.md, "Stop and roll back".
CREATE TABLE service_stop (
  stopped_at TEXT NOT NULL,
  reason TEXT NOT NULL
);

-- An opening (DEPLOY.md, step 6) is its own kind of row: for fifteen minutes from its making the one stop it names, as it was then,
-- does not count, unless the people settings change: that ends it at once. It never changes a stop, and is never changed or removed itself. It holds where the messages and the audit stood.
CREATE TABLE service_opening (
  id INTEGER PRIMARY KEY AUTOINCREMENT, stop INTEGER NOT NULL, stopped_at TEXT NOT NULL, reason TEXT NOT NULL,
  opened_at TEXT NOT NULL, until TEXT NOT NULL, messages INTEGER NOT NULL, audit INTEGER NOT NULL
);
CREATE TRIGGER opening_now BEFORE INSERT ON service_opening WHEN NEW.opened_at IS NOT datetime('now') OR NEW.until IS NOT datetime('now', '+15 minutes') OR EXISTS (SELECT 1 FROM service_opening WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'an opening is made now and for fifteen minutes'); END;
CREATE TRIGGER opening_kept BEFORE UPDATE ON service_opening BEGIN SELECT RAISE(ABORT, 'an opening is kept'); END;
CREATE TRIGGER opening_stays BEFORE DELETE ON service_opening BEGIN SELECT RAISE(ABORT, 'an opening is kept'); END;
-- The one definition of stopped: every stop that counts now. Any row here and nothing is served or written.
CREATE VIEW chat_stopped AS SELECT s.rowid AS stop FROM service_stop s WHERE NOT EXISTS (SELECT 1 FROM service_opening o
  WHERE o.stop = s.rowid AND o.stopped_at = s.stopped_at AND o.reason = s.reason AND o.opened_at <= datetime('now') AND o.until > datetime('now') AND o.until <= datetime(o.opened_at, '+15 minutes')
  AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.event = 'settings_change' AND a.id > o.audit));
CREATE TABLE stop_guard (refused TEXT NOT NULL);
CREATE TRIGGER stop_guard_refuse BEFORE INSERT ON stop_guard BEGIN SELECT RAISE(ABORT, 'Agent Chat is stopped'); END;

-- Who may come in and the lowest version that may serve: names admins, directory, domain, min_version, nothing else. Written by
-- tools/settings.mjs. Every deployment reads it on every request.
CREATE TABLE service (
  name TEXT NOT NULL PRIMARY KEY,
  value TEXT NOT NULL
);

-- The minimum version can only go up, one step at a time.
CREATE TRIGGER service_version_up BEFORE UPDATE ON service WHEN (OLD.name = 'min_version' OR NEW.name = 'min_version') AND (OLD.name <> NEW.name OR (NEW.value <> OLD.value AND NEW.value <> CAST(CAST(OLD.value AS INTEGER) + 1 AS TEXT))) BEGIN SELECT RAISE(ABORT, 'the minimum version can only go up'); END;
CREATE TRIGGER service_version_stays BEFORE DELETE ON service WHEN OLD.name = 'min_version' BEGIN SELECT RAISE(ABORT, 'the minimum version can only go up'); END;
CREATE TRIGGER service_version_once BEFORE INSERT ON service WHEN NEW.name = 'min_version' AND EXISTS (SELECT 1 FROM service WHERE name = 'min_version') BEGIN SELECT RAISE(ABORT, 'the minimum version can only go up'); END;

-- The address behind each human id, written with the sign-in audit row. Personal data: only
-- GET /api/admin/people reads it. Rows cannot be changed; deleting one is an erasure by an administrator
-- with D1 access, after which that id in the audit log can no longer be resolved.
CREATE TABLE people_lookup (
  principal TEXT NOT NULL,
  email TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  PRIMARY KEY (principal, email)
);
-- The one address an id has, for good, as a SHA-256: from the first time it was started with, added or signed in. With another address
-- in the directory the id is shut. A person with a new address gets a new id. Never changed, also not by an erasure.
CREATE TABLE addresses (
  principal TEXT NOT NULL PRIMARY KEY,
  address TEXT NOT NULL,
  at TEXT NOT NULL
);
-- An address (SHA-256) somebody signed in with: that id's for good, so that no sign-in from before can become somebody else. Retiring or
-- erasing the id doesn't free it. One that nobody signed in with (a mistake in the list) is not here, and can go to another id.
CREATE TABLE used_addresses (
  address TEXT NOT NULL PRIMARY KEY,
  principal TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE TRIGGER used_addresses_once BEFORE INSERT ON used_addresses WHEN EXISTS (SELECT 1 FROM used_addresses WHERE address = NEW.address OR rowid = NEW.rowid) BEGIN SELECT RAISE(ABORT, 'an address is one id for good'); END;
CREATE TRIGGER used_addresses_no_update BEFORE UPDATE ON used_addresses BEGIN SELECT RAISE(ABORT, 'an address is one id for good'); END;
CREATE TRIGGER used_addresses_no_delete BEFORE DELETE ON used_addresses BEGIN SELECT RAISE(ABORT, 'an address is one id for good'); END;
CREATE TRIGGER addresses_once BEFORE INSERT ON addresses WHEN EXISTS (SELECT 1 FROM addresses WHERE principal = NEW.principal OR rowid = NEW.rowid) OR EXISTS (SELECT 1 FROM used_addresses WHERE address = NEW.address AND principal <> NEW.principal) BEGIN SELECT RAISE(ABORT, 'an id has one address for good'); END;
CREATE TRIGGER addresses_no_update BEFORE UPDATE ON addresses BEGIN SELECT RAISE(ABORT, 'an id has one address for good'); END;
CREATE TRIGGER addresses_no_delete BEFORE DELETE ON addresses BEGIN SELECT RAISE(ABORT, 'an id has one address for good'); END;
CREATE TRIGGER people_lookup_no_update BEFORE UPDATE ON people_lookup BEGIN SELECT RAISE(ABORT, 'people_lookup rows cannot be changed'); END;
CREATE TRIGGER people_lookup_once BEFORE INSERT ON people_lookup WHEN EXISTS (SELECT 1 FROM people_lookup WHERE (principal = NEW.principal AND email = NEW.email) OR rowid = NEW.rowid) BEGIN SELECT RAISE(ABORT, 'people_lookup rows cannot be changed'); END;
CREATE TRIGGER people_lookup_one_address BEFORE INSERT ON people_lookup
  WHEN NEW.principal LIKE 'human:m-%' AND length(NEW.principal) = 60 AND EXISTS (SELECT 1 FROM people_lookup WHERE principal = NEW.principal)
  BEGIN SELECT RAISE(ABORT, 'people_lookup rows cannot be changed'); END;

-- Append-only audit log. No API route writes anything but INSERTs here. The triggers refuse UPDATE and
-- DELETE, but anyone with D1 access can drop them, so take regular exports (see README, Audit).
--   actor: principal id, or 'operator_unverified' for bootstrap tool rows
--   actor_kind: unverified: tool SQL, identity not authenticated
--   detail: JSON
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT CHECK (id > 0),
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('human', 'agent', 'unverified')),
  event TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  request_id TEXT
);
CREATE INDEX audit_by_actor_event ON audit_log (actor, event);
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER audit_log_once BEFORE INSERT ON audit_log WHEN EXISTS (SELECT 1 FROM audit_log WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

-- Every write to the people settings is an audit row: the name that changed, never its value. An opening is bound to the last audit
-- row that was read (DEPLOY.md, step 6), so a change of people in between ends it.
CREATE TRIGGER service_made AFTER INSERT ON service BEGIN INSERT INTO audit_log (at, actor, actor_kind, event, detail) VALUES (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'operator_unverified', 'unverified', 'settings_change', json_object('name', NEW.name)); END;
CREATE TRIGGER service_changed AFTER UPDATE ON service BEGIN INSERT INTO audit_log (at, actor, actor_kind, event, detail) VALUES (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'operator_unverified', 'unverified', 'settings_change', json_object('name', NEW.name)); END;
CREATE TRIGGER service_gone AFTER DELETE ON service BEGIN INSERT INTO audit_log (at, actor, actor_kind, event, detail) VALUES (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'operator_unverified', 'unverified', 'settings_change', json_object('name', OLD.name)); END;
-- RETIRED is for good: putting in a directory that retires an id writes it here, whether or not anybody ever signed in under it. Nothing
-- changes or removes a row, a directory that lists the id as anything else is refused, and nothing of the id is written any more, in the
-- very transaction that would. SUSPENDED is the way back.
CREATE TABLE retired (
  principal TEXT NOT NULL PRIMARY KEY CHECK (principal <> ''),
  at TEXT NOT NULL
);
CREATE TRIGGER retired_once BEFORE INSERT ON retired WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.principal OR rowid = NEW.rowid) BEGIN SELECT RAISE(ABORT, 'retired is for good'); END;
CREATE TRIGGER retired_no_update BEFORE UPDATE ON retired BEGIN SELECT RAISE(ABORT, 'retired is for good'); END;
CREATE TRIGGER retired_no_delete BEFORE DELETE ON retired BEGIN SELECT RAISE(ABORT, 'retired is for good'); END;
CREATE TRIGGER service_retired_stay BEFORE UPDATE ON service WHEN NEW.name = 'directory' AND EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(NEW.value) THEN NEW.value ELSE '{}' END, char(36) || '.principals') p JOIN retired r ON r.principal = json_extract(p.value, char(36) || '.id') WHERE json_extract(p.value, char(36) || '.status') IS NOT 'RETIRED') BEGIN SELECT RAISE(ABORT, 'retired is for good: give the person a new id'); END;
CREATE TRIGGER service_retired_stay_new BEFORE INSERT ON service WHEN NEW.name = 'directory' AND EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(NEW.value) THEN NEW.value ELSE '{}' END, char(36) || '.principals') p JOIN retired r ON r.principal = json_extract(p.value, char(36) || '.id') WHERE json_extract(p.value, char(36) || '.status') IS NOT 'RETIRED') BEGIN SELECT RAISE(ABORT, 'retired is for good: give the person a new id'); END;
CREATE TRIGGER service_retires AFTER UPDATE ON service WHEN NEW.name = 'directory' BEGIN INSERT INTO retired (principal, at) SELECT DISTINCT json_extract(p.value, char(36) || '.id'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM json_each(CASE WHEN json_valid(NEW.value) THEN NEW.value ELSE '{}' END, char(36) || '.principals') p WHERE json_extract(p.value, char(36) || '.status') = 'RETIRED' AND NOT EXISTS (SELECT 1 FROM retired r WHERE r.principal = json_extract(p.value, char(36) || '.id')); END;
CREATE TRIGGER service_retires_new AFTER INSERT ON service WHEN NEW.name = 'directory' BEGIN INSERT INTO retired (principal, at) SELECT DISTINCT json_extract(p.value, char(36) || '.id'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM json_each(CASE WHEN json_valid(NEW.value) THEN NEW.value ELSE '{}' END, char(36) || '.principals') p WHERE json_extract(p.value, char(36) || '.status') = 'RETIRED' AND NOT EXISTS (SELECT 1 FROM retired r WHERE r.principal = json_extract(p.value, char(36) || '.id')); END;
CREATE TRIGGER retired_message BEFORE INSERT ON messages WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.author) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_conversation BEFORE INSERT ON conversations WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.created_by) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_address BEFORE INSERT ON addresses WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.principal) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_used BEFORE INSERT ON used_addresses WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.principal) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_lookup BEFORE INSERT ON people_lookup WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.principal) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_audit BEFORE INSERT ON audit_log WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.actor) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_tries BEFORE INSERT ON tries WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.principal) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_key BEFORE INSERT ON agent_keys WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.principal) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_voice BEFORE INSERT ON voice_use WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.principal) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_voice_more BEFORE UPDATE ON voice_use WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.principal) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_erasure BEFORE INSERT ON voice_erased WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.erased_by) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_reaction BEFORE INSERT ON reactions WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.who) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_files BEFORE INSERT ON file_use WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.principal) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_files_more BEFORE UPDATE ON file_use WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.principal) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_files_erasure BEFORE INSERT ON files_erased WHEN EXISTS (SELECT 1 FROM retired WHERE principal = NEW.erased_by) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
CREATE TRIGGER retired_member BEFORE INSERT ON members WHEN EXISTS (SELECT 1 FROM retired WHERE (principal = NEW.principal AND NEW.act IN ('start', 'add', 'back')) OR (principal = NEW.by AND NEW.act IN ('start', 'add', 'remove', 'leave'))) BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
-- What a sign-in asks in its transaction, also when it has nothing to write.
CREATE TABLE retired_guard (refused TEXT NOT NULL);
CREATE TRIGGER retired_guard_refuse BEFORE INSERT ON retired_guard BEGIN SELECT RAISE(ABORT, 'this id is retired'); END;
-- Every entry has an id, and none is there twice: what retires and who stays is decided by it.
CREATE TRIGGER service_ids BEFORE UPDATE ON service WHEN NEW.name = 'directory' AND (EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(NEW.value) THEN NEW.value ELSE '{}' END, char(36) || '.principals') p WHERE p.type <> 'object' OR COALESCE(json_type(p.value, char(36) || '.id'), '') <> 'text' OR NOT (json_extract(p.value, char(36) || '.id') GLOB 'human:?*' OR json_extract(p.value, char(36) || '.id') GLOB 'agent:?*')) OR (SELECT count(*) <> count(DISTINCT CASE WHEN p.type = 'object' THEN json_extract(p.value, char(36) || '.id') END) FROM json_each(CASE WHEN json_valid(NEW.value) THEN NEW.value ELSE '{}' END, char(36) || '.principals') p)) BEGIN SELECT RAISE(ABORT, 'every entry of the directory has an id, and no id is there twice'); END;
CREATE TRIGGER service_ids_new BEFORE INSERT ON service WHEN NEW.name = 'directory' AND (EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(NEW.value) THEN NEW.value ELSE '{}' END, char(36) || '.principals') p WHERE p.type <> 'object' OR COALESCE(json_type(p.value, char(36) || '.id'), '') <> 'text' OR NOT (json_extract(p.value, char(36) || '.id') GLOB 'human:?*' OR json_extract(p.value, char(36) || '.id') GLOB 'agent:?*')) OR (SELECT count(*) <> count(DISTINCT CASE WHEN p.type = 'object' THEN json_extract(p.value, char(36) || '.id') END) FROM json_each(CASE WHEN json_valid(NEW.value) THEN NEW.value ELSE '{}' END, char(36) || '.principals') p)) BEGIN SELECT RAISE(ABORT, 'every entry of the directory has an id, and no id is there twice'); END;
-- A person who was in the directory, in a conversation or signed in stays in it: a mistake in the list takes nobody out. However it is put in.
CREATE TRIGGER service_people_stay BEFORE UPDATE ON service WHEN NEW.name = 'directory' AND EXISTS (SELECT 1 FROM (SELECT json_extract(p.value, char(36) || '.id') AS id FROM service s, json_each(CASE WHEN json_valid(s.value) THEN s.value ELSE '{}' END, char(36) || '.principals') p WHERE s.name = 'directory' UNION SELECT principal FROM members UNION SELECT principal FROM people_lookup) h WHERE h.id LIKE 'human:%' AND h.id NOT LIKE 'human:m-%' AND NOT EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(NEW.value) THEN NEW.value ELSE '{}' END, char(36) || '.principals') p WHERE json_extract(p.value, char(36) || '.id') = h.id)) BEGIN SELECT RAISE(ABORT, 'a person is missing from the directory: suspend them instead, and never delete the entry'); END;
CREATE TRIGGER service_people_stay_new BEFORE INSERT ON service WHEN NEW.name = 'directory' AND EXISTS (SELECT 1 FROM (SELECT json_extract(p.value, char(36) || '.id') AS id FROM service s, json_each(CASE WHEN json_valid(s.value) THEN s.value ELSE '{}' END, char(36) || '.principals') p WHERE s.name = 'directory' UNION SELECT principal FROM members UNION SELECT principal FROM people_lookup) h WHERE h.id LIKE 'human:%' AND h.id NOT LIKE 'human:m-%' AND NOT EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(NEW.value) THEN NEW.value ELSE '{}' END, char(36) || '.principals') p WHERE json_extract(p.value, char(36) || '.id') = h.id)) BEGIN SELECT RAISE(ABORT, 'a person is missing from the directory: suspend them instead, and never delete the entry'); END;
-- A member of a group who is no longer active goes out of it, and comes back, unless they were taken out meanwhile, with what is written
-- from then on. However the directory was put in. A pair is never touched.
CREATE TRIGGER service_people AFTER UPDATE ON service WHEN NEW.name = 'directory' AND json_valid(NEW.value) BEGIN
  INSERT INTO members (conversation_id, principal, act, by, since, at) SELECT r.conversation_id, r.principal, 'away', 'operator_unverified', (SELECT COALESCE(max(n), 0) FROM messages), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM room r JOIN conversations c ON c.id = r.conversation_id AND c.kind = 'group'
    WHERE NOT EXISTS (SELECT 1 FROM json_each(NEW.value, char(36) || '.principals') p WHERE json_extract(p.value, char(36) || '.id') = r.principal AND json_extract(p.value, char(36) || '.status') IN ('ACTIVE', 'DEGRADED'));
  INSERT INTO members (conversation_id, principal, act, by, since, at) SELECT m.conversation_id, m.principal, 'back', 'operator_unverified', (SELECT COALESCE(max(n), 0) FROM messages), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM members m
    WHERE m.act = 'away' AND m.id = (SELECT max(x.id) FROM members x WHERE x.conversation_id = m.conversation_id AND x.principal = m.principal)
    AND EXISTS (SELECT 1 FROM json_each(NEW.value, char(36) || '.principals') p WHERE json_extract(p.value, char(36) || '.id') = m.principal AND json_extract(p.value, char(36) || '.status') IN ('ACTIVE', 'DEGRADED'));
END;
CREATE TRIGGER service_people_new AFTER INSERT ON service WHEN NEW.name = 'directory' AND json_valid(NEW.value) BEGIN
  INSERT INTO members (conversation_id, principal, act, by, since, at) SELECT r.conversation_id, r.principal, 'away', 'operator_unverified', (SELECT COALESCE(max(n), 0) FROM messages), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM room r JOIN conversations c ON c.id = r.conversation_id AND c.kind = 'group'
    WHERE NOT EXISTS (SELECT 1 FROM json_each(NEW.value, char(36) || '.principals') p WHERE json_extract(p.value, char(36) || '.id') = r.principal AND json_extract(p.value, char(36) || '.status') IN ('ACTIVE', 'DEGRADED'));
  INSERT INTO members (conversation_id, principal, act, by, since, at) SELECT m.conversation_id, m.principal, 'back', 'operator_unverified', (SELECT COALESCE(max(n), 0) FROM messages), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM members m
    WHERE m.act = 'away' AND m.id = (SELECT max(x.id) FROM members x WHERE x.conversation_id = m.conversation_id AND x.principal = m.principal)
    AND EXISTS (SELECT 1 FROM json_each(NEW.value, char(36) || '.principals') p WHERE json_extract(p.value, char(36) || '.id') = m.principal AND json_extract(p.value, char(36) || '.status') IN ('ACTIVE', 'DEGRADED'));
END;
