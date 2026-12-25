ALTER TABLE `glossary` ADD `active` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `vocabulary` ADD `fsrs_state` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `vocabulary` ADD `learning_steps` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `vocabulary` ADD `scheduled_days` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `vocabulary` ADD `elapsed_days` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `vocabulary` ADD `last_review` text;--> statement-breakpoint
CREATE UNIQUE INDEX `vocabulary_lemma` ON `vocabulary` (`user_id`,`lemma`);