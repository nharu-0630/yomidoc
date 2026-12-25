CREATE TABLE `anonymous_usage` (
	`day` text PRIMARY KEY NOT NULL,
	`neurons` real NOT NULL
);
--> statement-breakpoint
CREATE TRIGGER retain_shared_usage BEFORE DELETE ON users
BEGIN
  DELETE FROM anonymous_usage WHERE day < date('now');
  INSERT INTO anonymous_usage(day, neurons)
    SELECT date('now'), total(neurons) FROM ai_usage
    WHERE user_id=OLD.id AND created_at >= date('now')
    HAVING total(neurons) > 0
    ON CONFLICT(day) DO UPDATE SET neurons=anonymous_usage.neurons+excluded.neurons;
END;
