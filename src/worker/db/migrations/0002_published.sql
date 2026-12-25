CREATE VIEW published AS
SELECT d.id, e.provider, e.service, e.category, e.title, e.sort_order,
       d.source_url, d.fetched_at, d.excerpt, d.version
FROM catalog_entries e JOIN documents d ON d.id=e.current_document_id
WHERE e.status='published' AND d.status='current';
