CREATE TABLE workflow_drafts (
  workspace TEXT NOT NULL,
  id TEXT NOT NULL,
  graph TEXT NOT NULL,
  saved INTEGER NOT NULL,
  is_template INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace, id)
);
CREATE INDEX workflow_drafts_recent ON workflow_drafts(workspace, saved DESC);
