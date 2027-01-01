# Apache Superset 6.1.0, pinned by digest, plus the drivers it needs to read the Databend warehouse (XFD-44) and ClickHouse (DM-167-04).
FROM apache/superset@sha256:16b50bbef6648912a79e3293d418fefa743ce555d36c5af6b85d859119ed7f88
USER root
RUN uv pip install --python /app/.venv/bin/python --no-cache --no-deps databend-sqlalchemy==0.5.5 databend-driver==0.34.3
RUN uv pip install --python /app/.venv/bin/python --no-cache clickhouse-connect==1.14.0
COPY --chown=superset:superset superset_config.py bootstrap.py roles.json /app/twin/
COPY --chown=superset:superset assets /app/twin/assets
ENV PYTHONPATH=/app/twin SUPERSET_CONFIG_PATH=/app/twin/superset_config.py
USER superset
