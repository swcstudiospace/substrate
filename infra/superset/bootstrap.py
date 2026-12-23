"""Prepares the twin: imports the assets, points the warehouse at its read-only user and applies roles.json (XFD-44, XFD-47).

    docker compose -f infra/superset/compose.yaml run --rm bootstrap

Safe to run again. A role ends with exactly the permissions named here: anything granted by hand is taken back.
"""

import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

from superset.app import create_app

HERE = Path(__file__).resolve().parent

# What a role needs to open a dashboard and nothing else: no SQL Lab, no explore, no export, no write.
VIEWER = [("can_read", "Dashboard"), ("can_read", "Chart"), ("can_read", "Dataset"), ("can_dashboard", "Superset"), ("can_read", "CurrentUserRestApi")]
# What the account substrate-mcp signs in with needs beside that: to mint a guest token, and to check the database is read-only.
SERVICE = [("can_grant_guest_token", "SecurityRestApi"), ("can_read", "SecurityRestApi"), ("can_get_embedded", "Dashboard"), ("can_read", "Database")]


def grant(security_manager, permission, view):
    """The permission as Superset itself defines it. One it does not know is a spelling or version error, never a new permission."""
    found = security_manager.find_permission_view_menu(permission, view)
    if found is None:
        raise SystemExit(f"Superset has no permission {permission} on {view}")
    return found


def main() -> int:
    app = create_app()
    with app.app_context():
        from superset import db, security_manager
        from superset.connectors.sqla.models import SqlaTable
        from superset.daos.dashboard import EmbeddedDashboardDAO
        from superset.examples.utils import load_configs_from_directory
        from superset.models.core import Database
        from superset.models.dashboard import Dashboard, EmbeddedDashboard

        security_manager.sync_role_definitions()
        # The database file in the repo names no password. The import checks each table through its URI, so it gets the real one.
        uri = os.environ["SUPERSET_WAREHOUSE_URI"]
        with tempfile.TemporaryDirectory() as scratch:
            assets = Path(shutil.copytree(HERE / "assets", Path(scratch) / "assets"))
            file = assets / "databases" / "substrate_warehouse.yaml"
            lines = file.read_text().splitlines()
            file.write_text("\n".join(f"sqlalchemy_uri: {json.dumps(uri)}" if line.startswith("sqlalchemy_uri:") else line for line in lines))
            load_configs_from_directory(assets, overwrite=True)

        warehouse = db.session.query(Database).filter_by(database_name="substrate_warehouse").one()
        warehouse.set_sqlalchemy_uri(uri)
        db.session.commit()

        roles = json.loads((HERE / "roles.json").read_text())
        for name, datasets in roles.items():
            wanted = [grant(security_manager, *pair) for pair in VIEWER + (SERVICE if name == "substrate_service" else [])]
            for dataset in datasets:
                table = db.session.query(SqlaTable).filter_by(database_id=warehouse.id, table_name=dataset).one()
                wanted.append(grant(security_manager, "datasource_access", table.get_perm()))
            security_manager.add_role(name)
            role = security_manager.find_role(name)
            role.permissions = wanted
            print(f"role {name}: {len(datasets)} datasets, {len(role.permissions)} permissions")
        db.session.commit()

        # Only the origin that serves GET /superset/view may frame a dashboard; with none set, none is embeddable.
        origin = os.environ.get("SUPERSET_EMBED_ORIGIN", "").strip()
        if origin:
            for dashboard in db.session.query(Dashboard).all():
                EmbeddedDashboardDAO.upsert(dashboard, [origin])
        else:
            # Revoke framing left by an earlier bootstrap: with no origin set, none is embeddable.
            for embedded in db.session.query(EmbeddedDashboard).all():
                db.session.delete(embedded)
        db.session.commit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
