"""Compatibility entry point. Preferred: uv run uvicorn app.main:app --reload."""
if __name__ == '__main__':
    import uvicorn
    uvicorn.run('app.main:app',host='127.0.0.1',port=8027,reload=True,reload_includes=['.env'])
else:
    # Keep dotenv out of the reload supervisor so each worker loads current values.
    from app.main import app
