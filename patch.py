def patch(path, pairs):
    """Ersetzt jede Stelle genau einmal – bricht ab, wenn eine Stelle fehlt oder mehrfach vorkommt."""
    s = open(path, encoding="utf-8").read()
    for old, new in pairs:
        n = s.count(old)
        assert n == 1, (path, n, old[:120])
        s = s.replace(old, new)
    open(path, "w", encoding="utf-8").write(s)
    print("ok", path)
