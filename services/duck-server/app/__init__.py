"""duck-server — DuckDB como motor de cómputo+escritura del Warehouse (Junction).

Cáscara fina sobre DuckDB que `ATTACH`ea el catálogo Lakekeeper (Iceberg REST) y
lee/computa sobre Iceberg en R2. Espeja el patrón de services/ml-runner (FastAPI +
bearer + Arrow). Ver docs/architecture/duckdbengine.md.
"""

__version__ = "0.1.0"
