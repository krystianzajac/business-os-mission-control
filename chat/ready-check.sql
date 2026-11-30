/* What must be true of the very database a release is bound to, before it is uploaded. No rows: ready. Reads only.
   Passed to wrangler --command inside double quotes: no double quotes, backticks or dollar signs. */
SELECT 'Chat is not stopped' AS missing WHERE NOT EXISTS (SELECT 1 FROM chat_stopped)
UNION ALL SELECT 'restored: NOT FOR USE' WHERE (EXISTS (SELECT 1 FROM service_stop WHERE reason = 'restored') OR EXISTS (SELECT 1 FROM audit_log WHERE instr(detail, 'after a restore') > 0))
UNION ALL SELECT 'step 2 is missing or odd' WHERE (SELECT group_concat(name) FROM (SELECT name FROM service ORDER BY name)) IS NOT 'admins,directory,domain,min_version'
  OR NOT EXISTS (SELECT 1 FROM service WHERE name = 'admins' AND value GLOB 'human:[a-z0-9]*' AND value NOT LIKE '%,%') OR NOT EXISTS (SELECT 1 FROM service WHERE name = 'domain' AND value GLOB '*?.?*' AND value NOT GLOB '*[^a-z0-9.-]*')
  OR NOT EXISTS (SELECT 1 FROM service WHERE name = 'directory' AND json_valid(value))
  OR (SELECT group_concat(json_extract(p.value, char(36) || '.id')) FROM service s, json_each(CASE WHEN json_valid(s.value) THEN s.value ELSE '{}' END, char(36) || '.principals') p WHERE s.name = 'directory' AND json_extract(p.value, char(36) || '.chat_access') = 'all') IS NOT (SELECT value FROM service WHERE name = 'admins') OR NOT EXISTS (SELECT 1 FROM service WHERE name = 'min_version' AND value GLOB '[1-9]*' AND value NOT GLOB '*[^0-9]*')
