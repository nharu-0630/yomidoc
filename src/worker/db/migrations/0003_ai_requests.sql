ALTER TABLE ai_usage ADD COLUMN model TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE ai_usage ADD COLUMN status TEXT NOT NULL DEFAULT 'unknown'
  CONSTRAINT ai_usage_status CHECK(status IN ('unknown','pending','success','failed'));
--> statement-breakpoint
ALTER TABLE ai_usage ADD COLUMN elapsed_ms INTEGER;
