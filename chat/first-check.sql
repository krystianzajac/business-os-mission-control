/* Only before the very first release on a database. No rows: it is new. Reads only. The same rules for the command line. */
SELECT 'an agent key is active' AS missing WHERE EXISTS (SELECT 1 FROM agent_keys WHERE revoked_at IS NULL)
UNION ALL SELECT 'the database has been used' WHERE EXISTS (SELECT 1 FROM messages) OR EXISTS (SELECT 1 FROM conversations)
