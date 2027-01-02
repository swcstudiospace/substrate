"""Prepares the twin: imports the assets, points each database at its read-only user and applies roles.json (XFD-44, XFD-47).

    docker compose -f infra/superset/compose.yaml run --rm bootstrap

A database whose URI is not set in the environment is skipped, with its datasets, their charts and any dashboard left empty.

Safe to run again. A role ends with exactly the permissions named here: anything granted by hand is taken back.
"""

import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

import yaml
from superset.app import create_app

HERE = Path(__file__).resolve().parent

# Each database in assets/databases and the variable that holds its URI, password included.
DATABASES = {
    "substrate_warehouse": "SUPERSET_WAREHOUSE_URI",
    "substrate_clickhouse": "SUPERSET_CLICKHOUSE_URI",
    "langfuse_clickhouse": "SUPERSET_LANGFUSE_URI",
}
# The dashboards GET /superset/view offers. memory-fabric and agent-activity are not offered: the guest role reads none of memory-fabric's ClickHouse datasets and no operator-only receipt view.
EMBEDDABLE = {"fabric-health", "recall-latency", "ledger"}
# The role that reads the ClickHouse datasets beside the warehouse views roles.json names.
TELEMETRY_ROLE = "substrate_operator"

# What a role needs to open a dashboard and nothing else: no SQL Lab, no explore, no export, no write.
VIEWER = [("can_read", "Dashboard"), ("can_read", "Chart"), ("can_read", "Dataset"), ("can_dashboard", "Superset")]
# What the account substrate-mcp signs in with needs beside that: to mint a guest token, and to check the database is read-only.
SERVICE = [("can_grant_guest_token", "SecurityRestApi"), ("can_read", "SecurityRestApi"), ("can_read", "Database")]
# Granted only where Superset defines them: the twin's 6.1 does, the live 4.1.1 has neither (it reads the embedded settings under can_read on Dashboard).
VIEWER_IF_DEFINED = [("can_read", "CurrentUserRestApi")]
SERVICE_IF_DEFINED = [("can_get_embedded", "Dashboard")]


def grant(security_manager, permission, view):
    """The permission as Superset itself defines it. One it does not know is a spelling or version error, never a new permission."""
    found = security_manager.find_permission_view_menu(permission, view)
    if found is None:
        raise SystemExit(f"Superset has no permission {permission} on {view}")
    return found


def prune(assets: Path, skipped: list) -> None:
    """Removes the skipped databases from a scratch copy of the assets, with everything that could not load without them."""
    gone_datasets = set()
    for name in skipped:
        (assets / "databases" / f"{name}.yaml").unlink()
        for file in (assets / "datasets" / name).glob("*.yaml"):
            gone_datasets.add(str(yaml.safe_load(file.read_text())["uuid"]))
        shutil.rmtree(assets / "datasets" / name)

    gone_charts = set()
    for file in (assets / "charts").glob("*.yaml"):
        chart = yaml.safe_load(file.read_text())
        if str(chart["dataset_uuid"]) in gone_datasets:
            gone_charts.add(str(chart["uuid"]))
            file.unlink()

    for file in (assets / "dashboards").glob("*.yaml"):
        dashboard = yaml.safe_load(file.read_text())
        position = dashboard["position"]
        nodes = {key: node for key, node in position.items() if isinstance(node, dict)}
        gone = {key for key, node in nodes.items() if node.get("type") == "CHART" and str(node["meta"]["uuid"]) in gone_charts}
        if not gone:
            continue
        # A row with no chart left goes too.
        gone |= {key for key, node in nodes.items() if node.get("type") == "ROW" and set(node["children"]) <= gone}
        for key, node in nodes.items():
            if key in gone:
                del position[key]
            elif "children" in node:
                node["children"] = [child for child in node["children"] if child not in gone]
        if any(isinstance(node, dict) and node.get("type") == "CHART" for node in position.values()):
            file.write_text(yaml.safe_dump(dashboard, sort_keys=False))
        else:
            file.unlink()


def main() -> int:
    app = create_app()
    with app.app_context():
        from superset import db, security_manager
        from superset.connectors.sqla.models import SqlaTable
        from superset.daos.dashboard import EmbeddedDashboardDAO
        from superset.examples.utils import load_configs_from_directory
        from superset.models.core import Database
        from superset.models.dashboard import Dashboard
        from superset.models.embedded_dashboard import EmbeddedDashboard

        security_manager.sync_role_definitions()
        # The database files in the repo name no password. The import checks each table through its URI, so it gets the real one.
        uris = {name: os.environ.get(variable, "").strip() for name, variable in DATABASES.items()}
        skipped = [name for name, uri in uris.items() if not uri]
        for name in skipped:
            print(f"database {name}: skipped, {DATABASES[name]} is not set")
            del uris[name]
        with tempfile.TemporaryDirectory() as scratch:
            assets = Path(shutil.copytree(HERE / "assets", Path(scratch) / "assets"))
            prune(assets, skipped)
            for name, uri in uris.items():
                file = assets / "databases" / f"{name}.yaml"
                lines = file.read_text().splitlines()
                file.write_text("\n".join(f"sqlalchemy_uri: {json.dumps(uri)}" if line.startswith("sqlalchemy_uri:") else line for line in lines))
            load_configs_from_directory(assets, overwrite=True)

        for name, uri in uris.items():
            db.session.query(Database).filter_by(database_name=name).one().set_sqlalchemy_uri(uri)
        db.session.commit()

        # A database an earlier run imported keeps its grants, though this run was given no URI for it.
        present = {database.database_name: database for database in db.session.query(Database).filter(Database.database_name.in_(DATABASES)).all()}
        warehouse = present.get("substrate_warehouse")
        telemetry = [database.id for name, database in present.items() if name != "substrate_warehouse"]

        roles = json.loads((HERE / "roles.json").read_text())
        for name, datasets in roles.items():
            service = name == "substrate_service"
            wanted = [grant(security_manager, *pair) for pair in VIEWER + (SERVICE if service else [])]
            optional = VIEWER_IF_DEFINED + (SERVICE_IF_DEFINED if service else [])
            wanted += [found for pair in optional if (found := security_manager.find_permission_view_menu(*pair))]
            tables = [db.session.query(SqlaTable).filter_by(database_id=warehouse.id, table_name=dataset).one() for dataset in datasets] if warehouse else []
            if name == TELEMETRY_ROLE and telemetry:
                tables += db.session.query(SqlaTable).filter(SqlaTable.database_id.in_(telemetry)).all()
            wanted += [grant(security_manager, "datasource_access", table.get_perm()) for table in tables]
            security_manager.add_role(name)
            role = security_manager.find_role(name)
            role.permissions = wanted
            print(f"role {name}: {len(tables)} datasets, {len(role.permissions)} permissions")
        db.session.commit()

        # Only the origin that serves GET /superset/view may frame a dashboard; with none set, none is embeddable.
        # Only the repo's dashboards are touched: a shared Superset keeps what others embedded.
        origin = os.environ.get("SUPERSET_EMBED_ORIGIN", "").strip()
        slugs = [yaml.safe_load(file.read_text())["slug"] for file in (HERE / "assets" / "dashboards").glob("*.yaml")]
        for dashboard in db.session.query(Dashboard).filter(Dashboard.slug.in_(slugs)).all():
            if origin and dashboard.slug in EMBEDDABLE:
                EmbeddedDashboardDAO.upsert(dashboard, [origin])
            else:
                # Revoke framing left by an earlier bootstrap.
                for embedded in db.session.query(EmbeddedDashboard).filter_by(dashboard_id=dashboard.id).all():
                    db.session.delete(embedded)
        db.session.commit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
