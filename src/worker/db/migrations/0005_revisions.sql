CREATE VIEW accessible_versions AS
SELECT old.id, old.version, old.status, e.title, e.current_document_id, old.catalog_entry_id
FROM documents old JOIN catalog_entries e ON old.catalog_entry_id=e.id
JOIN published current ON current.id=e.current_document_id;
--> statement-breakpoint
CREATE VIEW passage_successors AS
SELECT * FROM (
  SELECT src.id AS before_id, dst.id AS after_id, d.current_document_id AS next_document,
         row_number() OVER (
           PARTITION BY src.id
           ORDER BY (src.heading_path=dst.heading_path) DESC, abs(src.ordinal-dst.ordinal), dst.ordinal
         ) AS priority
  FROM accessible_versions d
  JOIN passages src ON src.document_id=d.id
  JOIN passages dst ON dst.document_id=d.current_document_id AND dst.text_hash=src.text_hash AND dst.kind=src.kind
  WHERE d.status='old'
) WHERE priority=1;
--> statement-breakpoint
CREATE VIEW sentence_successors AS
SELECT * FROM (
  SELECT a.id AS before_id, b.id AS after_id, d.current_document_id AS next_document,
         row_number() OVER (
           PARTITION BY a.id
           ORDER BY (src.text_hash=dst.text_hash) DESC, (src.heading_path=dst.heading_path) DESC,
             abs(src.ordinal-dst.ordinal), abs(a.ordinal-b.ordinal), dst.ordinal, b.ordinal
         ) AS priority
  FROM accessible_versions d
  JOIN passages src ON src.document_id=d.id
  JOIN sentences a ON a.passage_id=src.id
  JOIN passages dst ON dst.document_id=d.current_document_id
  JOIN sentences b ON b.passage_id=dst.id AND b.text_hash=a.text_hash
  WHERE d.status='old'
) WHERE priority=1;
--> statement-breakpoint
CREATE TRIGGER publish_revision
AFTER UPDATE OF current_document_id ON catalog_entries
WHEN NEW.current_document_id IS NOT NULL AND OLD.current_document_id IS NOT NEW.current_document_id
BEGIN
  SELECT RAISE(ABORT, 'Document version must increase')
  WHERE NOT EXISTS (
    SELECT 1 FROM documents d WHERE d.id=NEW.current_document_id AND d.catalog_entry_id=NEW.id
      AND d.version>coalesce((SELECT version FROM documents WHERE id=OLD.current_document_id),0)
  );
  UPDATE documents SET status='old' WHERE id=OLD.current_document_id;
  UPDATE documents SET status='current' WHERE id=NEW.current_document_id;
  UPDATE annotations SET passage_id=after_id, orphaned_context=NULL
    FROM passage_successors WHERE next_document=NEW.current_document_id AND annotations.passage_id=before_id;
  UPDATE annotations SET orphaned_context=p.text FROM passages p
    WHERE annotations.passage_id=p.id AND p.document_id=OLD.current_document_id;
  UPDATE vocabulary SET document_id=next_document, sentence_id=after_id
    FROM sentence_successors WHERE next_document=NEW.current_document_id AND vocabulary.sentence_id=before_id;
  UPDATE conversations SET document_id=next_document, passage_id=after_id
    FROM passage_successors WHERE next_document=NEW.current_document_id AND conversations.passage_id=before_id;
  UPDATE conversations SET document_id=NEW.current_document_id
    WHERE document_id=OLD.current_document_id AND passage_id IS NULL;
  UPDATE messages SET citations=(
    SELECT json_group_array(coalesce(s.after_id,j.value) ORDER BY j.key)
    FROM json_each(messages.citations) j LEFT JOIN passage_successors s
      ON s.before_id=j.value AND s.next_document=NEW.current_document_id
  ) WHERE EXISTS (
    SELECT 1 FROM json_each(messages.citations) j JOIN passage_successors s
      ON s.before_id=j.value AND s.next_document=NEW.current_document_id
  );
  UPDATE reading_progress SET document_id=NEW.current_document_id,
    last_passage_id=(SELECT after_id FROM passage_successors WHERE before_id=reading_progress.last_passage_id)
    WHERE document_id=OLD.current_document_id;
END;
