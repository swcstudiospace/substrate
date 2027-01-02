-- The warehouse user Superset reads with (phase 133, XFD-44): SELECT on the views named in roles.json and nothing else.
-- Run once by an operator as the warehouse admin, then set the password, which is never written here:
--   CREATE USER superset_reader IDENTIFIED BY '<password>' WITH DEFAULT_ROLE = 'superset_reader';
--   GRANT ROLE superset_reader TO superset_reader;
-- A grant binds to the view object. The sync changes views with ALTER VIEW, which keeps it; a view that is dropped and
-- created again loses it, so run the GRANT statements again after that.
CREATE ROLE IF NOT EXISTS superset_reader;
GRANT SELECT ON substrate_warehouse.wh_v_anchor_event_gap TO ROLE superset_reader;
GRANT SELECT ON substrate_warehouse.wh_v_anchor_trend TO ROLE superset_reader;
GRANT SELECT ON substrate_warehouse.wh_v_anda_decisions_daily TO ROLE superset_reader;
GRANT SELECT ON substrate_warehouse.wh_v_anda_recall_perf TO ROLE superset_reader;
GRANT SELECT ON substrate_warehouse.wh_v_anda_recall_sources TO ROLE superset_reader;
GRANT SELECT ON substrate_warehouse.wh_v_anda_recall_trend TO ROLE superset_reader;
GRANT SELECT ON substrate_warehouse.wh_v_corpus_lag TO ROLE superset_reader;
GRANT SELECT ON substrate_warehouse.wh_v_error_burn TO ROLE superset_reader;
GRANT SELECT ON substrate_warehouse.wh_v_graph_progress TO ROLE superset_reader;
GRANT SELECT ON substrate_warehouse.wh_v_sync_dlq_trend TO ROLE superset_reader;
GRANT SELECT ON substrate_warehouse.wh_v_sync_lag TO ROLE superset_reader;
GRANT SELECT ON substrate_warehouse.wh_v_tool_calls_daily TO ROLE superset_reader;
