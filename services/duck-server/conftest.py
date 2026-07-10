"""Pytest: asegura que el paquete `app` sea importable al correr desde
services/duck-server (python -m pytest)."""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
