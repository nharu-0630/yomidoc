CREATE VIRTUAL TABLE passages_fts USING fts5(
  passage_id UNINDEXED,
  original,
  translation,
  tokenize = 'unicode61'
);
--> statement-breakpoint
CREATE TRIGGER revoke_sessions
AFTER DELETE ON allowlist
BEGIN
  DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = OLD.email);
END;
