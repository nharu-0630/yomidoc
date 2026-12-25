CREATE TABLE `support_history` (
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`passage_id` text NOT NULL,
	`translated` integer NOT NULL,
	PRIMARY KEY(`user_id`, `day`, `passage_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`passage_id`) REFERENCES `passages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `users` ADD `fade_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `fade_correct` integer DEFAULT 0 NOT NULL;