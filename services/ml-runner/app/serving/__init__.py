"""Serving subsystem (PR6).

PR6.3 introduces the model cache so the /predict router (PR6.4) can
serve hot models from memory instead of re-downloading per request.
"""
