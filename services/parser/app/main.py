from dataclasses import asdict

from fastapi import FastAPI, File, Form, UploadFile
from fastapi.responses import JSONResponse

from .convert import ConvertError, convert

app = FastAPI(title="parser")


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/convert")
async def convert_endpoint(file: UploadFile = File(...), filename: str | None = Form(None)):
    name = filename or file.filename or "upload"
    data = await file.read()
    try:
        result = convert(data, name)
    except ConvertError as e:
        return JSONResponse(status_code=422, content={"error": str(e)})
    return asdict(result)
